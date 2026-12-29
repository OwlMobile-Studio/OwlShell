// A .sql file cut into what is to be run, a part at a time and however big it
// is. As psql and the mysql program read one, with what their dumps need: rows
// after a COPY, and DELIMITER. What only those programs can do is refused.
import type { SqlProduct } from "../types/ipc.ts";

// `bare` is how it begins, without comments and with what is in quotes left out.
export interface Statement { sql: string; line: number; bare: string; copy?: string }     // `copy`: not to be run, its rows come next and go into this
export interface Rows { into: string; line: number; rows: (string | null)[][] }            // `line` of the first, and each has one
export type Piece = Statement | Rows;
const LOOK = 100, BARE = 400, MOST = 64 * 1024 * 1024, PART = { rows: 1000, chars: 2 * 1024 * 1024 };
type Inside = { is: "line" } | { is: "block"; deep: number } | { is: "quote"; mark: string; slash: boolean } | { is: "tag"; mark: string };

export class Pieces {
  my: boolean;
  #exec: RegExp;                     // a comment that the server runs
  #buf = "";
  #line = 1;                         // where #buf begins
  #at = 0;
  #first = -1;                       // where the statement begins, once it has
  #bare = "";
  #in: Inside | null = null;
  #opened = 0;
  #end = ";";
  #plain!: RegExp;
  #parens = 0;
  #begins = 0;
  #slash = false;                    // PostgreSQL, with standard_conforming_strings off
  #copy: { into: string; begun: boolean; rows: (string | null)[][]; line: number; chars: number } | null = null;
  constructor(product: SqlProduct) {
    this.my = product !== "PostgreSQL";
    this.#exec = product === "MariaDB" ? /\/\*M?!(\d*)/y : /\/\*!(\d*)/y;
    this.#until(";");
  }
  #until(end: string): void {
    this.#end = end;
    this.#plain = new RegExp(`[^;'"\`$\\\\()\\-/#${end[0].replace(/[\\\]^-]/g, "\\$&")}]+`, "y");
  }
  #lines(from: number, to: number): number { let n = 0; for (let i = this.#buf.indexOf("\n", from); i >= 0 && i < to; i = this.#buf.indexOf("\n", i + 1)) n++; return n; }
  #lineAt(i: number): number { return this.#line + this.#lines(0, i); }
  // All before it is done with.
  #drop(to: number): void { this.#line += this.#lines(0, to); this.#buf = this.#buf.slice(to); this.#at -= to; if (this.#first >= 0) this.#first -= to; this.#opened -= to; }

  read(text: string): Piece[] { return this.#read(text, false); }
  end(): Piece[] {
    const out = this.#read("", true);
    if (this.#in && this.#in.is !== "line") throw new Error(`The ${this.#in.is === "block" ? "comment" : "quote"} that opens on line ${this.#lineAt(this.#opened).toLocaleString("en")} is never closed, so the file may be cut short.`);
    this.#emit(out, this.#buf.length, 0);
    return out;
  }

  #read(text: string, last: boolean): Piece[] {
    const out: Piece[] = [];
    this.#buf += text;
    // Nothing is cut off inside this loop, but by what is done with.
    for (;;) {
      if (this.#copy) { if (this.#rows(out, last)) continue; break; }
      if (this.#in) { if (this.#inside(last)) continue; break; }
      const buf = this.#buf, i = this.#at, n = buf.length;
      if (i >= (last ? n : n - LOOK)) break;
      const c = buf[i];
      if (this.#first < 0) {
        if (/\s/.test(c)) { this.#at++; continue; }
        const d = this.my && /^delimiter[ \t]+(\S+)[^\n]*/i.exec(buf.slice(i, i + LOOK));
        if (d) { this.#until(d[1]); this.#at = i + d[0].length; continue; }
      }
      if (buf.startsWith(this.#end, i) && !(this.#parens || this.#begins)) { this.#emit(out, i, this.#end.length); continue; }
      if (c === "-" && buf[i + 1] === "-" && (!this.my || i + 2 >= n || /\s/.test(buf[i + 2])) || (this.my && c === "#")) { this.#open({ is: "line" }, 1); continue; }
      if (c === "/" && buf[i + 1] === "*") {
        this.#exec.lastIndex = i;
        const run = this.my ? this.#exec.exec(buf) : null;
        if (run && run[1] !== "999999") { if (this.#first < 0) this.#first = i; this.#word(" "); this.#at = i + run[0].length; }
        else { this.#word(" "); this.#open({ is: "block", deep: 1 }, 2); }
        continue;
      }
      if (c === "\\" && !this.my) { if (this.#command(last)) continue; break; }
      if (this.#first < 0) this.#first = i;
      if (c === "'" || c === '"' || (this.my && c === "`")) {
        const slash = this.my ? c !== "`" : c === "'" && (this.#slash || /(^|[^\w$])e$/i.test(buf.slice(Math.max(0, i - 2), i)));
        this.#word(c === "'" ? "''" : '""');
        this.#open({ is: "quote", mark: c, slash }, 1);
        continue;
      }
      if (c === "$" && !this.my && !/[\w$\u0080-\uffff]/.test(buf[i - 1] || "")) {
        const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(buf.slice(i, i + LOOK))?.[0];
        if (tag) { this.#word("''"); this.#open({ is: "tag", mark: tag }, tag.length); continue; }
      }
      this.#plain.lastIndex = i;
      let to = this.#plain.test(buf) ? this.#plain.lastIndex : i + 1;
      // A word is not cut in two.
      if (to === n && !last) { let k = to; while (k > i && /\w/.test(buf[k - 1])) k--; if (k > i) to = k; }
      const run = to - i > 1 || /\w/.test(c) ? buf.slice(i, to) : c;
      if (!this.my) {
        if (c === "(") this.#parens++; else if (c === ")") this.#parens = Math.max(0, this.#parens - 1);
        // One written in SQL has ends of its own between BEGIN ATOMIC and END.
        else if (/^\s*create\s+(or\s+replace\s+)?(function|procedure)\b/i.test(this.#bare)) for (const [w] of run.matchAll(/\b(begin|case|end)\b/gi)) {
          if (/begin/i.test(w) || (this.#begins && /case/i.test(w))) this.#begins++; else if (this.#begins && /end/i.test(w)) this.#begins--;
        }
      }
      this.#word(run);
      this.#at = to;
    }
    // Of a comment before a statement nothing is kept.
    if (this.#first < 0 && !this.#copy && this.#at > 0 && !this.#in) this.#drop(this.#at);
    if (this.#buf.length > MOST) throw new Error(`What begins on line ${this.#lineAt(Math.max(0, this.#first)).toLocaleString("en")} is longer than 64 MB, which is too much for one statement. Perhaps this is not an SQL file.`);
    return out;
  }
  #word(s: string): void { if (this.#bare.length < BARE) this.#bare += s.slice(0, BARE); }
  #open(what: Inside, by: number): void { this.#in = what; this.#opened = this.#at; this.#at += by; }

  // To the end of a comment or of what is in quotes. False when that is not here yet.
  #inside(last: boolean): boolean {
    const what = this.#in!, buf = this.#buf, n = buf.length;
    const wait = (at: number) => { this.#at = last ? n : Math.max(this.#at, at); return false; };
    if (what.is === "line" || what.is === "tag") {
      const mark = what.is === "tag" ? what.mark : "\n", i = buf.indexOf(mark, this.#at);
      if (i < 0) return wait(n - mark.length + 1);
      this.#at = i + mark.length;
    } else if (what.is === "block") {
      while (what.deep) {
        const shut = buf.indexOf("*/", this.#at), more = this.my ? -1 : buf.indexOf("/*", this.#at);
        if (more >= 0 && (shut < 0 || more < shut)) { what.deep++; this.#at = more + 2; continue; }
        if (shut < 0) return wait(n - 1);
        what.deep--;
        this.#at = shut + 2;
      }
    } else for (;;) {
      let i = buf.indexOf(what.mark, this.#at);
      if (what.slash) { const s = buf.slice(this.#at, i < 0 ? n : i).indexOf("\\"); if (s >= 0) { const k = this.#at + s; if (k + 1 >= n) return wait(k); this.#at = k + 2; continue; } }
      if (i < 0) return wait(n);
      if (i + 1 >= n && !last) return wait(i);
      if (buf[++i] === what.mark) { this.#at = i + 1; continue; }
      this.#at = i;
      break;
    }
    this.#in = null;
    return true;
  }

  // A line for psql itself, which can start programs and read other files.
  #command(last: boolean): boolean {
    const end = this.#buf.indexOf("\n", this.#at);
    if (end < 0 && !last) return false;
    const line = this.#buf.slice(this.#at, end < 0 ? undefined : end).trim();
    if (this.#first >= 0 || !/^\\(restrict|unrestrict|echo|timing|pset|encoding\s+'?utf-?8|set\s+on_error_stop)\b/i.test(line))
      throw new Error(`Line ${this.#lineAt(this.#at).toLocaleString("en")} has a command for the program psql, which OwlShell does not run: ${line.slice(0, 60)}`);
    this.#at = end < 0 ? this.#buf.length : end + 1;
    return true;
  }

  #emit(out: Piece[], to: number, by: number): void {
    const from = this.#first;
    if (from >= 0) {
      const line = this.#lineAt(from), sql = this.#buf.slice(from, to).trimEnd(), bare = this.#bare.replace(/\s+/g, " ").trim(), one: Statement = { sql, line, bare };
      if (!this.my && /^copy\b/i.test(bare) && /\b(stdin|stdout)\b/i.test(bare)) {
        const into = /^copy\s+([\s\S]+?)\s+from\s+stdin$/i.exec(sql)?.[1];
        if (!into) throw new Error(`Line ${line.toLocaleString("en")} has a COPY that OwlShell cannot read. It knows only the one that pg_dump writes.`);
        one.copy = into;
        this.#copy = { into, begun: false, rows: [], line: 0, chars: 0 };
      }
      if (/^set (local |session )?standard_conforming_strings\b/i.test(bare)) this.#slash = /\b(off|false|0)\b/i.test(sql);
      out.push(one);
    }
    this.#first = -1;
    this.#bare = "";
    this.#parens = this.#begins = 0;
    this.#at = to + by;
    this.#drop(this.#at);
  }

  // Up to a line with \. alone. A tab or a new line in a value is written as \t or \n.
  #rows(out: Piece[], last: boolean): boolean {
    const c = this.#copy!, buf = this.#buf;
    let i = this.#at, n = 0;
    const give = () => { if (c.rows.length) out.push({ into: c.into, line: c.line, rows: c.rows }); c.rows = []; c.chars = 0; };
    const done = () => { this.#at = i; this.#drop(i); };
    for (;;) {
      const end = buf.indexOf("\n", i);
      if (end < 0 && (!last || i >= buf.length)) { if (last) { give(); this.#copy = null; } done(); return last; }
      const line = buf.slice(i, end < 0 ? buf.length : end).replace(/\r$/, ""), nth = this.#line + n++;
      i = end < 0 ? buf.length : end + 1;
      if (!c.begun) { c.begun = true; continue; }          // what is left of the line of the COPY
      if (line === "\\.") { give(); this.#copy = null; done(); return true; }
      if (!c.rows.length) c.line = nth;
      c.rows.push(line.split("\t").map(cell));
      c.chars += line.length;
      if (c.rows.length >= PART.rows || c.chars >= PART.chars) give();
    }
  }
}
const LETTER: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
const cell = (v: string): string | null => (v === "\\N" ? null : !v.includes("\\") ? v
  : v.replace(/\\([0-7]{1,3}|x[0-9a-f]{1,2}|[\s\S])/gi, (_m, c: string) => (/^[0-7]/.test(c) ? String.fromCharCode(parseInt(c, 8)) : /^x./i.test(c) ? String.fromCharCode(parseInt(c.slice(1), 16)) : LETTER[c] ?? c)));
