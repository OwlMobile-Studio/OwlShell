// What could come next in db.users.find({ … }).sort({ … }). Inside the brackets it
// is what the filter, the fields and the sort of a collection suggest.
import { fit, type Suggestion, type Suggestions } from "../database/sqlsuggest.ts";
import { suggestMongo, type KnownField, type Part } from "./mongosuggest.ts";

const PART: Record<string, Part[]> = { find: ["filter", "fields"], findOne: ["filter", "fields"], sort: ["sort"], projection: ["fields"], project: ["fields"] };
const FIRST: [string, string][] = [["find", "filter, fields"], ["findOne", "filter, fields"], ["aggregate", "[{ a step }, \u2026]"]];
const AFTER: [string, string][] = [["sort", "{ name: 1 or -1 }"], ["limit", "how many"], ["skip", "how many"], ["projection", "fields"]];
// Texts, comments and patterns, that can have brackets in them.
const DEAF = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|(?<=[:,([]\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/\w*/g;

export function suggestCommand(text: string, at: number, collections: { name: string; kind: string }[], fieldsOf: (collection: string) => KnownField[], asked: boolean): Suggestions | null {
  if (text.length > 64 * 1024) return null;
  const code = text.replace(DEAF, m => (m.startsWith("//") || m.startsWith("/*") ? " " : "x").repeat(m.length));
  // Which call the caret is in, and in which of its arguments.
  let depth = 0, name = "", from = 0, arg = 0, inside: { name: string; from: number; to: number; arg: number } | null = null;
  const end = (to: number): void => { if (!inside && from <= at && at <= to) inside = { name, from, to, arg }; };
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (/[([{]/.test(c)) { if (++depth === 1) { name = c === "(" ? /(\w*)\s*$/.exec(code.slice(0, i))![1]! : ""; from = i + 1; arg = 0; } }
    else if (/[)\]}]/.test(c)) { if (depth === 1) end(i); depth = Math.max(0, depth - 1); }
    else if (c === "," && depth === 1) { end(i); from = i + 1; arg++; }
  }
  if (depth) end(code.length);
  const quoted = /\bdb\s*(?:\.\s*getCollection\s*\(|\[)\s*(?:"([^"\n]*)"|'([^'\n]*)')/.exec(text), collection = quoted ? quoted[1] ?? quoted[2]! : /\bdb\s*\.\s*([\w$]+(?:\.[\w$]+)*)\.\w+\s*\(/.exec(code)?.[1] ?? "";
  const spot = inside as { name: string; from: number; to: number; arg: number } | null;
  if (spot) {
    const part = PART[spot.name]?.[spot.arg];
    if (!part) return null;
    const lead = /^\s*/.exec(text.slice(spot.from, at))![0].length, start = spot.from + lead, r = suggestMongo(text.slice(start, spot.to), at - start, part, fieldsOf(collection), asked);
    return r && { ...r, from: r.from + start, to: r.to + start };
  }

  const before = code.slice(0, at), out: { s: Suggestion; rank: number }[] = [], rest = /^[\w$]*/.exec(code.slice(at))![0].length;
  const add = (typed: string, s: Suggestion): void => { const rank = fit(s.label, typed.toLowerCase()); if (rank >= 0) out.push({ s, rank }); };
  const calls = (typed: string, all: [string, string][]): void => { const has = /^\s*\(/.test(code.slice(at + rest)); for (const [n, note] of all) add(typed, { label: n, insert: has ? n : `${n}()`, note, kind: "function", ...(has ? {} : { back: 1 }) }); };
  const done = (typed: string): Suggestions | null => (out.length ? { from: at - typed.length, to: at + rest, list: out.sort((a, b) => a.rank - b.rank).map(o => o.s).slice(0, 100) } : null);
  const chain = /[)\]]\s*\.\s*(\w*)$/.exec(before);
  if (chain) { calls(chain[1]!, /\bdb\s*(?:\.\s*getCollection\s*\([^()]*\)|\[[^\]]*\])\s*\.\s*\w*$/.test(before) ? FIRST : AFTER); return done(chain[1]!); }
  const typed = /(?:^|[\s;])db\.([\w$.]*)$/.exec(before)?.[1];
  if (typed === undefined) return null;
  // Behind the name of one it is what to do with it, unless the names of others go on.
  const dot = typed.lastIndexOf("."), own = typed.slice(0, dot);
  if (dot > 0 && collections.some(c => c.name === own) && !collections.some(c => c.name.startsWith(`${own}.`))) { calls(typed.slice(dot + 1), FIRST); return done(typed.slice(dot + 1)); }
  for (const c of collections) add(typed, { label: c.name, insert: c.name.split(".").every(p => /^[A-Za-z_$][\w$]*$/.test(p)) ? c.name : `getCollection(${JSON.stringify(c.name)})`, note: c.kind, kind: c.kind === "view" ? "view" : "table" });
  if (dot > 0 && collections.some(c => c.name === own)) { const l = out.length; calls(typed.slice(dot + 1), FIRST); for (const o of out.slice(l)) o.s = { ...o.s, label: `${own}.${o.s.label}`, insert: `${own}.${o.s.insert}` }; }
  return done(typed);
}
