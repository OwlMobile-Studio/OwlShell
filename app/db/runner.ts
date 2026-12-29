// SQL of your own, in the process of the connection. Each tab that runs any has
// a connection to itself: a slow query keeps nobody waiting, and a transaction
// or a temporary table is that tab's alone. The rows stay in here, up to a
// limit, and the window is shown a page of them at a time.
import fs from "node:fs";
import { bytesAs } from "./bytes.ts";
import type { DbCell, DbColumn, DbValue, Peek, Ran, ResultQuery, RunAnswer, TablePage } from "../types/db.ts";
import type { SqlEngine } from "../types/settings.ts";
import type { At } from "./browse.ts";
import { PART, hexed, type Link, type Raw } from "./link.ts";
import { inWords, isStopped } from "./plain.ts";
import { SHOWN, toCell } from "./sql.ts";
import { notReading, split, wordOf } from "./statements.ts";

const PEEK = { rowBytes: 2.5 * 1024, cell: 300, ms: 15_000 };       // rowBytes: of all rows together, so one can have more
export const KEEP = { rows: 10_000, bytes: 64 * 1024 * 1024 };

// `sql`: when it can be run once more for all of its rows, as one statement that only reads.
interface Kept { id: number; sql: string | null; capped: boolean; columns: DbColumn[]; rows: Raw[][]; sorted: { by: string; rows: Raw[][] } | null }
export interface KeptAbout { id: number; columns: DbColumn[]; total: number; capped: boolean; again: boolean }
const cellOf = (v: Raw, col: DbColumn): DbCell => (Buffer.isBuffer(v) ? { bytes: v.length, head: v.subarray(0, 16).toString("hex") } : toCell(v, { ...col, kind: "text" }));

export class Runner {
  engine: SqlEngine;
  open: (onLost: () => void) => Promise<Link>;
  links = new Map<string, Promise<Link>>();
  running = new Map<string, Link>();
  kept = new Map<string, Kept>();
  stops = new Map<Link, Promise<void>>();      // on their way
  made = 0;
  constructor(engine: SqlEngine, open: (onLost: () => void) => Promise<Link>) { this.engine = engine; this.open = open; }

  #link(tab: string): Promise<Link> {
    const have = this.links.get(tab);
    if (have) return have;
    const drop = () => { if (this.links.get(tab) === mine) this.links.delete(tab); };
    const mine: Promise<Link> = this.open(() => drop());
    this.links.set(tab, mine);
    mine.catch(drop);
    return mine;
  }

  async run(tab: string, sql: string, size: number): Promise<RunAnswer> {
    if (this.running.has(tab)) throw new Error("Something is still running in this tab.");
    const all = split(sql, this.engine), done: Ran[] = [];
    this.kept.delete(tab);
    let capped = false;
    const link = await this.#link(tab);
    this.running.set(tab, link);
    let failed: RunAnswer["failed"];
    try {
      for (const text of all) {
        const began = performance.now();
        try {
          const got = await link.run(text, { ...KEEP, enough: () => { this.cancel(link); } });
          await this.settled(link);
          done.push({ command: wordOf(text, this.engine), rows: got.columns ? got.rows.length : got.changed, ms: Math.round(performance.now() - began) });
          if (got.columns) { this.kept.set(tab, { id: ++this.made, sql: all.length === 1 && !notReading(text, this.engine) ? text : null, capped: got.capped, columns: got.columns, rows: got.rows, sorted: null }); capped = got.capped; }
        } catch (err) {
          failed = { ...inWords(err), nth: done.length + 1, of: all.length, ...(isStopped(err) ? { stopped: true } : {}) };
          break;
        }
      }
      await this.settled(link);
    } finally { this.running.delete(tab); }
    const k = this.kept.get(tab);
    return { done, page: k && !failed ? this.result(tab, { page: 0, size, sort: null }) : null, total: k?.rows.length || 0, capped, ...(failed ? { failed } : {}) };
  }

  // For an agent: one statement that reads, in a transaction that cannot write
  // and is always taken back, with a limit on the time, on a connection apart
  // from the person's own.
  async peek(tab: string, sql: string, rows: number): Promise<Peek> {
    const no = notReading(sql, this.engine);
    if (no) throw new Error(no);
    const id = `agent ${tab}`;
    if (this.running.has(id)) throw new Error("Your last query is still running.");
    const link = await this.#link(id), began = performance.now();
    this.running.set(id, link);
    let late = false;
    const timer = setTimeout(() => { late = true; this.cancel(link); }, PEEK.ms);
    try {
      await link.readOnly(true);
      const got = await link.run(split(sql, this.engine)[0], { rows, bytes: rows * PEEK.rowBytes, enough: () => { this.cancel(link); } });
      const short = (v: Raw) => (v === null ? null : Buffer.isBuffer(v) ? `(${v.length} bytes)` : v.length > PEEK.cell ? `${v.slice(0, PEEK.cell)}\u2026` : v);
      return { columns: (got.columns || []).map(c => c.name), rows: got.rows.map(r => r.map(short)), more: got.capped, ms: Math.round(performance.now() - began) };
    } catch (err) { throw late ? new Error(`It took longer than ${PEEK.ms / 1000} seconds and was stopped.`) : err; }
    finally {
      clearTimeout(timer);
      await this.settled(link);
      await link.readOnly(false).catch(() => {});
      this.running.delete(id);
    }
  }

  result(tab: string, q: ResultQuery): TablePage {
    const k = this.kept.get(tab);
    if (!k) throw new Error("Those rows are not here any more. Run it again.");
    const rows = this.#sort(k, q.sort), from = q.page * q.size;
    return { columns: k.columns, rows: rows.slice(from, from + q.size).map(r => r.map((v, i) => cellOf(v, k.columns[i]))), more: rows.length > from + q.size, ms: 0 };
  }
  // ---- for a file. A run since then has other rows.
  about(tab: string): KeptAbout {
    const { id, columns, rows, capped, sql } = this.#of(tab);
    return { id, columns, total: rows.length, capped, again: sql !== null };
  }
  part(tab: string, id: number, sort: ResultQuery["sort"], from: number, most = PART.rows): (string | null)[][] {
    const rows = this.#sort(this.#of(tab, id), sort), out: (string | null)[][] = [];
    for (let i = from, size = 0; i < rows.length && out.length < most && size < PART.chars; i++) {
      const r = rows[i].map(hexed);
      out.push(r);
      for (const v of r) size += v?.length || 0;
    }
    return out;
  }
  sqlOf(tab: string, id: number): string {
    const { sql } = this.#of(tab, id);
    if (sql === null) throw new Error("This cannot be run again only to read.");
    return sql;
  }
  #of(tab: string, id?: number): Kept {
    const k = this.kept.get(tab);
    if (!k || (id !== undefined && k.id !== id)) throw new Error("Those rows are not here any more. Run it again.");
    return k;
  }
  // Only what is in here: the SQL is left as it is.
  #sort(k: Kept, sort: ResultQuery["sort"]): Raw[][] {
    if (!sort || !k.columns[sort.column]) { k.sorted = null; return k.rows; }
    const by = `${sort.column}${sort.desc}`, { column: c, desc } = sort, number = k.columns[c].kind === "number";
    if (k.sorted?.by === by) return k.sorted.rows;
    const compare = new Intl.Collator(undefined, { numeric: false }).compare;
    const order = (a: Raw, b: Raw): number => {
      if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;         // NULL is last, either way
      const x = Buffer.isBuffer(a) || Buffer.isBuffer(b) ? Buffer.compare(Buffer.from(a), Buffer.from(b)) : number ? byNumber(a, b) : compare(a, b);
      return desc ? -x : x;
    };
    const rows = [...k.rows].sort((a, b) => order(a[c], b[c]));
    k.sorted = { by, rows };
    return rows;
  }

  // `at.row` is counted from the first of the result.
  #raw(at: At, sort: ResultQuery["sort"] = null): Raw {
    const k = this.kept.get(at.tab), i = k ? k.columns.findIndex((c, n) => (at.nth === undefined ? c.name === at.column : n === at.nth)) : -1;
    const row = k && (k.sorted?.rows || this.#sort(k, sort))[at.row];
    if (!k || !row || i < 0) throw new Error("Those rows are not here any more. Run it again.");
    return row[i];
  }
  value(at: At): DbValue {
    const v = this.#raw(at);
    if (v === null) return { none: true };
    if (Buffer.isBuffer(v)) return { bytes: v.length, head: v.subarray(0, 16).toString("hex") };
    const chars = v.length > SHOWN ? [...v] : null;
    return { text: chars ? chars.slice(0, SHOWN).join("") : v, size: chars ? chars.length : [...v].length, cut: !!chars && chars.length > SHOWN };
  }
  bytes(at: At, whole: boolean): { data: string } {
    const v = this.#raw(at);
    if (!Buffer.isBuffer(v)) throw new Error("That is not a binary value.");
    return bytesAs(v, whole);
  }
  save(at: At, file: string): { bytes: number } {
    const v = this.#raw(at);
    if (v === null) throw new Error("It is NULL, so there is nothing to save.");
    fs.writeFileSync(file, v);
    return { bytes: Buffer.byteLength(v) };
  }

  // Through a connection of its own: the one that runs it is busy with it.
  async #stop(link: Link): Promise<void> {
    const other = await this.open(() => {});
    try { await other.stop(link.id); } finally { other.close(); }
  }
  cancel(link: Link): Promise<void> {
    const have = this.stops.get(link);
    if (have) return have;
    const stop = this.#stop(link).catch(() => {});
    this.stops.set(link, stop);
    return stop;
  }
  // A stop can come when what it was for has ended, and would then end the next.
  async settled(link: Link): Promise<void> {
    const stop = this.stops.get(link);
    if (!stop) return;
    await stop;
    await link.settle();
    this.stops.delete(link);
  }

  // Whatever was open in it, a transaction too, ends with its connection.
  close(tab: string): void {
    if (this.links.has(`agent ${tab}`)) this.close(`agent ${tab}`);
    this.kept.delete(tab);
    const l = this.links.get(tab), busy = this.running.get(tab);
    this.links.delete(tab);
    if (busy) this.#stop(busy).catch(() => {}).finally(() => busy.close());
    else l?.then(x => x.close()).catch(() => {});
  }
}

// Of any length, and without rounding: as numbers when that tells them apart.
function byNumber(a: string, b: string): number {
  const x = Number(a), y = Number(b);
  if (x !== y && !Number.isNaN(x) && !Number.isNaN(y)) return x - y;
  if (a === b) return 0;
  const whole = /^-?\d+$/;
  if (whole.test(a) && whole.test(b)) { const p = BigInt(a), q = BigInt(b); return p < q ? -1 : p > q ? 1 : 0; }
  return a < b ? -1 : 1;
}
