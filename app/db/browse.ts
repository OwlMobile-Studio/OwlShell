// Looking through a database, in the process of its connection. It remembers
// the page each tab shows, so that a value is asked for by its place in it.
import fs from "node:fs";
import { PEEK, bytesAs } from "./bytes.ts";
import { codeOf } from "../errors.ts";
import { fromServer } from "./save.ts";
import type { DbColumn, DbValue, Looked, TablePage, TableQuery } from "../types/db.ts";
import type { Link } from "./link.ts";
import { LOOKS, SHOWN, WHOLE, countSql, labelOf, lookSql, pageSql, shownSql, toCell, valueSql } from "./sql.ts";

// It took longer than it may. By number, as the driver has no name for the one of MySQL.
const isLate = (err: unknown): boolean => codeOf(err) === "57014" || [1969, 3024].includes(Number((err as { errno?: unknown } | null)?.errno));
interface Seen { q: TableQuery; columns: DbColumn[]; rows: (string | null)[][] }
// `nth` tells two columns of one name apart, which a query can give.
export type At = { tab: string; row: number; column: string; nth?: number };

export class Browse {
  link: Link;
  seen = new Map<string, Seen>();
  constructor(link: Link) { this.link = link; }

  // What a page or a count waits for: there is one connection for all of them.
  // `now` is the tab whose question the server is at, which is what Cancel ends.
  now: string | null = null;
  #line: Promise<unknown> = Promise.resolve();
  #asked = new Map<string, number>();
  #turn<T>(tab: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#asked.get(tab) || 0) + 1;
    this.#asked.set(tab, mine);
    const run = this.#line.then(async () => {
      // Asked for something else while it waited: nobody is there for this one.
      if (this.#asked.get(tab) !== mine) throw new Error("Not wanted any more.");
      this.now = tab;
      try { return await work(); } finally { this.now = null; }
    });
    this.#line = run.catch(() => {});
    return run;
  }

  async #columns(q: TableQuery): Promise<DbColumn[]> {
    const columns = await this.link.columns(q.schema, q.table);
    if (!columns.length) throw new Error(`There is no table called "${q.table}" that you may read.`);
    return columns;
  }

  page(tab: string, q: TableQuery): Promise<TablePage> { return this.#turn(tab, () => this.#page(tab, q)); }
  async #page(tab: string, q: TableQuery): Promise<TablePage> {
    const began = performance.now();
    const columns = await this.#columns(q);
    const { sql, params } = pageSql(this.link.dialect, q, columns);
    const got = await this.link.rows(sql, params);
    const rows = got.slice(0, q.size), keyed = columns.some(c => c.key), n = columns.length;
    const keys = keyed ? rows.map(r => r.slice(n)) : null;
    // The keys, or without any the whole of the rows.
    this.seen.set(tab, { q, columns, rows: keys || rows });
    return { sql: shownSql(this.link.dialect, q, columns), columns, rows: rows.map(r => columns.map((c, i) => toCell(r[i], c))), more: got.length > q.size,
             ...(keys ? { keys: keys.map(k => k.map(x => x ?? "")) } : {}), ms: Math.round(performance.now() - began) };
  }

  // Rows that a value could point to. Only the last one asked for is worth its wait.
  look(tab: string, at: { schema: string; table: string; column: string }, text: string | null, typed: boolean): Promise<Looked> { return this.#turn(`look ${tab}`, () => this.#look(at, text, typed)); }
  async #look(at: { schema: string; table: string; column: string }, text: string | null, typed: boolean): Promise<Looked> {
    const { link } = this, columns = await link.columns(at.schema, at.table), by = labelOf(columns, at.column)?.name ?? null;
    if (!columns.length) throw new Error(`There is no table called "${at.table}" that you may read.`);
    const ask = async (how: Parameters<typeof lookSql>[4]) => { const { sql, params } = lookSql(link.dialect, at, columns, at.column, how); return link.quick(sql, params); };
    // What is typed so far need not be a value of that type at all.
    const is = text ? await ask({ is: text }).catch((err: unknown) => { if (isLate(err) || fromServer(err)) return []; throw err; }) : [];
    try {
      const got = await ask(typed && text ? { has: text } : null), rest = got.slice(0, LOOKS).filter(r => r[0] !== is[0]?.[0]);
      return { rows: [...is.slice(0, 1), ...rest].map(([value, label]) => ({ value: value!, label })), by, more: got.length > LOOKS };
    } catch (err) {
      if (!isLate(err)) throw err;
      return { rows: is.slice(0, 1).map(([value, label]) => ({ value: value!, label })), by, more: true, slow: true };
    }
  }

  count(tab: string, q: TableQuery): Promise<number> { return this.#turn(tab, () => this.#count(q)); }
  async #count(q: TableQuery): Promise<number> {
    const { sql, params } = countSql(this.link.dialect, q, await this.#columns(q));
    return Number((await this.link.rows(sql, params))[0][0]);
  }

  #at({ tab, row, column }: At) {
    const s = this.seen.get(tab), r = s?.rows[row], col = s?.columns.find(c => c.name === column);
    if (!s || !r || !col) throw new Error("Those rows are not on screen any more. Load them again.");
    return { s, col, r, whole: s.columns.some(c => c.key) ? null : r[s.columns.indexOf(col)] };
  }
  async #one(s: Seen, r: (string | null)[], column: string, what: Parameters<typeof valueSql>[5]): Promise<(string | null)[]> {
    const { sql, params } = valueSql(this.link.dialect, s.q, s.columns, column, r.map(k => k ?? ""), what);
    const got = await this.link.rows(sql, params);
    if (!got.length) throw new Error("That row is not there any more. Load the rows again.");
    return got[0];
  }

  async value(at: At): Promise<DbValue> {
    const { s, col, r, whole } = this.#at(at), d = this.link.dialect;
    const keyed = s.columns.some(c => c.key);
    if (col.kind === "binary") {
      const v = keyed ? (await this.#one(s, r, col.name, c => d.bytes(c)))[0] : whole;
      if (v === null) return { none: true };
      const cell = toCell(v, col);
      return cell !== null && typeof cell === "object" && "bytes" in cell ? cell : { none: true };
    }
    if (!keyed) return whole === null ? { none: true } : { text: [...whole].slice(0, WHOLE).join(""), size: [...whole].length, cut: [...whole].length > WHOLE };
    const [text, size] = await this.#one(s, r, col.name, c => { const t = d.text(c, col); return `${d.cut(t, SHOWN)}, ${d.length(t)}`; });
    return text === null ? { none: true } : { text, size: Number(size), cut: Number(size) > SHOWN };
  }

  // For a picture, or to be read as numbers.
  async bytes(at: At, whole: boolean): Promise<{ data: string }> {
    const { s, col, r } = this.#at(at);
    if (col.kind !== "binary") throw new Error("That is not a binary value.");
    if (!s.columns.some(c => c.key)) throw new Error("This table has no primary key, so the whole value cannot be asked for.");
    const { sql, params } = valueSql(this.link.dialect, s.q, s.columns, col.name, r.map(k => k ?? ""), c => (whole ? c : `SUBSTRING(${c}, 1, ${PEEK})`));
    const v = await this.link.whole(sql, params);
    if (!Buffer.isBuffer(v)) throw new Error("That value is not there any more. Load the rows again.");
    return bytesAs(v, whole);
  }
  // All of it, straight to a file that you chose.
  async save(at: At, file: string): Promise<{ bytes: number }> {
    const { s, col, r, whole } = this.#at(at), d = this.link.dialect;
    if (!s.columns.some(c => c.key)) {
      if (col.kind === "binary" || whole === null || [...whole].length > WHOLE)
        throw new Error("This table has no primary key, so the whole value cannot be asked for.");
      fs.writeFileSync(file, whole);
      return { bytes: Buffer.byteLength(whole) };
    }
    const { sql, params } = valueSql(d, s.q, s.columns, col.name, r.map(k => k ?? ""), c => (col.kind === "binary" ? c : d.text(c, col)));
    const v = await this.link.whole(sql, params);
    if (v === null) throw new Error("It is NULL, so there is nothing to save.");
    fs.writeFileSync(file, v);
    return { bytes: Buffer.byteLength(v) };
  }
}
