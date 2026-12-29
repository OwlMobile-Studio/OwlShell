// How a value of a database is told in few words.
import { insertSql, mariadb, postgres } from "../../../../db/sql.ts";
import type { ColumnKind, DbCell, DbColumn } from "../../../../types/db.ts";
import type { SqlEngine } from "../../../../types/settings.ts";

const MAGIC: [string, string, string][] = [
  ["89504e47", "PNG image", "png"], ["ffd8ff", "JPEG image", "jpg"], ["47494638", "GIF image", "gif"], ["25504446", "PDF document", "pdf"],
  ["504b0304", "ZIP or Office file", "zip"], ["1f8b", "gzip file", "gz"],
];
// What the first bytes say it is, and the ending a file of it should have.
export function kindOfBytes(head: string): { name: string; ending: string } {
  const m = MAGIC.find(([start]) => head.startsWith(start));
  if (m) return { name: m[1], ending: m[2] };
  if (head.startsWith("52494646") && head.slice(16, 24) === "57454250") return { name: "WebP image", ending: "webp" };
  if (/^.{8}66747970(61766966|61766973)/.test(head)) return { name: "AVIF image", ending: "avif" };
  return { name: "Binary", ending: "bin" };
}
// How a browser is told of it, or null when it is no picture that one can show.
const SHOWS: Record<string, string> = { png: "png", jpg: "jpeg", gif: "gif", webp: "webp", avif: "avif" };
export const pictureOf = (head: string): string | null => { const m = SHOWS[kindOfBytes(head).ending]; return m ? `image/${m}` : null; };
// Eight to a line: where they are, the bytes, and the letters they would be.
export function hexLines(data: string): string {
  const all = atob(data), out: string[] = [];
  for (let i = 0; i < all.length; i += 8) {
    const eight = all.slice(i, i + 8), hex = [...eight].map(c => c.charCodeAt(0).toString(16).padStart(2, "0")).join(" ");
    out.push(`${i.toString(16).padStart(4, "0")}  ${hex.padEnd(23)}  ${eight.replace(/[^\x20-\x7e]/g, ".")}`);
  }
  return out.join("\n");
}
export const bytes = (n: number): string => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

// For a cell: its text on one line, and whether there is more to see than that.
export function brief(c: DbCell): { text: string; more: boolean; plain: boolean } {
  if (c === null) return { text: "NULL", more: false, plain: false };
  if (typeof c === "string") return { text: c.replace(/\s*\n\s*/g, " \u21b5 "), more: c.length > 60 || c.includes("\n"), plain: true };
  if ("cut" in c) return { text: `${c.cut.replace(/\s*\n\s*/g, " \u21b5 ")}\u2026`, more: true, plain: true };
  if ("big" in c) return { text: `JSON, about ${bytes(c.big)}`, more: true, plain: false };
  return { text: `${kindOfBytes(c.head).name}, ${bytes(c.bytes)}`, more: true, plain: false };
}

// Laid out, or null when it is not JSON. A number keeps its digits: parsing
// would round the long ones, so only the spaces between things change.
const TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;
const isJson = (text: string): boolean => { if (!/^\s*[[{]/.test(text)) return false; try { JSON.parse(text); return true; } catch { return false; } };
export function layOut(text: string): string | null {
  if (!isJson(text)) return null;
  let out = "", depth = 0;
  const line = () => `\n${"  ".repeat(depth)}`;
  for (const [t] of text.matchAll(TOKENS)) {
    if (t === "{" || t === "[") { out += t; depth++; out += line(); }
    else if (t === "}" || t === "]") {
      depth--;
      out = /[{[]\s*$/.test(out) && out.trimEnd().at(-1) === (t === "}" ? "{" : "[") ? out.trimEnd() + t : out + line() + t;
    } else if (t === ",") out += t + line();
    else if (t === ":") out += ": ";
    else out += t;
  }
  return out;
}

// On one line, with these between things.
const inLine = (text: string, comma: string, colon: string): string => [...text.matchAll(TOKENS)].map(([t]) => (t === "," ? comma : t === ":" ? colon : t)).join("");
// JSON that was laid out to be edited, written the way it was stored, so that
// only what you changed is another. `was` is what is there.
export function likeStored(text: string, was: string | null): string {
  if (was === null || !isJson(was) || !isJson(text)) return text;
  const bare = (s: string) => inLine(s, ",", ":");
  if (bare(text) === bare(was)) return was;
  for (const [comma, colon] of [[",", ":"], [", ", ": "], [",", ": "]]) if (inLine(was, comma, colon) === was) return inLine(text, comma, colon);
  return layOut(was) === was ? layOut(text)! : text;
}
// Where it stops being JSON, or null when it is all right. The browser only says
// where for some mistakes, so once it says there is one, it is looked for here.
const PIECE = /\s*(?:("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\w.])|(?:true|false|null)(?!\w))|([{}[\],:]))/y;
export function jsonWrong(text: string): string | null {
  if (!text.trim()) return null;
  try { JSON.parse(text); return null; } catch { /* where? */ }
  const inside: ("{" | "[")[] = [];
  let want: "value" | "first" | "name" | "names" | ":" | "," = "value", at = 0;
  for (;;) {
    PIECE.lastIndex = at;
    const m = PIECE.exec(text), start = at + (/^\s*/.exec(text.slice(at))![0].length);
    if (start >= text.length) return "Something is missing at the end";
    const mark = m?.[3], up = inside.at(-1);
    let fine = true;
    if (!m || (want === "," && !up)) fine = false;
    else if (want === "value" || want === "first") {
      if (mark === "{" || mark === "[") { inside.push(mark); want = mark === "{" ? "names" : "first"; }
      else if (mark === "]" && want === "first") { inside.pop(); want = ","; }
      else if (mark) fine = false; else want = ",";
    } else if (want === "name" || want === "names") {
      if (m[1]) want = ":"; else if (mark === "}" && want === "names") { inside.pop(); want = ","; } else fine = false;
    } else if (want === ":") { if (mark === ":") want = "value"; else fine = false; }
    else if (mark === ",") want = up === "{" ? "name" : "value";
    else if (mark === (up === "{" ? "}" : "]")) inside.pop();
    else fine = false;
    if (!fine) { const to = text.slice(0, start); return `Something is wrong at line ${to.split("\n").length}, character ${start - to.lastIndexOf("\n")}`; }
    at = PIECE.lastIndex;
  }
}
// One that is easier to edit beside the rows than in its cell.
// An empty array of PostgreSQL is {} too, and is not JSON.
export const mayBeJson = (kind: ColumnKind): boolean => kind === "json" || kind === "text";
export const wantsRoom = (text: string | null, kind: ColumnKind): boolean => text !== null && (text.includes("\n") || text.length > 200 || (mayBeJson(kind) && isJson(text)));

// ---- a whole row, to be copied. Binary is left out of it by whoever asks.
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
export const rowAsJson = (columns: DbColumn[], row: Record<string, string | null>): string =>
  `{\n${columns.filter(c => Object.hasOwn(row, c.name)).map(c => {
    const v = row[c.name];
    const bare = v === null || (c.kind === "number" && NUMBER.test(v)) || (/^bool/i.test(c.type) && /^(true|false)$/.test(v)) || (c.kind === "json" && jsonWrong(v) === null && v.trim() !== "");
    return `  ${JSON.stringify(c.name)}: ${bare ? v : JSON.stringify(v)}`;
  }).join(",\n")}\n}`;
export const rowAsInsert = (engine: SqlEngine, at: { schema: string; table: string }, columns: DbColumn[], row: Record<string, string | null>): string =>
  insertSql(engine === "postgres" ? postgres : mariadb, at, columns, row).shown;

// A guess, so with few digits: ~60, ~4.2k, ~1.0M.
export function about(n: number): string {
  if (n < 1000) return `~${n}`;
  const [by, unit] = n < 999_500 ? [1e3, "k"] : n < 999_500_000 ? [1e6, "M"] : [1e9, "B"];
  return `~${(n / Number(by)).toFixed(n / Number(by) < 9.95 ? 1 : 0)}${unit}`;
}
