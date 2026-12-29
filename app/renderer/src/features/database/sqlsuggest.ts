// What could come next in SQL that is being typed. It only reads the text and is
// told the names there are, so nothing here asks a server. The text is not
// finished, so it never takes for granted that it makes sense: where it is not
// sure, it suggests less.
import { RESERVED, functions, keywords } from "./sqlwords.ts";
import type { DbColumn } from "../../../../types/db.ts";
import type { SqlEngine } from "../../../../types/settings.ts";

export type SuggestKind = "join" | "column" | "table" | "view" | "schema" | "function" | "keyword";
export interface Suggestion { label: string; insert: string; note: string; kind: SuggestKind; back?: number }   // `back`: how far the caret goes back in it
export interface Suggestions { from: number; to: number; list: Suggestion[] }
export interface NamedTable { schema: string; name: string; kind: "table" | "view"; shown: boolean }     // `shown`: found without its schema
export interface Names {
  tables: NamedTable[];
  schemas: string[];
  columns(schema: string, table: string): DbColumn[] | null;     // null while they are not known. Whoever answers may go and ask
}
const MOST = 100, BIG = 256 * 1024;

// ---- the pieces of it ------------------------------------------------------
type Token = { kind: "word" | "name" | "text" | "number" | "mark" | "note"; text: string; from: number; to: number; open?: true };
function pieces(sql: string, engine: SqlEngine): Token[] {
  const my = engine === "mariadb", out: Token[] = [];
  let i = 0;
  const add = (kind: Token["kind"], to: number, text = sql.slice(i, to), open = false) => { out.push({ kind, text, from: i, to, ...(open ? { open: true as const } : {}) }); i = to; };
  const past = (mark: string, start: number) => { const at = sql.indexOf(mark, start); return at < 0 ? null : at + mark.length; };
  while (i < sql.length) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if (/\s/.test(c)) { i++; continue; }
    if ((two === "--" && (!my || /^(\s|$)/.test(sql.slice(i + 2, i + 3)))) || (my && c === "#")) { const e = past("\n", i); add("note", e ?? sql.length, "", e === null); continue; }
    if (two === "/*") { const e = past("*/", i + 2); add("note", e ?? sql.length, "", e === null); continue; }
    if (c === "'" || c === '"' || (my && c === "`")) {
      const name = c !== "'" && !(my && c === '"'), slash = !name && (my || /(^|[^\w$])e$/i.test(sql.slice(Math.max(0, i - 2), i)));
      let j = i + 1, text = "", closed = false;
      while (j < sql.length) {
        if (slash && sql[j] === "\\") j += 2;
        else if (sql[j] === c && sql[j + 1] === c) { text += c; j += 2; }
        else if (sql[j] === c) { j++; closed = true; break; }
        else text += sql[j++];
      }
      add(name ? "name" : "text", Math.min(j, sql.length), text, !closed);
      continue;
    }
    const tag = !my && c === "$" ? /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 70))?.[0] : undefined;
    if (tag) { const e = past(tag, i + tag.length); add("text", e ?? sql.length, "", e === null); continue; }
    const word = /^[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/.exec(sql.slice(i, i + 300))?.[0];
    if (word) { add("word", i + word.length); continue; }
    const number = /^(\d[\w.]*|\.\d\w*)/.exec(sql.slice(i, i + 100))?.[0];
    if (number) { add("number", i + number.length); continue; }
    add("mark", i + 1);
  }
  return out;
}

// ---- which tables it names, and where the caret is among them -----------------
// Brackets make groups. What a query names is seen from in there, and not from
// beside it. UNION starts anew in the same one.
type Clause = "first" | "table" | "behind" | "value" | "set" | "columns" | "name" | "other";
interface Ref { schema: string | null; name: string; as: string | null; at: string[]; into: boolean }
interface Group { path: string[]; clause: Clause; list: boolean; part: number; id: number; deaf: boolean; last: Token | null; into: Ref | null; on: boolean; with: boolean }
const NOT_AS = new Set("on using where group order having limit offset set values select union except intersect join left right inner outer cross full natural straight_join returning for window fetch into from when then lateral tablesample partition force use ignore as default and or".split(" "));

function read(tokens: Token[], stop: number) {
  const refs: Ref[] = [], withs: string[] = [];
  let ids = 0, here: Group | null = null;
  const group = (up: Group | null, clause: Clause, deaf = false): Group => { const id = ++ids; return { path: [...(up?.path || []), `${id}:0`], clause, list: false, part: 0, id, deaf, last: null, into: null, on: false, with: false }; };
  const stack: Group[] = [group(null, "first")];
  const copy = (g: Group): Group => ({ ...g, path: [...g.path] });
  for (let i = 0; i <= tokens.length; i++) {
    const g = stack.at(-1)!, t = tokens[i];
    if (!here && i === stop) here = copy(g);
    if (!t) break;
    const low = t.kind === "word" ? t.text.toLowerCase() : "", was = g.last, prev = was?.kind === "word" ? was.text.toLowerCase() : "";
    g.last = t;
    if (t.kind === "mark") {
      if (t.text === "(") {
        const into = g.clause === "behind" && refs.at(-1)?.into && !refs.at(-1)!.as ? refs.at(-1)! : null;
        const n = group(g, into ? "columns" : g.clause === "table" ? "first" : g.clause === "other" ? "other" : "value", ["extract", "substring", "trim", "overlay", "position"].includes(prev));
        n.into = into;
        if (prev === "using" && g.clause !== "table") n.on = true;
        stack.push(n);
      } else if (t.text === ")") {
        if (stack.length > 1) stack.pop();
        const up = stack.at(-1)!;
        up.last = t;
        // A query in brackets instead of a table: its name comes next.
        if (up.clause === "table") up.clause = "name";
      } else if (t.text === ",") {
        if (g.list && g.clause !== "value") g.clause = "table";
      } else if (g.clause === "behind" && t.text === "=") g.clause = "value";
      continue;
    }
    if (g.clause === "table" && (t.kind === "name" || (t.kind === "word" && !["only", "lateral", "select", "set", "table", "if", "exists", "not"].includes(low)))) {
      // schema.table, and what it is called here.
      let parts = [t], j = i + 1;
      while (tokens[j]?.text === "." && tokens[j].kind === "mark" && tokens[j + 1] && /^(name|word)$/.test(tokens[j + 1].kind) && !(j <= stop && stop <= j + 1)) { parts.push(tokens[j + 1]); j += 2; }
      // Only its schema is there yet, and the caret behind the dot.
      if (tokens[j]?.text === "." && stop === j + 1) { if (!here) here = copy({ ...g, last: tokens[j] }); g.clause = "behind"; g.last = tokens[j]; i = j; continue; }
      if (stop > i && stop < j) { /* the caret is in the name */ if (!here) here = copy({ ...g, last: tokens[stop - 1] }); }
      parts = parts.slice(-2);
      const as = tokens[j]?.kind === "word" && tokens[j].text.toLowerCase() === "as" ? j + 1 : j, a = tokens[as];
      const named = a && as !== stop && j !== stop && (a.kind === "name" || (a.kind === "word" && !NOT_AS.has(a.text.toLowerCase()))) ? a : null;
      const one = (x: Token) => (x.kind === "word" && !x.text.startsWith("\0") ? x.text : `"${x.text}`);
      refs.push({ schema: parts.length > 1 ? one(parts[0]) : null, name: one(parts.at(-1)!), as: named ? one(named) : null, at: [...g.path], into: prev === "into" });
      const end = named ? as : j - 1;
      if (!here && stop > i && stop <= end) here = { ...copy(g), clause: "behind", last: tokens[stop - 1] };
      g.last = tokens[end];
      g.clause = "behind";
      i = end;
      continue;
    }
    if (t.kind !== "word") { if (g.clause === "name") g.clause = "behind"; continue; }
    switch (low) {
      case "from": if (g.deaf || prev === "distinct") { g.clause = "value"; break; } g.clause = "table"; g.list = true; g.on = false; break;
      case "join": case "straight_join": g.clause = "table"; g.on = false; break;
      case "into": g.clause = "table"; g.list = false; break;
      case "update": if (["for", "key", "do", "on"].includes(prev)) g.clause = prev === "key" ? "set" : "other"; else { g.clause = "table"; g.list = false; } break;
      case "table": case "truncate": case "describe": case "vacuum": case "analyze": if (g.clause === "first" || g.clause === "other") g.clause = "table"; break;
      case "using": if (g.clause !== "behind" || /^delete$/i.test(tokens[0]?.text || "")) { g.clause = "table"; g.list = true; } break;
      case "on": g.clause = "value"; g.on = true; break;
      case "set": g.clause = prev && g.clause === "first" ? "other" : "set"; g.list = false; break;
      case "select": case "where": case "having": case "by": case "returning": case "values": case "when": case "then": case "else": case "and": case "or": case "limit": case "offset": case "call":
        g.clause = "value"; g.list = false; if (low !== "and" && low !== "or") g.on = false; break;
      case "with": if (g.clause === "first") { g.clause = "name"; g.with = true; } break;
      case "as": if (g.with && was && was.kind !== "mark") withs.push(was.text); g.clause = g.with || g.clause === "other" ? "other" : g.clause === "behind" ? "behind" : "name"; break;
      case "union": case "except": case "intersect": g.path[g.path.length - 1] = `${g.id}:${++g.part}`; g.clause = "first"; g.list = false; break;
      case "create": case "alter": case "drop": case "grant": case "revoke": case "show": case "comment": case "begin": case "commit": case "rollback": case "use": if (g.clause === "first") g.clause = "other"; break;
      case "insert": case "delete": case "replace": case "explain": break;
      default: if (g.clause === "name") g.clause = g.with ? "name" : "value"; else if (g.clause === "first") g.clause = "other";
    }
  }
  return { refs, withs, here: here || copy(stack.at(-1)!) };
}

// ---- what fits -------------------------------------------------------------
// How well a name fits what was typed: how it begins, how a word in it begins,
// or that it is in there somewhere.
export function fit(name: string, typed: string): number {
  if (!typed) return 0;
  const n = name.toLowerCase(), at = n.indexOf(typed);
  if (at === 0) return n === typed ? 0 : 1;
  if (at > 0 && /[^a-z0-9]/.test(n[at - 1])) return 2;
  return at > 0 && typed.length > 1 ? 3 : -1;
}
export const quoteName = (name: string, engine: SqlEngine, always = false): string => {
  const plain = engine === "postgres" ? /^[a-z_][a-z0-9_$]*$/ : /^[A-Za-z_][\w$]*$/, q = engine === "postgres" ? '"' : "`";
  return !always && plain.test(name) && !RESERVED[engine].has(name.toLowerCase()) ? name : q + name.replaceAll(q, q + q) + q;
};

// `asked`: with Ctrl+Space, and not by typing a letter.
export function suggest(sql: string, at: number, engine: SqlEngine, names: Names, asked: boolean): Suggestions | null {
  if (sql.length > BIG) return null;
  const pg = engine === "postgres";
  let before = pieces(sql.slice(0, at), engine);
  for (let i = before.length - 1; i >= 0; i--) if (before[i].kind === "mark" && before[i].text === ";") { before = before.slice(i + 1); break; }
  const end = before.at(-1);
  if (end?.open && end.kind !== "name") return null;                // in a text or a comment
  if (end?.kind === "number" && end.to === at) return null;
  // What is typed of a word goes, and so does the rest of it behind the caret.
  const part = end && (end.open || (end.kind === "word" && end.to === at)) ? end : null, quoted = !!part?.open, typed = (part?.text || "").toLowerCase();
  if (part) before = before.slice(0, -1);
  const mark = pg ? '"' : "`", rest = quoted ? (sql[at] === mark ? 1 : 0) : /^[\w$\u0080-\uffff]*/.exec(sql.slice(at, at + 300))![0].length;
  const from = part ? part.from : at, to = at + rest;
  before = before.filter(t => t.kind !== "note");
  let after = pieces(sql.slice(to), engine).filter(t => t.kind !== "note");
  const over = after.findIndex(t => t.kind === "mark" && t.text === ";");
  if (over >= 0) after = after.slice(0, over);
  // The names before a dot.
  const chain: Token[] = [];
  let head = before.length;
  while (head >= 2 && before[head - 1].text === "." && before[head - 1].kind === "mark" && /^(word|name)$/.test(before[head - 2].kind)) { chain.unshift(before[head - 2]); head -= 2; }
  if (!chain.length && before.at(-1)?.text === "." ) return null;
  const { refs, withs, here } = read([...before, ...after], before.length), last = before[head - 1], clause = here.clause;

  // ---- the tables that can be meant here
  const same = (x: string, name: string) => (x.startsWith('"') ? x.slice(1) === name || (!pg && x.slice(1).toLowerCase() === name.toLowerCase()) : x.toLowerCase() === name.toLowerCase());
  const bare = (x: string) => (x.startsWith('"') ? x.slice(1) : x);
  const text = (t: Token) => (t.kind === "name" ? `"${t.text}` : t.text);
  const find = (schema: string | null, name: string) => names.tables.find(t => same(name, t.name) && (schema === null ? t.shown : same(schema, t.schema)));
  const mine = refs.filter(r => r.at.every((p, i) => here.path[i] === p)).map(r => ({ ...r, table: r.schema === null && withs.some(w => same(r.name, w)) ? undefined : find(r.schema, r.name) }));
  const known = mine.map(r => ({ ...r, call: r.as ?? r.name, columns: r.table ? names.columns(r.table.schema, r.table.name) || [] : [] }));
  const q = (n: string) => quoteName(n, engine, quoted), called = (r: { call: string }) => (r.call.startsWith('"') ? quoteName(bare(r.call), engine) : r.call);      // as you wrote it

  const out: { s: Suggestion; rank: number; order: number }[] = [];
  const add = (s: Suggestion, order: number, by = s.label) => { const rank = fit(by, typed); if (rank >= 0) out.push({ s, rank, order }); };
  const done = (): Suggestions | null => {
    if (!out.length) return null;
    const seen = new Set<string>();
    const list = out.sort((a, b) => a.rank - b.rank || a.order - b.order).map(o => o.s).filter(s => !seen.has(s.insert) && seen.add(s.insert)).slice(0, MOST);
    return { from, to, list };
  };
  const column = (c: DbColumn, insert: string, note = "") => add({ label: c.name, insert, note: [c.type, c.key ? "key" : "", note].filter(Boolean).join(" \u00b7 "), kind: "column" }, 1);
  const tables = (l: NamedTable[], named: boolean) => l.forEach(t => {
    const full = named || t.shown ? q(t.name) : `${quoteName(t.schema, engine, quoted)}.${q(t.name)}`;
    add({ label: named || t.shown ? t.name : `${t.schema}.${t.name}`, insert: full, note: linked.has(t) ? `${t.kind} \u00b7 linked` : t.kind, kind: t.kind }, linked.has(t) ? 0 : t.shown ? 1 : 2, fit(t.name, typed) >= 0 ? t.name : `${t.schema}.${t.name}`);
  });
  // The ones that a foreign key leads to from what is there already, or that lead to it.
  const linked = new Set(clause === "table" ? known.flatMap(r => r.columns.flatMap(c => (c.fk ? names.tables.filter(t => t.schema === c.fk!.schema && t.name === c.fk!.table) : []))) : []);

  if (chain.length) {
    const [a, b] = chain.map(text);
    if (chain.length > 2) return null;
    if (b !== undefined) { const t = find(a, b); (t && names.columns(t.schema, t.name) || []).forEach(c => column(c, q(c.name))); return done(); }
    const r = clause === "table" ? undefined : known.findLast(r => same(a, bare(r.call))) || known.findLast(r => same(a, bare(r.name)));
    if (r) { r.columns.forEach(c => column(c, q(c.name))); return done(); }
    tables(names.tables.filter(t => same(a, t.schema)), true);
    return done();
  }

  // ---- where it is, and what goes there
  const lastWord = last?.kind === "word" ? last.text.toLowerCase() : "", fresh = !typed && !asked && !quoted;
  const joined = known.at(-1), on = here.on && lastWord === "on" && known.length > 1;
  // By typing, it opens for a letter. For a blank only where the next thing is a name we know.
  if (fresh && !(/\s$/.test(sql.slice(0, at)) && !/\n\s*$/.test(sql.slice(0, at)) && ((clause === "table" && /^(from|join|into|update)$/.test(lastWord)) || on))) return null;
  // In capitals, unless the rest of it is written small.
  const small = before.concat(after).some(t => t.kind === "word" && RESERVED[engine].has(t.text.toLowerCase()) && t.text === t.text.toLowerCase()) && !before.concat(after).some(t => t.kind === "word" && RESERVED[engine].has(t.text.toLowerCase()) && t.text === t.text.toUpperCase());
  const say = (l: string[], order: number) => { if (!quoted) for (const k of l) { const w = small ? k.toLowerCase() : k; add({ label: w, insert: w, note: "", kind: "keyword" }, order); } };
  if (clause === "name") return null;                               // a name of your own comes here
  if (clause === "first") { say(here.path.length > 1 ? ["SELECT", "WITH", "VALUES"] : keywords(engine, "first"), 5); return done(); }
  if (clause === "table") {
    withs.forEach(w => add({ label: w, insert: q(w), note: "from WITH", kind: "table" }, 0));
    tables(names.tables, false);
    if (pg || names.schemas.length > 1) names.schemas.forEach(s => add({ label: s, insert: quoteName(s, engine, quoted), note: pg ? "schema" : "database", kind: "schema" }, 3));
    return done();
  }
  if (clause === "columns") { const r = known.find(k => k.into && k.name === here.into?.name); r?.columns.forEach(c => column(c, q(c.name))); return done(); }
  // Behind a table a name of your own can come, so one letter is not enough.
  if (clause === "behind") { if (asked || typed.length > 1) say(keywords(engine, "table"), 5); return done(); }
  if (clause === "other") { say([...keywords(engine, "table"), ...keywords(engine, "after"), "TABLE", "INDEX", "VIEW", "COLUMN", "PRIMARY KEY", "REFERENCES", "NOT NULL", "DEFAULT", "UNIQUE", "IF EXISTS", "IF NOT EXISTS"], 5); return done(); }

  // Behind a value a word of SQL is due, and before one a name.
  const star = last?.text === "*" && last.kind === "mark" && !(["select", "distinct", "all", ",", "(", "."].includes((before[head - 2]?.text || "").toLowerCase()));
  const isValue = !!last && (last.kind === "text" || last.kind === "number" || last.kind === "name" || last.text === ")" || (last.text === "*" && !star)
    || (last.kind === "word" && (!RESERVED[engine].has(lastWord) || /^(null|true|false|end|current_date|current_time|current_timestamp|current_user|default)$/.test(lastWord)) && !/^(by|set|update|and|or|not|returning|values|distinct|when|then|else|between|like|ilike|in|is|limit|offset|interval)$/.test(lastWord)));
  if (isValue) { say(keywords(engine, "after"), 5); return done(); }
  if (clause === "set" && (lastWord === "set" || lastWord === "update" || last?.text === ",")) { known[0]?.columns.forEach(c => column(c, q(c.name))); return done(); }

  if (on && joined) for (const r of known.slice(0, -1)) {
    const link = (a: typeof r, b: typeof r) => a.columns.forEach(c => { if (c.fk && b.table && c.fk.schema === b.table.schema && c.fk.table === b.table.name) pair(a, c.name, b, c.fk.column); });
    const pair = (a: typeof r, x: string, b: typeof r, y: string) => { const [l, m] = a === joined ? [`${called(a)}.${quoteName(x, engine)}`, `${called(b)}.${quoteName(y, engine)}`] : [`${called(b)}.${quoteName(y, engine)}`, `${called(a)}.${quoteName(x, engine)}`]; add({ label: `${l} = ${m}`, insert: `${l} = ${m}`, note: "foreign key", kind: "join" }, 0); };
    link(joined, r); if (r.table !== joined.table) link(r, joined);
  }
  const often = new Map<string, number>();
  for (const r of known) for (const c of r.columns) often.set(c.name, (often.get(c.name) || 0) + 1);
  for (const r of known) for (const c of r.columns) column(c, here.on || often.get(c.name)! > 1 ? `${called(r)}.${q(c.name)}` : q(c.name), known.length > 1 ? bare(r.call) : "");
  if (known.length > 1 || known.some(r => r.as)) known.forEach(r => add({ label: bare(r.call), insert: quoted ? q(bare(r.call)) : called(r), note: r.as ? bare(r.name) : "table", kind: "table" }, 2));
  if (!quoted) for (const f of functions(engine)) add({ label: f.name, insert: `${f.name}()`, note: f.takes, kind: "function", ...(f.takes ? { back: 1 } : {}) }, 3);
  say(keywords(engine, "value"), 4);
  return done();
}
