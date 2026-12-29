// Documents as they stand in a file, both ways. Three kinds: Extended JSON, which has
// a word for every type of MongoDB; plain JSON and CSV, which other programs read, and
// which say here what they lose. All of it is pure. What reads and writes is in docfiles.ts.
import { Decimal128 } from "mongodb";
import { DEEPEST, writeDoc, type Bson, type Field } from "./bson.ts";
import { lineOf } from "./csv.ts";
import { at, put, sendable, twice, valueOf } from "./docedit.ts";
import type { DocCell, DocFormat } from "../types/db.ts";

const base64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
const uuid = (b: Uint8Array): string => Buffer.from(b).toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
const isUuid = (x: Bson & { t: "binary" }): boolean => x.sub === 4 && x.v.length === 16;
const iso = (ms: string): string | null => { const d = new Date(Number(ms)); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

// ---- writing ---------------------------------------------------------------------
// The words of Extended JSON. A field that is really called so would be read as one.
const WORDS = /^\$(oid|symbol|numberInt|numberLong|numberDouble|numberDecimal|binary|uuid|code|scope|timestamp|regularExpression|regex|dbPointer|date|minKey|maxKey|undefined)$/;
export type Lost = Map<string, number>;
const more = (lost: Lost, what: string): void => { lost.set(what, (lost.get(what) || 0) + 1); };

// Plain numbers and dates as people know them, and a word only where a type would get
// lost: so mongoimport and OwlShell read back the same.
export function extended(x: Bson, lost: Lost): string {
  const word = (name: string, v: string): string => `{"$${name}":${JSON.stringify(v)}}`;
  const doc = (all: Field[]): string => `{${all.map(f => { if (f.raw) more(lost, "utf8"); if (WORDS.test(f.name)) more(lost, "word"); return `${JSON.stringify(f.name)}:${extended(f.value, lost)}`; }).join(",")}}`;
  switch (x.t) {
    case "int": return String(x.v);
    case "double": if (x.bits) more(lost, "nan"); return Number.isFinite(x.v) && !Number.isInteger(x.v) ? String(x.v) : word("numberDouble", Number.isInteger(x.v) ? (Object.is(x.v, -0) ? "-0.0" : Math.abs(x.v) < 1e21 ? `${x.v}.0` : String(x.v)) : String(x.v));
    case "long": return word("numberLong", x.v);
    case "decimal": return word("numberDecimal", new Decimal128(x.v).toString());
    case "string": if (x.raw) more(lost, "utf8"); return JSON.stringify(x.v);
    case "symbol": if (x.raw) more(lost, "utf8"); return word("symbol", x.v);
    case "code": if (x.raw) more(lost, "utf8"); return word("code", x.v);
    case "scoped": return `{"$code":${JSON.stringify(x.v)},"$scope":${doc(x.scope)}}`;
    case "object": return doc(x.v);
    case "array": if (x.names) more(lost, "names"); return `[${x.v.map(v => extended(v, lost)).join(",")}]`;
    case "binary": return `{"$binary":{"base64":"${base64(x.v)}","subType":"${x.sub.toString(16).padStart(2, "0")}"}}`;
    case "objectId": return word("oid", x.v);
    case "bool": return String(x.v);
    case "date": { const s = iso(x.v); return s && /^\d{4}-/.test(s) && Number(x.v) >= 0 ? word("date", s) : `{"$date":${word("numberLong", x.v)}}`; }
    case "null": return "null";
    case "undefined": return '{"$undefined":true}';
    case "minKey": case "maxKey": return `{"$${x.t}":1}`;
    case "regex": return `{"$regularExpression":{"pattern":${JSON.stringify(x.v)},"options":${JSON.stringify(x.flags)}}}`;
    case "pointer": return `{"$dbPointer":{"$ref":${JSON.stringify(x.ns)},"$id":${word("oid", x.id)}}}`;
    case "timestamp": return `{"$timestamp":{"t":${x.s},"i":${x.i}}}`;
  }
}
// What another program can do something with. Null is a value that JSON does not have.
type Bare = { text: string } | { json: string } | null;
function bare(x: Bson, lost: Lost): Bare {
  const text = (v: string, what: string): Bare => { more(lost, what); return { text: v }; };
  switch (x.t) {
    case "string": return { text: x.v };
    case "int": return { json: String(x.v) };
    case "bool": return { json: String(x.v) };
    case "double": if (Number.isFinite(x.v)) return { json: String(x.v) }; more(lost, "none"); return null;
    // Most programs would round it.
    case "long": return Number.isSafeInteger(Number(x.v)) ? { json: x.v } : text(x.v, "big whole number");
    case "decimal": return text(new Decimal128(x.v).toString(), "Decimal");
    case "objectId": return text(x.v, "ObjectId");
    case "date": return text(iso(x.v) ?? x.v, "date");
    case "timestamp": return text(new Date(x.s * 1000).toISOString(), "Timestamp");
    case "binary": return isUuid(x) ? text(uuid(x.v), "UUID") : text(base64(x.v), "binary value");
    case "regex": return text(`/${x.v}/${x.flags}`, "pattern");
    case "symbol": case "code": case "scoped": return text(x.v, x.t === "symbol" ? "Symbol" : "piece of code");
    case "pointer": return text(x.id, "DBPointer");
    case "minKey": case "maxKey": case "undefined": more(lost, "none"); return null;
    case "null": return null;
    case "object": return { json: `{${x.v.map(f => `${JSON.stringify(f.name)}:${simple(f.value, lost)}`).join(",")}}` };
    case "array": return { json: `[${x.v.map(v => simple(v, lost)).join(",")}]` };
  }
}
export function simple(x: Bson, lost: Lost): string { const b = bare(x, lost); return !b ? "null" : "json" in b ? b.json : JSON.stringify(b.text); }
const cell = (x: Bson | undefined, lost: Lost): string | null => { const b = x && bare(x, lost); return !b ? null : "json" in b ? b.json : b.text; };

// Documents, one after another, as the text of a file. `known`: the fields that were on
// offer for the columns, so that one which only comes later is told of.
export class Writer {
  lost: Lost = new Map();
  docs = 0;
  unknown = new Map<string, number>();
  #as: DocFormat;
  #fields: string[][];
  #known: Set<string>;
  constructor(as: DocFormat, fields: string[][], known: string[]) { this.#as = as; this.#fields = fields; this.#known = new Set(known); }
  get #list(): boolean { return this.#as.format !== "csv" && !this.#as.lines; }
  head(): string { return this.#as.format !== "csv" ? (this.#list ? "[" : "") : (this.#as.bom ? "\ufeff" : "") + (this.#as.names ? `${lineOf(this.#fields.map(p => p.join(".")), this.#as.separator, "")}\n` : ""); }
  doc(d: Field[]): string {
    const first = !this.docs++;
    if (this.#as.format === "csv") {
      for (const f of d) if (!this.#known.has(f.name) && (this.unknown.has(f.name) || this.unknown.size < 1000)) this.unknown.set(f.name, (this.unknown.get(f.name) || 0) + 1);
      return `${lineOf(this.#fields.map(p => cell(at(d, p), this.lost)), this.#as.separator, "")}\n`;
    }
    const x: Bson = { t: "object", v: d }, text = this.#as.format === "ejson" ? extended(x, this.lost) : simple(x, this.lost);
    return this.#list ? `${first ? "\n" : ",\n"}  ${text}` : `${text}\n`;
  }
  tail(): string { return this.#list ? (this.docs ? "\n]\n" : "]\n") : ""; }
}
const many = (n: number, w: string): string => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const all = (w: string[]): string => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`);
export function lostWords(lost: Lost, unknown: Map<string, number> = new Map()): string[] {
  const texts = [...lost].filter(([k]) => !/^(none|utf8|word|names|nan)$/.test(k)).sort((a, b) => b[1] - a[1]), n = (k: string) => lost.get(k) || 0, out: string[] = [], left = [...unknown.keys()];
  if (texts.length) out.push(`Written as text: ${all(texts.map(([k, v]) => many(v, k)))}.`);
  if (n("none")) out.push(`${many(n("none"), "value")} that this format does not have, such as NaN, ${n("none") === 1 ? "is" : "are"} left empty.`);
  if (n("utf8")) out.push(`${many(n("utf8"), "text")} had bytes that are not UTF-8. Those bytes were replaced.`);
  if (n("names") || n("nan")) out.push(`${many(n("names") + n("nan"), "value")} had something odd inside that JSON cannot say, and ${n("names") + n("nan") === 1 ? "is" : "are"} written the usual way.`);
  if (n("word")) out.push(`${many(n("word"), "field")} ${n("word") === 1 ? "has" : "have"} a name that Extended JSON uses itself, such as $date. An import will take ${n("word") === 1 ? "it" : "them"} for that.`);
  if (left.length) out.push(`Not in the file, as the first documents did not have them: ${all([...left.slice(0, 5), ...(left.length > 5 ? [`${(left.length - 5).toLocaleString("en")} more`] : [])])}.`);
  return out;
}
// Which columns a CSV can have. What is in a list has no column of its own, and an
// object has one for each of its fields.
export function columnsOf(fields: { path: string[]; types: { t: string }[] }[]): string[][] {
  const key = (p: string[]) => JSON.stringify(p), types = new Map(fields.map(f => [key(f.path), new Set(f.types.map(t => t.t))]));
  const above = (p: string[]) => p.slice(1).map((_, i) => p.slice(0, i + 1)), listed = (p: string[]) => above(p).some(a => types.get(key(a))?.has("array")), full = new Set(fields.filter(f => !listed(f.path)).flatMap(f => above(f.path)).map(key));
  return fields.filter(f => !listed(f.path) && !(full.has(key(f.path)) && f.types.every(t => t.t === "object" || t.t === "null"))).map(f => f.path);
}

// ---- reading JSON ----------------------------------------------------------------
const LONG = 2n ** 63n, NUMBER = /-?\d+(\.\d+)?([eE][-+]?\d+)?/y, TEXT = /"(?:[^"\\]|\\[\s\S])*"/y, SPACE = /[\s\ufeff]*/y;
const wrong = (what: string): never => { throw new Error(what); };
// Of a text that is known to be right as JSON. Not with JSON.parse: it changes the order
// of names like "10", and rounds what is long. `words`: how many types it had words for.
export function docOf(s: string, count: { words: number; rounded: number } = { words: 0, rounded: 0 }): Field[] {
  let i = 0;
  const take = (re: RegExp): string => { re.lastIndex = i; const m = re.exec(s); if (!m) return wrong("This is not right as JSON."); i += m[0].length; return m[0]; };
  const space = (): string => { take(SPACE); return s[i] || ""; };
  const string = (): string => { const t = take(TEXT); return t.includes("\\") ? JSON.parse(t) as string : t.slice(1, -1); };
  const value = (depth: number): Bson => {
    if (depth > DEEPEST) wrong("It is nested too deep.");
    const c = space();
    if (c === '"') return { t: "string", v: string() };
    if (c === "{") {
      const v: Field[] = [];
      i++;
      while (space() !== "}") { if (s[i] === ",") { i++; space(); } const name = string(); space(); i++; v.push({ name, value: value(depth + 1) }); }
      i++;
      const x = v[0]?.name.startsWith("$") ? typed(v) : null;
      if (x) count.words++;
      return x || { t: "object", v };
    }
    if (c === "[") {
      const v: Bson[] = [];
      i++;
      while (space() !== "]") { if (s[i] === ",") i++; v.push(value(depth + 1)); }
      i++;
      return { t: "array", v };
    }
    for (const [w, x] of [["true", { t: "bool", v: true }], ["false", { t: "bool", v: false }], ["null", { t: "null" }]] as const) if (s.startsWith(w, i)) { i += w.length; return x; }
    const n = take(NUMBER), v = Number(n);
    if (/^-?\d+$/.test(n) && !Object.is(v, -0)) {
      if (v >= -(2 ** 31) && v < 2 ** 31) return { t: "int", v };
      const big = BigInt(n);
      if (big >= -LONG && big < LONG) return { t: "long", v: String(big) };
      if (BigInt(v) !== big) count.rounded++;
    }
    return Number.isFinite(v) ? { t: "double", v } : wrong(`The number ${n.slice(0, 30)} is too big.`);
  };
  const x = value(0);
  return x.t === "object" ? x.v : wrong("It is not an object.");
}
// { "$oid": "…" } and the like. Null: it is only an object with such a name in it.
function typed(v: Field[]): Bson | null {
  const [a, b] = v as [Field, Field | undefined], name = a.name.slice(1), one = v.length === 1, s = a.value.t === "string" ? a.value.v : null, no = (what: string): never => wrong(`${a.name} takes ${what}.`);
  const field = (x: Bson, n: string): Bson | undefined => (x.t === "object" ? x.v.find(f => f.name === n)?.value : undefined), text = (x: Bson | undefined): string | null => (x?.t === "string" ? x.v : null);
  const whole = (x: Bson | undefined, top: number): number => { const n = x?.t === "int" ? x.v : x?.t === "long" ? Number(x.v) : x?.t === "double" ? x.v : -1; return Number.isInteger(n) && n >= 0 && n <= top ? n : no("whole numbers"); };
  const as = (type: string, what: string): Bson => { if (s === null) return no(what); try { return valueOf(type, s); } catch { return no(what); } };
  const bytes = (t: string | null, sub: number): Bson => (t === null || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(t) || !(sub >= 0 && sub <= 255) ? no("bytes in Base64, and their kind") : { t: "binary", sub, v: Uint8Array.from(Buffer.from(t, "base64")) });
  const pattern = (p: string | null, flags: string | null): Bson => (p === null || flags === null || !/^[a-z]*$/.test(flags) || p.includes("\0") ? no("a pattern and its letters") : { t: "regex", v: p, flags: [...new Set(flags)].sort().join("") });
  if (one) switch (name) {
    case "oid": return s !== null && /^[0-9a-f]{24}$/i.test(s) ? { t: "objectId", v: s.toLowerCase() } : no("24 digits, 0 to 9 and a to f");
    case "numberInt": return as("int", "a whole number in quotes");
    case "numberLong": return as("long", "a whole number in quotes");
    case "numberDouble": return as("double", "a number in quotes");
    case "numberDecimal": return as("decimal", "a number in quotes");
    case "symbol": return s === null ? no("a text") : { t: "symbol", v: s };
    case "code": return s === null ? no("a text") : { t: "code", v: s };
    case "uuid": return s !== null && /^[0-9a-f]{32}$/i.test(s.replace(/-/g, "")) ? { t: "binary", sub: 4, v: Uint8Array.from(Buffer.from(s.replace(/-/g, ""), "hex")) } : no("32 digits, 0 to 9 and a to f");
    // Older programs wrote the milliseconds as they are.
    case "date": return a.value.t === "int" || a.value.t === "long" ? { t: "date", v: String(a.value.v) } : as("date", "a date, such as 2026-01-31T10:00:00Z");
    case "binary": return bytes(text(field(a.value, "base64")), parseInt(text(field(a.value, "subType")) ?? "x", 16));
    case "timestamp": return { t: "timestamp", s: whole(field(a.value, "t"), 2 ** 32 - 1), i: whole(field(a.value, "i"), 2 ** 32 - 1) };
    case "regularExpression": return pattern(text(field(a.value, "pattern")), text(field(a.value, "options")));
    case "minKey": case "maxKey": return a.value.t === "int" ? { t: name } : no("1");
    case "undefined": return { t: "undefined" };
    case "dbPointer": { const ns = text(field(a.value, "$ref")), id = field(a.value, "$id"); return ns !== null && id?.t === "objectId" ? { t: "pointer", ns, id: id.v } : no("a collection and an ObjectId"); }
  }
  if (v.length === 2 && b) {
    if (name === "code" && b.name === "$scope" && b.value.t === "object") return s === null ? no("a text") : { t: "scoped", v: s, scope: b.value.v };
    if (name === "binary" && b.name === "$type" && b.value.t === "string") return bytes(s, parseInt(b.value.v, 16));
    if (name === "regex" && b.name === "$options") return s === null ? null : pattern(s, text(b.value));
  }
  return null;
}

// ---- reading CSV -----------------------------------------------------------------
const DATE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:Z|[+-]\d\d:?\d\d)?)?$/i, PLAIN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[-+]?\d+)?$/i;
// A number in the smallest type that keeps all of its digits.
function number(s: string): Bson {
  const v = Number(s), digits = s.replace(/e.*$/i, "").replace(/[-.]/g, "").replace(/^0+/, "").length;
  if (/^-?\d+$/.test(s) && !Object.is(v, -0)) {
    if (v >= -(2 ** 31) && v < 2 ** 31) return { t: "int", v };
    const n = BigInt(s);
    if (n >= -LONG && n < LONG) return { t: "long", v: String(n) };
  }
  return digits <= 15 && Number.isFinite(v) ? { t: "double", v } : valueOf("decimal", s);
}
export function cellOf(s: string, as: DocCell): Bson {
  switch (as) {
    case "string": return { t: "string", v: s };
    case "number": if (!PLAIN.test(s.trim())) return wrong(`"${s.slice(0, 40)}" is not a number.`); return number(s.trim());
    case "bool": return /^(true|false)$/i.test(s.trim()) ? valueOf("bool", s) : wrong(`"${s.slice(0, 40)}" is not true or false.`);
    case "date": if (!DATE.test(s.trim())) return wrong(`"${s.slice(0, 40)}" is not a date such as 2026-01-31T10:00:00Z.`); return valueOf("date", s);
    case "objectId": return /^[0-9a-f]{24}$/i.test(s.trim()) ? valueOf("objectId", s) : wrong(`"${s.slice(0, 40)}" is not an ObjectId.`);
    case "json": { try { JSON.parse(s); } catch { return wrong(`"${s.slice(0, 40)}" is not right as JSON.`); } return docOf(`{"v":${s}}`)[0]!.value; }
  }
}
// What all values of a column can be. Numbers as people write them, so 007 stays a text.
const ORDER: DocCell[] = ["objectId", "bool", "number", "date", "json"];
export class Guess {
  #can = new Set<DocCell>(ORDER);
  #any = false;
  see(s: string | null): void {
    if (s === null || !this.#can.size) return;
    this.#any = true;
    for (const c of this.#can) if ((c === "json" && !/^\s*[[{]/.test(s)) || (c === "number" && /e/i.test(s))) this.#can.delete(c); else try { cellOf(s, c); } catch { this.#can.delete(c); }
  }
  get best(): DocCell { return (this.#any && ORDER.find(c => this.#can.has(c))) || "string"; }
}
export interface Column { path: string[]; as: DocCell }
// An empty cell is no field at all, as nobody could say what it was.
export function rowOf(cells: (string | null)[], columns: (Column | null)[]): Field[] {
  let d: Field[] = [];
  for (const [i, c] of columns.entries()) {
    const s = cells[i];
    if (!c || s === null || s === undefined) continue;
    let v: Bson;
    try { v = cellOf(s, c.as); } catch (err) { return wrong(`${c.path.join(".")}: ${(err as Error).message}`); }
    for (let k = 1; k < c.path.length; k++) if (!at(d, c.path.slice(0, k))) d = put(d, c.path.slice(0, k), { t: "object", v: [] });
    d = put(d, c.path, v);
  }
  return d;
}
// price and price.net cannot both be, nor the same one twice.
export function clash(columns: (Column | null)[]): string | null {
  const seen = columns.flatMap(c => (c ? [c.path] : []));
  for (const [i, a] of seen.entries()) for (const [k, b] of seen.entries()) if (i !== k && a.every((p, n) => p === b[n])) return a.length === b.length ? `Two columns are called ${a.join(".")}.` : `${a.join(".")} and ${b.join(".")} cannot both be in one document.`;
  return null;
}

// ---- before it is sent -----------------------------------------------------------
// Answers with its size.
export function fitting(d: Field[]): number {
  const n = twice({ t: "object", v: d }), id = d.find(f => f.name === "_id")?.value.t;
  if (n !== null) wrong(`It has the field ${n} twice.`);
  if (id === "array" || id === "undefined" || id === "regex") wrong("An _id cannot be a list or a pattern.");
  const size = writeDoc(d).length;
  if (size > 16 * 1024 * 1024) wrong("It is larger than 16 MB, which is the most for a document.");
  sendable(d);
  return size;
}
