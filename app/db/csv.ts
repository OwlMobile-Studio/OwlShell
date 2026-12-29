// Reading a CSV file, a part at a time: the bytes to letters, and those to rows.
// How the file is written is guessed from its beginning, and can be corrected.
import { isUtf8 } from "node:buffer";
import { StringDecoder } from "node:string_decoder";

// `line` is where it begins. `blank` for a line with nothing at all on it.
export interface CsvRow { line: number; cells: (string | null)[]; blank: boolean }
export type Encoding = "utf8" | "utf16" | "windows";
const MOST = 64 * 1024 * 1024;       // of one value. A quote that is never closed would take the whole file

// ---- letters -------------------------------------------------------------------
const WINDOWS = "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";
export class Letters {
  encoding: Encoding;
  #from: StringDecoder;
  #first = true;
  constructor(encoding: Encoding) { this.encoding = encoding; this.#from = new StringDecoder(encoding === "windows" ? "latin1" : encoding === "utf16" ? "utf16le" : "utf8"); }
  read(b: Buffer): string { return this.#clean(this.#from.write(b), b); }
  end(): string { return this.#clean(this.#from.end(), null); }
  #clean(text: string, b: Buffer | null): string {
    let s = text;
    if (this.encoding === "windows") return s.replace(/[\x80-\x9f]/g, c => WINDOWS[c.charCodeAt(0) - 128]);
    if (this.#first && s) { this.#first = false; s = s.replace(/^\ufeff/, ""); }
    // One that is really in the file is three bytes of its own.
    if (this.encoding === "utf8" && s.includes("\ufffd") && !b?.includes("\ufffd")) throw new Error("The file has letters that are not UTF-8. Choose Windows-1252 for its encoding.");
    return s;
  }
}
// `whole`: it is all of the file, and not cut in the middle of a letter.
export function encodingOf(b: Buffer, whole: boolean): Encoding {
  if (b[0] === 0xff && b[1] === 0xfe) return "utf16";
  if (isUtf8(b)) return "utf8";
  if (!whole) for (let cut = 1; cut < 4; cut++) if (isUtf8(b.subarray(0, b.length - cut))) return "utf8";
  return "windows";
}

// ---- rows ----------------------------------------------------------------------
export class Csv {
  separator: string;
  nil: string;
  #cells: (string | null)[] = [];
  #cell = "";
  #quoted = false;
  #at: "start" | "plain" | "quotes" | "after" = "start";
  #return = false;                   // a new line right after one is part of it
  #line = 1;
  #begins = 1;
  #opened = 1;
  constructor(separator: string, nil: string) { this.separator = separator; this.nil = nil; }

  read(text: string): CsvRow[] {
    const out: CsvRow[] = [], sep = this.separator.charCodeAt(0), n = text.length;
    for (let i = 0; i < n;) {
      if (this.#return) { this.#return = false; if (text[i] === "\n") { i++; continue; } }
      if (this.#at === "quotes") {
        const end = text.indexOf('"', i), part = text.slice(i, end < 0 ? n : end);
        for (let k = part.indexOf("\n"); k >= 0; k = part.indexOf("\n", k + 1)) this.#line++;
        this.#cell += part;
        if (this.#cell.length > MOST) this.#open();
        if (end < 0) break;
        this.#at = "after";
        i = end + 1;
        continue;
      }
      const c = text.charCodeAt(i);
      if (this.#at === "after") {
        if (c === 34) { this.#cell += '"'; this.#at = "quotes"; i++; continue; }
        this.#at = "plain";
      } else if (this.#at === "start") {
        if (c === 34) { this.#quoted = true; this.#opened = this.#line; this.#at = "quotes"; i++; continue; }
        this.#at = "plain";
      }
      let k = i, x = 0;
      for (; k < n; k++) { x = text.charCodeAt(k); if (x === sep || x === 10 || x === 13) break; }
      this.#cell += text.slice(i, k);
      if (k === n) break;
      i = k + 1;
      if (x === sep) this.#next();
      else { this.#line++; this.#return = x === 13; out.push(this.#row()); }
    }
    return out;
  }
  // What is left without a new line at its end.
  end(): CsvRow[] {
    if (this.#at === "quotes") this.#open();
    return this.#at === "start" && !this.#cells.length ? [] : [this.#row()];
  }
  #open(): never { throw new Error(`The quote that opens on line ${this.#opened} is never closed. Perhaps the file is written in another way.`); }
  #next(): void {
    this.#cells.push(!this.#quoted && this.#cell === this.nil ? null : this.#cell);
    this.#cell = "";
    this.#quoted = false;
    this.#at = "start";
  }
  #row(): CsvRow {
    const blank = !this.#cells.length && !this.#quoted && !this.#cell, line = this.#begins;
    this.#next();
    const cells = this.#cells;
    this.#cells = [];
    this.#begins = this.#line;
    return { line, cells, blank };
  }
}

// As it is read again with the same choices.
export const lineOf = (cells: (string | null)[], separator: string, nil: string): string => cells.map(v => (v === null ? nil : v === nil || /["\r\n]/.test(v) || v.includes(separator) ? `"${v.replace(/"/g, '""')}"` : v)).join(separator);

// ---- guesses, from the beginning of a file -------------------------------------
export const SEPARATORS = [",", ";", "\t", "|"];
export function firstRows(text: string, whole: boolean, separator: string, nil: string): CsvRow[] {
  const csv = new Csv(separator, nil), rows = csv.read(text);
  if (whole) rows.push(...csv.end());
  return rows;
}
// The one that gives rows of the same length, and the most columns.
export function separatorOf(text: string, whole: boolean): string {
  let best = ",", most = 0;
  for (const s of SEPARATORS) {
    let rows: CsvRow[];
    try { rows = firstRows(text, whole, s, "").filter(r => !r.blank).slice(0, 100); } catch { continue; }
    const wide = rows[0]?.cells.length || 0, score = wide < 2 ? 0 : rows.filter(r => r.cells.length === wide).length / rows.length * 1000 + Math.min(wide, 500);
    if (score > most) { most = score; best = s; }
  }
  return best;
}
export function nilOf(rows: CsvRow[]): string {
  // Read with "" for NULL, so these are texts here. Where nothing at all is
  // NULL already, the word is only a word.
  const has = (v: string | null) => rows.some(r => !r.blank && r.cells.includes(v));
  return has("\\N") ? "\\N" : has("NULL") && !has(null) ? "NULL" : "";
}
