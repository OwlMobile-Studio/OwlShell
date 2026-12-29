// Reading rows from a JSON file, a part at a time: one list of objects, or
// objects one after another, as in a file with one on each line. A value stays
// as it is written until it is known where it goes, so no digit is lost.
import type { Class } from "./carry.ts";

export type Fields = Map<string, string>;       // each value as JSON
const MOST = 64 * 1024 * 1024;       // of one row
const STRING = /"(?:[^"\\]|\\[\s\S])*"/y, SPACE = /\s*/y;
const count = (n: number): string => n.toLocaleString("en");
// Where the list or object that opens at `i` ends. The text is known to be right.
function shut(s: string, i: number): number {
  let deep = 0;
  for (let k = i; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c === 34) { STRING.lastIndex = k; STRING.test(s); k = STRING.lastIndex - 1; }
    else if (c === 123 || c === 91) deep++;
    else if ((c === 125 || c === 93) && !--deep) return k + 1;
  }
  return s.length;
}
const past = (s: string, i: number): number => { SPACE.lastIndex = i; SPACE.test(s); return SPACE.lastIndex; };
const string = (s: string): string => (s.includes("\\") ? JSON.parse(s) as string : s.slice(1, -1));
function valueEnd(s: string, i: number): number {
  if (s[i] === "{" || s[i] === "[") return shut(s, i);
  if (s[i] === '"') { STRING.lastIndex = i; STRING.test(s); return STRING.lastIndex; }
  let k = i;
  while (k < s.length && !/[,\]}\s]/.test(s[k])) k++;
  return k;
}
function fieldsOf(s: string): Fields {
  const out: Fields = new Map();
  for (let i = past(s, 1); s[i] === '"';) {
    const key = valueEnd(s, i), from = past(s, past(s, key) + 1), to = valueEnd(s, from);
    out.set(string(s.slice(i, key)), s.slice(from, to));
    i = past(s, past(s, to) + 1);
  }
  return out;
}

export class Json {
  rows = 0;
  what: string;                      // it is called in what is wrong
  constructor(what = "Row") { this.what = what; }
  #buf = "";
  #at = 0;                           // up to here it was looked at
  #from = -1;                        // where the row begins, once it has
  #deep = 0;
  #quoted = false;
  #list: boolean | null = null;      // not known before the first letter
  #next: "row" | "first" | "comma" | "over" = "first";
  read(text: string): Fields[] { return this.texts(text).map(fieldsOf); }
  // Each row as it is written.
  texts(text: string): string[] {
    const out: string[] = [];
    this.#buf += text;
    const b = this.#buf, n = b.length;
    let i = this.#at;
    for (; i < n;) {
      if (this.#from >= 0) {
        const c = b.charCodeAt(i);
        if (this.#quoted) {
          if (c === 92) { if (i + 1 >= n) break; i += 2; } else { if (c === 34) this.#quoted = false; i++; }
          continue;
        }
        i++;
        if (c === 34) this.#quoted = true;
        else if (c === 123 || c === 91) this.#deep++;
        else if ((c === 125 || c === 93) && !--this.#deep) {
          const row = b.slice(this.#from, i);
          this.rows++;
          try { JSON.parse(row); } catch (err) { throw new Error(`${this.what} ${count(this.rows)} of the file is not right as JSON. ${err instanceof Error ? err.message : ""}`.trim()); }
          out.push(row);
          this.#from = -1;
          this.#next = this.#list ? "comma" : "row";
        }
        continue;
      }
      const c = b[i];
      if (/\s/.test(c)) { i++; continue; }
      if (this.#list === null) { this.#list = c === "["; if (this.#list) { i++; continue; } }
      if (this.#next === "over") throw new Error("The file goes on after the end of its list.");
      if (this.#list && c === "]" && this.#next !== "row") { this.#next = "over"; i++; continue; }
      if (this.#next === "comma") { if (c !== ",") throw new Error(`There is no comma after ${this.what.toLowerCase()} ${count(this.rows)} of the file.`); this.#next = "row"; i++; continue; }
      if (c !== "{") throw new Error(`${this.what} ${count(this.rows + 1)} of the file is not an object, such as {"id": 1}.`);
      this.#from = i;
    }
    const cut = this.#from >= 0 ? this.#from : i;
    this.#buf = b.slice(cut);
    this.#at = i - cut;
    if (this.#from >= 0) this.#from = 0;
    if (this.#buf.length > MOST) throw new Error(`${this.what} ${count(this.rows + 1)} of the file is longer than 64 MB. The ${this.what.toLowerCase()}s have to be in one list, or one after another.`);
    return out;
  }
  end(): void { if (this.#from >= 0 || (this.#list && this.#next !== "over")) throw new Error(`The file ends in the middle, after ${count(this.rows)} ${this.what.toLowerCase()}${this.rows === 1 ? "" : "s"}. It may be cut short.`); }
}

// ---- one value -----------------------------------------------------------------
// As a person reads it.
export const shown = (v: string): string | null => (v === "null" ? null : v[0] === '"' ? string(v) : v);
// ["a", null] as {"a",NULL}
function array(v: string): string {
  let out = "";
  for (let i = 0; i < v.length;) {
    const c = v[i];
    if (c === "[" || c === "]") { out += c === "[" ? "{" : "}"; i++; continue; }
    if (c === "," || /\s/.test(c)) { if (c === ",") out += c; i++; continue; }
    const to = valueEnd(v, i), one = v.slice(i, to);
    out += one === "null" ? "NULL" : c === '"' || c === "{" ? `"${(c === "{" ? one : string(one)).replace(/["\\]/g, "\\$&")}"` : one;
    i = to;
  }
  return out;
}
const isPart = (s: string): boolean => { if (!/^\s*[[{]/.test(s)) return false; try { JSON.parse(s); return true; } catch { return false; } };
export function told(v: string | null, c: Class): string | null {
  if (v === null || v === "null") return null;
  if (c === "json") {
    // Where JSON is kept as text, a list or an object comes inside of one.
    if (v[0] === '"') { const s = string(v); return isPart(s) ? s : v; }
    return v;
  }
  return c === "array" && v[0] === "[" ? array(v) : shown(v);
}
