// What could come next in a SELECT for MongoDB. The list of SQL does the work: a
// nested field is one name to it, with another sign for the dot while it looks.
import { quoteName, suggest, fit, type Suggestion, type Suggestions } from "../database/sqlsuggest.ts";
import { canAsk } from "./docs.ts";
import { typeName, type KnownField } from "./mongosuggest.ts";
import type { DbColumn } from "../../../../types/db.ts";

const DOT = "\ue000";
const WORDS = new Set("SELECT FROM WHERE AND OR NOT IN BETWEEN LIKE IS NULL TRUE FALSE ORDER BY ASC DESC LIMIT OFFSET AS GROUP HAVING".split(" "));
const TOTALS = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
const MADE: [string, string][] = [["ObjectId", "the _id of most documents"], ["ISODate", "a date"], ["NumberDecimal", "an exact number"], ["UUID", ""]];
const NAME = String.raw`(?:[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)`;

export function suggestMongoSql(sql: string, at: number, collections: { name: string; kind: string }[], fieldsOf: (collection: string) => KnownField[], asked: boolean): Suggestions | null {
  const code = sql.replace(/'(?:[^']|'')*(?:'|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, m => (m[0] === "'" ? "x" : " ").repeat(m.length));
  const own = new RegExp(String.raw`\bfrom\s+(?:\`[^\`]*\`|"[^"]*"|[^\s,;()]+)\s+(?:as\s+)?(${NAME})`, "i").exec(code)?.[1];
  // The dot after another name for the collection stays one.
  const text = [...sql.matchAll(/'(?:[^']|'')*(?:'|$)|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|`[^`]*(?:`|$)|"[^"]*(?:"|$)|[^'`"\-/]+|[\s\S]/g)].map(([p]) => (/^['`"\-/]/.test(p) ? p
    : p.replace(new RegExp(String.raw`${NAME}(?:\.${NAME})*\.?`, "g"), n => { const cut = own && n.toLowerCase().startsWith(`${own.toLowerCase()}.`) ? own.length + 1 : 0; return n.slice(0, cut) + n.slice(cut).replaceAll(".", DOT); }))).join("");
  const columns = new Map<string, DbColumn[]>();
  const got = suggest(text, at, "mariadb", {
    tables: collections.map(c => ({ schema: "", name: c.name.replaceAll(".", DOT), kind: c.kind === "view" ? "view" : "table", shown: true })), schemas: [""],
    columns: (_, name) => {
      let l = columns.get(name);
      if (!l) columns.set(name, l = fieldsOf(name.replaceAll(DOT, ".")).filter(f => canAsk(f.path)).map(f => ({ name: f.path.join(DOT), type: f.types.map(typeName).join(", "), kind: "other", key: false })));
      return l;
    },
  }, asked);
  const from = got?.from ?? at - (/[A-Za-z]*$/.exec(sql.slice(0, at))![0].length), quoted = sql[from] === "`";
  const written = (name: string): string => { const parts = name.split(DOT); return !quoted && parts.every(p => quoteName(p, "mariadb") === p) ? parts.join(".") : quoteName(parts.join("."), "mariadb", true); };
  const list = (got?.list || []).flatMap((s): Suggestion[] => {
    if (s.kind === "keyword") return s.label.split(" ").every(w => WORDS.has(w.toUpperCase())) ? [s] : [];
    if (s.kind === "column" || s.kind === "table" || s.kind === "view") {
      if (s.note === "table" && s.kind === "table" && !collections.some(c => c.name.replaceAll(".", DOT) === s.label)) return [s];
      return [{ ...s, label: s.label.replaceAll(DOT, "."), insert: s.label === own ? s.insert : written(s.label), note: s.kind === "table" ? s.note.replace("table", "collection") : s.note }];
    }
    return s.kind === "function" && TOTALS.has(s.label.toUpperCase()) ? [s] : [];
  });
  // Where a value goes, the types that have no text of their own in SQL.
  const word = sql.slice(from, at).toLowerCase(), before = code.slice(0, from);
  if (!quoted && (word || asked) && /\bwhere\b/i.test(before) && /(?:[=<>(,]|\b(?:between|and))\s*$/i.test(before) && !/['"`]\s*$/.test(before) && !insideText(sql, at)) {
    const after = /[=<>]\s*$|\bbetween\s*$|\bin\s*\([^)]*$|\bbetween\b[^()]*?\band\s*$/i.test(before);
    if (after) for (const [name, note] of MADE) if (fit(name, word) >= 0) list.push({ label: `${name}('')`, insert: `${name}('')`, note, kind: "function", back: 2 });
  }
  return list.length ? { from, to: got?.to ?? at + /^\w*/.exec(sql.slice(at))![0].length, list } : null;
}
const insideText = (sql: string, at: number): boolean => { const m = [...sql.slice(0, at).matchAll(/'(?:[^']|'')*('|$)|--[^\n]*|\/\*[\s\S]*?(\*\/|$)/g)].at(-1); return !!m && m.index + m[0].length === at && !(m[0].length > 1 && m[1] === "'") && !m[2]; };
