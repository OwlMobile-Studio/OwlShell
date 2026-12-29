// What could come next in a filter, a sort or the fields of MongoDB, where the
// caret is. It reads text that is not finished, so it never says that it is wrong.
import { fit, type Suggestion, type Suggestions } from "../database/sqlsuggest.ts";
import { keyText } from "./docs.ts";
import type { DocField, DocNode, DocPage } from "../../../../types/db.ts";

export type Part = "filter" | "fields" | "sort";
export interface KnownField { path: string[]; types: string[]; values: string[] }

// ---- the fields that are known: of the documents on screen, and of the sample
export function fieldsSeen(page: DocPage | null, sample: DocField[]): KnownField[] {
  const all = new Map<string, KnownField>();
  const add = (path: string[], types: string[], values: string[]): void => {
    const id = JSON.stringify(path), x = all.get(id);
    if (!x) { if (all.size < 3000) all.set(id, { path, types: [...types], values: [...values] }); return; }
    for (const t of types) if (!x.types.includes(t)) x.types.push(t);
  };
  for (const f of sample) add(f.path, f.types.map(t => t.t), f.values);
  const walk = (path: string[], v: DocNode): void => {
    if (path.length >= 8) return;
    for (const k of v.kids || []) {
      if (v.t === "array") { walk(path, k.value); continue; }
      add([...path, k.name], [k.value.t], []);
      walk([...path, k.name], k.value);
    }
  };
  for (const d of page?.docs || []) walk([], d);
  return [...all.values()];
}

// ---- the pieces of it ------------------------------------------------------
interface Token { kind: "word" | "text" | "mark" | "other"; text: string; from: number; to: number; open?: true }
function pieces(s: string): Token[] {
  const out: Token[] = [];
  const re = /\s+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(["'])((?:\\[\s\S]|(?!\1)[^\\\n])*)(\1)?|[A-Za-z_$][\w$]*(?:\.[\w$]*)*|[-+]?[\d.][\w.]*|[{}[\](),:]|[\s\S]/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const [t] = m, from = m.index, to = from + t.length, last = out.at(-1);
    if (/^\s|^\/[/*]/.test(t)) continue;
    // A slash where a value goes begins a pattern, which can have any sign in it.
    if (t === "/" && (!last || /^[:,([{]$/.test(last.text))) {
      const p = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])*(\/\w*)?/y; p.lastIndex = from;
      const end = from + p.exec(s)![0].length;
      out.push({ kind: "other", text: s.slice(from, end), from, to: end }); re.lastIndex = end;
      continue;
    }
    if (m[1]) out.push({ kind: "text", text: m[2]!.replace(/\\(.)/g, "$1"), from, to, ...(m[3] ? {} : { open: true }) });
    else out.push({ kind: /^[A-Za-z_$]/.test(t) ? "word" : /^[{}[\](),:]$/.test(t) ? "mark" : "other", text: t, from, to });
  }
  return out;
}

// ---- where the caret is ------------------------------------------------------
interface Frame { open: "{" | "[" | "("; key: string | null; colon: boolean; word: string }     // key: of the field that is being written
interface Spot { frames: Frame[]; name: boolean; token: Token | null; next: Token | null }
export function spotAt(text: string, at: number): Spot | null {
  const all = pieces(text), frames: Frame[] = [];
  const token = all.find(t => t.from < at && (at < t.to || (at === t.to && (t.kind === "word" || !!t.open || t.kind === "other")))) || null;
  if (token?.kind === "other") return null;           // in a number or a pattern
  if (/\/\/[^\n]*$/.test(text.slice(token?.to ?? all.findLast(t => t.to <= at)?.to ?? 0, at))) return null;
  let last: Token | null = null, done = false;       // done: a value is there, and a comma has to come first
  for (const t of all) {
    if (t === token || t.from >= at) break;
    const f = frames.at(-1);
    if (t.kind === "mark") {
      if (t.text === "{" || t.text === "[" || t.text === "(") { frames.push({ open: t.text, key: null, colon: false, word: t.text === "(" ? last?.text || "" : "" }); done = false; }
      else if (t.text === ":") { if (f?.open === "{") f.colon = true; done = false; }
      else if (t.text === ",") { if (f?.open === "{") { f.key = null; f.colon = false; } done = false; }
      else { frames.pop(); done = true; }
    } else if (f?.open === "{" && !f.colon) { f.key = t.text; done = true; }
    else done = true;
    last = t;
  }
  if (done) return null;
  const f = frames.at(-1), next = all.find(t => t.from >= (token?.to ?? at)) || null;
  return { frames, name: f?.open === "{" && !f.colon, token, next };
}

// ---- what there is to suggest --------------------------------------------------
const TYPE: Record<string, string> = { binary: "binData", pointer: "dbPointer", code: "javascript", scoped: "javascriptWithScope" };
export const typeName = (t: string): string => TYPE[t] || t;
const NUMBERS = ["int", "double", "long", "decimal"];
// Its words, what goes in after it, and how far the caret goes back in that.
export type Op = [name: string, note: string, after: string, back?: number];
const OPS: Op[] = [["$eq", "is this", ""], ["$ne", "is not this, or is missing", ""], ["$gt", "more than", ""], ["$gte", "this or more", ""], ["$lt", "less than", ""], ["$lte", "this or less", ""],
  ["$in", "one of these", "[]", 1], ["$nin", "none of these, or is missing", "[]", 1], ["$exists", "has the field, or not", ""], ["$type", "is of this type", '""', 1], ["$regex", "text that matches a pattern", '""', 1],
  ["$not", "the opposite", "{  }", 2], ["$elemMatch", "one item that fits all of it", "{  }", 2], ["$size", "how many items, exactly", ""], ["$all", "a list with all of these", "[]", 1], ["$mod", "the rest after dividing", "[, 0]", 4]];
const FIRST: [string[], string[]][] = [[[...NUMBERS, "date", "timestamp"], ["$gt", "$gte", "$lt", "$lte", "$in"]], [["string"], ["$regex", "$in", "$ne", "$eq"]], [["array"], ["$elemMatch", "$all", "$size", "$in"]], [["bool"], ["$eq", "$ne", "$exists"]], [["object"], ["$exists", "$type"]]];
const TOP: Op[] = [["$and", "all of these", "[{  }]", 3], ["$or", "one of these is enough", "[{  }]", 3], ["$nor", "none of these", "[{  }]", 3], ["$expr", "compares fields with each other", "{  }", 2]];
export const EXPR: Op[] = [["$eq", "are the same", "[]", 1], ["$ne", "are not the same", "[]", 1], ["$gt", "the first is more", "[]", 1], ["$gte", "the first is more, or the same", "[]", 1], ["$lt", "the first is less", "[]", 1], ["$lte", "the first is less, or the same", "[]", 1],
  ["$and", "all of these", "[]", 1], ["$or", "one of these is enough", "[]", 1], ["$not", "the opposite", "[]", 1], ["$add", "the sum", "[]", 1], ["$subtract", "the first less the second", "[]", 1], ["$multiply", "times", "[]", 1], ["$divide", "the first by the second", "[]", 1],
  ["$size", "how many items", '"$"', 1], ["$strLenCP", "how long a text is", '"$"', 1], ["$toLower", "in small letters", '"$"', 1], ["$year", "the year of a date", '"$"', 1], ["$month", "the month of a date", '"$"', 1], ["$ifNull", "the first that is there", "[]", 1], ["$getField", "a field with any name", '""', 1]];
const IN_FIELDS: Op[] = [["$slice", "only some items of a list", ""], ["$elemMatch", "only the first item that fits", "{  }", 2], ["$meta", "how well a text search fits", '"textScore"']];
const MADE: Record<string, [insert: string, back: number, note: string][]> = {
  objectId: [['ObjectId("")', 2, "24 digits"]], date: [['ISODate("")', 2, "such as 2026-01-31, or with T10:00:00Z"]], bool: [["true", 0, ""], ["false", 0, ""]],
  long: [['NumberLong("")', 2, "a whole number of 64 bits"]], decimal: [['NumberDecimal("")', 2, "exact, such as 1.10"]], string: [['""', 1, "a text"]], null: [["null", 0, "null, or missing"]],
  timestamp: [["Timestamp({ t: 0, i: 0 })", 0, "seconds, and a number"]] };
const TYPES = ["string", "int", "double", "long", "decimal", "bool", "date", "objectId", "object", "array", "null", "binData", "regex", "timestamp"];
const WHOLE = new Set(["$eq", "$ne", "$gt", "$gte", "$lt", "$lte", "$in", "$nin", "$all"]);       // take a value of the field itself

export function suggestMongo(text: string, at: number, part: Part, known: KnownField[], asked: boolean): Suggestions | null {
  if (text.length > 64 * 1024) return null;
  const s = spotAt(text, at);
  if (!s) return null;
  const { token, frames } = s, typed = token ? (token.kind === "text" ? text.slice(token.from + 1, at) : text.slice(token.from, at)) : "";
  if (!asked && !typed) return null;
  const quote = token?.kind === "text" ? text[token.from]! : "", from = token?.from ?? at, to = token?.to ?? at, colon = s.next?.text === ":" && s.next.kind === "mark";
  const out: { s: Suggestion; rank: number; order: number }[] = [];
  const add = (label: string, insert: string, note: string, order: number, back = 0, kind: Suggestion["kind"] = "keyword"): void => {
    const rank = fit(label, typed.toLowerCase());
    if (rank >= 0) out.push({ s: { label, insert, note, kind, ...(back ? { back } : {}) }, rank, order });
  };
  const inQuotes = (name: string): string => (quote === "'" ? `'${JSON.stringify(name).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'` : JSON.stringify(name));
  const say = (f: KnownField): string => f.types.map(typeName).join(" or ");
  const find = (path: string[]): KnownField | undefined => { const id = path.join("."); return known.find(f => f.path.join(".") === id); };
  const plain = (f: KnownField): boolean => f.path.every(p => !!p && !p.includes(".") && !p.startsWith("$"));

  // A step into it: the names on the way, without the words of the server.
  const keys = frames.flatMap(f => (f.open === "{" && f.colon && f.key !== null ? [f.key] : [])), expr = keys.includes("$expr");
  const path = keys.filter(k => !k.startsWith("$")).flatMap(k => k.split(".")), owner = keys.at(-1) ?? null;
  const op = (all: Op[], first: string[] = []): void => all.forEach(([name, note, after, back], i) => {
    const place = first.indexOf(name);
    add(name, colon ? (quote ? inQuotes(name) : name) : `${quote ? inQuotes(name) : name}: ${after}`, note, 5000 + (place < 0 ? 100 + i : place), colon ? 0 : back);
  });
  // `whole`: nothing is there yet, so its brackets come with it.
  const names = (inside: string[], whole = false): void => known.forEach((f, i) => {
    if (f.path.length <= inside.length || !inside.every((p, k) => f.path[k] === p)) return;
    const rest = f.path.slice(inside.length), name = rest.join("."), key = quote ? inQuotes(name) : keyText(name);
    const put = (insert: string, back: number, note = say(f)): void => add(name, whole ? `{ ${insert} }` : insert, note, i + rest.length * 3000, back + (whole ? 2 : 0), "column");
    if (plain(f)) put(colon ? key : `${key}: `, 0);
    // Written as a name it would mean something else. Only this finds it.
    else if (part === "filter" && f.path.length === 1 && !inside.length && !colon && f.path[0]) put(`$expr: { $eq: [{ $getField: ${f.path[0].startsWith("$") ? `{ $literal: ${JSON.stringify(name)} }` : JSON.stringify(name)} }, ] }`, 3, `${say(f)}. Its name needs $getField`);
  });

  if (!frames.length) {
    if (text.slice(0, from).trim() || s.next || quote) return null;
    names([], true);
    if (part === "filter") TOP.forEach(([name, note, after, back], i) => add(name, `{ ${name}: ${after} }`, note, 9000 + i, (back || 0) + 2));
  } else if (s.name) {
    const up = frames.at(-2), logic = up?.open === "[" && ["$and", "$or", "$nor"].includes(owner || "");
    if (expr) op(EXPR);
    else if (part === "sort") { if (frames.length === 1) names([]); else op([["$meta", "how well a text search fits", '"textScore"']]); }
    else if (part === "fields" && !keys.includes("$elemMatch")) { if (frames.length === 1) names([]); else op(IN_FIELDS); }
    else if (frames.length === 1 || logic) { names(path); op(path.length ? TOP.slice(0, 3) : TOP); }
    else if (owner === "$elemMatch") { names(path); op(OPS); }
    else if (owner !== null && (!owner.startsWith("$") || owner === "$not")) { const types = find(path)?.types || []; op(OPS, FIRST.filter(([t]) => t.some(x => types.includes(x))).flatMap(([, first]) => first)); }
  } else {
    const f = frames.at(-1)!, inList = f.open === "[";
    if (f.open === "(") return null;
    const value = (insert: string, note: string, order: number, back = 0): void => { if (!quote || insert.startsWith('"')) add(quote ? insert.slice(1, -1) : insert, quote === "'" ? inQuotes(JSON.parse(insert) as string) : insert, note, order, back); };
    if (expr) { for (const [i, x] of known.entries()) if (plain(x)) value(JSON.stringify(`$${x.path.join(".")}`), say(x), i); }
    else if (owner === "$exists") { value("true", "has the field", 0); value("false", "does not have it", 1); }
    else if (owner === "$type") { const types = (find(path)?.types || []).map(typeName); for (const [i, t] of TYPES.entries()) value(JSON.stringify(t), types.includes(t) ? "is in it" : "", types.includes(t) ? i : 100 + i); }
    else if (owner === "$meta") value('"textScore"', "how well a text search fits", 0);
    else if (part === "sort" && !inList && frames.length === 1) { value("1", "up: 0 to 9, a to z, old to new", 0); value("-1", "down: 9 to 0, z to a, new to old", 1); }
    else if (part === "fields" && !inList && frames.length === 1) { value("1", "show it, and only what has a 1", 0); value("0", "leave it out", 1); }
    else if (part === "filter" && path.length && owner && (!owner.startsWith("$") || WHOLE.has(owner)) && (!inList || owner.startsWith("$"))) {
      const x = find(path), types = x?.types || [];
      for (const [i, v] of (x?.values || []).entries()) if (/^["A-Z]|^(true|false)$/.test(v) || asked) value(v, "is in it", i);
      for (const [i, t] of types.entries()) for (const [k, [insert, back, note]] of (MADE[t] || []).entries()) if (!(quote && insert === '""') && !x?.values.includes(insert)) value(insert, note, 100 + i * 10 + k, back);
      // As the operators go in here, and nothing says so.
      if (!owner.startsWith("$") && !quote && asked && !typed) add("{ \u2026 }", "{  }", "more than, one of, and others", 500, 2);
    }
  }
  const list = out.sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, 100).map(x => x.s);
  return list.length && !(list.length === 1 && list[0]!.insert === text.slice(from, to)) ? { from, to, list } : null;
}
