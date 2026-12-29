// Comparing the rows of two tables, which can be on two servers. Both are read in
// the order of their primary key, a part at a time, and walked side by side, so a
// big table is never here whole. It only reads. What differs is counted in full,
// and the first of it is kept to be looked at.
import { createHash } from "node:crypto";
import type { DbCell, RowCompareAt, RowCompareColumn, RowComparePage, RowCompareSaid, RowCompareStep, RowCompareValue, RowDiff, RowKind, Structure, StructureColumn } from "../types/db.ts";
import type { SqlEngine } from "../types/settings.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { carry, classOf, engineOf, type Class } from "./carry.ts";
import type { Side } from "./copy.ts";
import type { Ask } from "./link.ts";
import { ROW_PAGE as PAGE } from "./rules.ts";
import { CELL, WHOLE, mariadb, postgres } from "./sql.ts";

type Row = (string | null)[];
export const KEPT = 10_000;                      // rows of each kind
const CHARS = 16 * 1024 * 1024;                  // and all of their text, of each kind
const STOPPED = "Stopped.", TELL_MS = 200;

// ---- the order of keys ---------------------------------------------------------
// Two servers sort text in different ways, so each key is asked for in an order that
// can be told here as well. A number and a time are left in that of the server, which
// has an index for it.
export type Order = (a: string, b: string) => number;
const rank = (v: string): number => (v === "-Infinity" ? -1 : v === "Infinity" ? 1 : v === "NaN" ? 2 : 0);
const EXACT = 15;                                // digits that a number here keeps
export const byNumber: Order = (a, b) => {
  if (a.length <= EXACT && b.length <= EXACT) { const d = Number(a) - Number(b); if (!Number.isNaN(d)) return d; }
  if (rank(a) || rank(b)) return rank(a) - rank(b);
  const [x, y] = [a, b].map(v => { const m = /^(-?)0*(\d*)(?:\.(\d*?)0*)?$/.exec(v); if (!m) throw new Error(`"${v}" is not a number that can be put in order.`); return { minus: !!m[1] && !!(m[2] || m[3]), whole: m[2], part: m[3] || "" }; });
  if (x.minus !== y.minus) return x.minus ? -1 : 1;
  const d = x.whole.length - y.whole.length || (x.whole === y.whole ? (x.part < y.part ? -1 : x.part > y.part ? 1 : 0) : x.whole < y.whole ? -1 : 1);
  return x.minus ? -d : d;
};
// By its characters, which is the order of its bytes in UTF-8. Here they are in
// UTF-16, where those past U+FFFF come too early.
export const byText: Order = (a, b) => {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i), y = b.charCodeAt(i);
    if (x === y) continue;
    if (x >= 0xd800 && y >= 0xd800) { x += x >= 0xe000 ? -0x800 : 0x2000; y += y >= 0xe000 ? -0x800 : 0x2000; }
    return x - y;
  }
  return a.length - b.length;
};
// `read` is what is compared, and `by` what the server sorts by. `q` is the column.
export interface Sorting { like: string; order: Order; read: (q: string) => string; by: (q: string) => string }
// `across`: the other one is of another product, which writes its bytes and times in another way.
export function sortingOf(e: SqlEngine, type: string, across = false): Sorting {
  const c = classOf(e, type), pg = e === "postgres", own = (q: string) => q, text = (q: string) => (pg ? `${q}::text` : q);
  if (c === "int" || c === "number" || (!pg && (c === "bool" || c === "bit"))) return { like: "number", order: byNumber, read: c === "bit" ? q => `${q} + 0` : text, by: own };
  if (c === "bytes") return { like: "bytes", order: byText, read: q => (pg ? `upper(encode(${q}, 'hex'))` : `HEX(${q})`), by: own };
  // As a number of microseconds. A day that does not exist comes before all others.
  if (across && (c === "stamp" || c === "stamptz" || c === "date")) return { like: c === "date" ? c : "moment", order: byNumber, by: own,
    read: q => (pg ? `(extract(epoch FROM ${q}) * 1000000)::text` : `COALESCE(TIMESTAMPDIFF(MICROSECOND, '1970-01-01', ${q}), -100000000000000000)`) };
  if (c === "stamp" || c === "stamptz" || c === "date") return pg
    // As text, a year before 1 or after 9999 would be out of its place.
    ? { like: c, order: byNumber, read: q => `extract(epoch FROM ${q})::text`, by: own }
    : { like: c, order: (a, b) => byText(shortTime(a), shortTime(b)), read: own, by: own };
  if (pg && c === "uuid") return { like: "uuid", order: byText, read: text, by: own };
  return { like: c === "text" ? "text" : c === "other" ? type.toLowerCase() : c, order: c === "time" ? (a, b) => byText(shortTime(a), shortTime(b)) : byText, read: pg ? text : q => (c === "text" ? q : `CAST(${q} AS CHAR)`),
           by: pg ? q => `${q}::text COLLATE "C"` : q => `CAST(CONVERT(${c === "text" ? q : `CAST(${q} AS CHAR)`} USING utf8mb4) AS BINARY)` };
}

// A uuid is text where there is no type for it, and then it can be in capitals.
const uuidOf = (e: SqlEngine, type: string): Sorting => {
  const read = (q: string) => (e === "postgres" ? `lower(${q}::text)` : `LOWER(CAST(${q} AS CHAR))`);
  return { like: "uuid", order: byText, read, by: q => (e === "postgres" ? `${read(q)} COLLATE "C"` : `CAST(CONVERT(${read(q)} USING utf8mb4) AS BINARY)`) };
};

// ---- values that mean the same ---------------------------------------------------
const shortTime = (v: string): string => (v.includes(".") ? v.replace(/(\.\d*?)0+(?=$|[+-])/, "$1").replace(/\.(?=$|[+-])/, "") : v);
const shortNumber = (v: string): string => { const s = /^-?\d+\.\d+$/.test(v) ? v.replace(/\.?0+$/, "") : v; return s === "-0" ? "0" : s; };
// With the keys in one order, and each number as it is written: as a number of
// JavaScript, two long ones could become the same.
function plainJson(text: string, number = shortNumber): string {
  const each = (_k: string, v: unknown, at?: { source?: string }): unknown => (typeof v === "number" ? `\0${number(at?.source ?? String(v))}`
    : v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return JSON.stringify(JSON.parse(text, each));
}
const COUNTS: Class[] = ["int", "number", "money", "bit", "real", "double"], TIMES: Class[] = ["stamp", "stamptz", "time"];
export function alike(a: Class, b: Class): (x: string | null, y: string | null) => boolean {
  const both = (l: Class[]) => l.includes(a) && l.includes(b);
  const say = a === "json" || b === "json" ? plainJson : both(COUNTS) ? shortNumber : both(TIMES) ? shortTime : null;
  if (!say) return (x, y) => x === y;
  return (x, y) => {
    if (x === y) return true;
    if (x === null || y === null) return false;
    try { return say(x) === say(y); } catch { return false; }       // it is not JSON
  };
}

// The same between two products, each in the words that the other would take.
// `doubles`: MySQL is one of them, which keeps the numbers in JSON as doubles.
const whole = (v: string): string => {
  const m = /^(-?)(\d+)(?:\.(\d*))?[eE]([+-]?\d{1,3})$/.exec(v);
  if (!m) return shortNumber(v);
  const [, minus, a, b = "", e] = m, to = a.length + Number(e), all = a + b;      // where its point goes
  const s = to <= 0 ? `0.${"0".repeat(-to)}${all}` : to >= all.length ? all + "0".repeat(to - all.length) : `${all.slice(0, to)}.${all.slice(to)}`;
  return shortNumber(minus + s.replace(/^0+(?=\d)/, ""));
};
const near = (v: string): string => String(Number(v));
export function alikeAcross(a: Class, b: Class, doubles: boolean): (x: string | null, y: string | null) => boolean {
  const both = (l: Class[]) => l.includes(a) && l.includes(b), one = (c: Class) => a === c || b === c;
  const bool = (v: string) => (v === "true" ? "1" : v === "false" ? "0" : v);
  const say: ((v: string) => string) | null = one("json") ? v => plainJson(v, doubles ? near : whole)
    : both([...COUNTS, "bool"]) ? (one("real") ? v => String(Math.fround(Number(v))) : one("double") ? near : v => whole(bool(v)))
    : both([...TIMES, "date"]) ? v => shortTime(v).replace(/ 00:00:00$/, "") : one("bytes") || one("shape") || one("uuid") ? v => v.toLowerCase() : null;
  return (x, y) => {
    if (x === y || x === null || y === null || !say) return x === y;
    try { return say(x) === say(y); } catch { return false; }
  };
}
// What one of them would take, but which is not the same thing there.
const unlike = (a: Class, b: Class): boolean => (a === "bool") !== (b === "bool") && ![a, b].every(c => c === "bool" || COUNTS.includes(c));

// ---- what is read ------------------------------------------------------------------
// `out`: read to be written, and not compared.
export interface Column { name: string; type: string; there: string; key: boolean; out?: true; kind: RowCompareColumn["kind"]; same: (x: string | null, y: string | null) => boolean; show?: (v: string) => string }     // `show`: how it is on screen
export interface Reading { columns: Column[]; sql: [string, string]; order: Order[]; say: string[] }
const ROWS = "owl_rows";
export function reading(products: [SqlProduct, SqlProduct], tables: [Structure, Structure], at: [string, string], without: string[], all = false): Reading | string {
  const [a, b] = tables, across = products[0] !== products[1], es = products.map(engineOf), ds = es.map(e => (e === "postgres" ? postgres : mariadb)), names = ["source", "destination"];
  const keysOf = (t: Structure) => { const all = t.columns.filter(c => c.key).map(c => c.name), i = t.indexes.find(x => x.key)?.columns; return i && i.length === all.length && i.every(n => all.includes(n)) ? i : all; };
  for (const [n, t] of tables.entries()) if (t.view) return `Rows are matched by their primary key, and the ${names[n]} is a view.`;
  const keys = keysOf(a), theirs = keysOf(b), none = [keys, theirs].flatMap((k, n) => (k.length ? [] : [names[n]]));
  if (none.length) return `Rows are matched by their primary key, and the table in the ${none.join(" and the ")} has none.`;
  if (keys.length !== theirs.length || !keys.every(k => theirs.includes(k))) return `Rows are matched by their primary key. It is (${keys.join(", ")}) in the source, and (${theirs.join(", ")}) in the destination.`;

  const say: string[] = [], find = (t: Structure, n: string): StructureColumn => t.columns.find(c => c.name === n)!, q = (n: string, i: number) => `${ROWS}.${ds[i].quote(n)}`;
  const only = (x: Structure, y: Structure) => x.columns.filter(c => !y.columns.some(o => o.name === c.name)).map(c => c.name);
  for (const [n, l] of [only(a, b), only(b, a)].entries()) if (l.length) say.push(`${l.join(", ")}: only in the ${names[n]}, so not compared.`);
  const columns: Column[] = [], reads: [string[], string[]] = [[], []], order: Order[] = [], by: [string[], string[]] = [[], []];
  // The key comes first in each row, as it is compared.
  for (const k of keys) {
    const types = [a, b].map(t => find(t, k).type), cs = types.map((t, i) => classOf(es[i], t)), id = across && cs.includes("uuid") && cs.every(c => c === "uuid" || c === "text");
    const s = types.map((t, i) => (id ? uuidOf(es[i], t) : sortingOf(es[i], t, across)));
    if (s[0].like !== s[1].like) return `The key ${k} is ${find(a, k).type} in the source and ${find(b, k).type} in the destination, so their rows cannot be matched.`;
    order.push(s[0].order);
    s.forEach((x, n) => { reads[n].push(x.read(q(k, n))); by[n].push(x.by(q(k, n))); });
  }
  for (const n of [...keys, ...a.columns.map(c => c.name).filter(n => !keys.includes(n))]) {
    const x = find(a, n), y = b.columns.find(c => c.name === n), key = keys.includes(n);
    const out = !key && without.includes(n);
    if (!y || (out && !all)) continue;
    const one = carry(products[0], x.type, products[1], y.type), two = carry(products[1], y.type, products[0], x.type), c = classOf(es[0], x.type), o = classOf(es[1], y.type);
    if ((across && unlike(c, o)) || typeof one === "string" || typeof two === "string") { say.push(`${n}: ${x.type} in the source and ${y.type} in the destination, so not compared.`); continue; }
    const bytes = c === "bytes" || c === "shape" || c === "vector";
    reads[0].push(one.read(q(n, 0)));
    reads[1].push(two.read(q(n, 1)));
    columns.push({ name: n, type: x.type, there: y.type, key, kind: bytes ? "binary" : COUNTS.includes(c) ? "number" : c === "json" ? "json" : c === "text" ? "text" : "other", ...(out ? { out } : {}), same: key || out ? () => true : across ? alikeAcross(c, o, products.includes("MySQL")) : alike(c, o),
      // Each side has it in the words of the other.
      ...(across && c === "bool" && o === "bool" ? { show: v => (v === "1" ? "true" : v === "0" ? "false" : v) } : across && bytes ? { show: v => v.toLowerCase() } : {}) });
  }
  const sql = (n: 0 | 1) => `SELECT ${reads[n].join(", ")} FROM ${at[n]} AS ${ROWS} ORDER BY ${by[n].join(", ")}`;
  return { columns, order, say, sql: [sql(0), sql(1)] };
}

// ---- one of the two, as it comes --------------------------------------------------
class Reader {
  part: Row[] = [];
  at = 0;
  read = 0;
  #next: Promise<Row[]> | null = null;
  #last: Row | null = null;
  #over = false;
  more: () => Promise<Row[]>;
  order: (a: Row, b: Row) => number;
  constructor(more: () => Promise<Row[]>, order: (a: Row, b: Row) => number) { this.more = more; this.order = order; }
  get row(): Row | null { return this.part[this.at] || null; }
  // The next part is on its way while this one is walked through.
  async fill(): Promise<void> {
    if (this.#over || this.at < this.part.length) return;
    this.part = await (this.#next || this.more());
    this.at = 0;
    this.#over = !this.part.length;
    this.#next = this.#over ? null : this.more();
    this.#next?.catch(() => {});                 // heard when it is waited for
  }
  step(): void {
    const row = this.part[this.at++];
    // One that is out of its place would make others look like they are missing.
    if (this.#last && this.order(this.#last, row) >= 0) throw new Error("The server did not give the rows in the order of their key, so they cannot be compared.");
    this.#last = row;
    this.read++;
  }
}

export interface Found { here: Row | null; there: Row | null; off: number[] }     // without the key in front. `off`: columns that differ
export interface Tally { changed: number; here: number; there: number; same: number }
export async function walk(r: Pick<Reading, "columns" | "order">, more: [() => Promise<Row[]>, () => Promise<Row[]>], found: (kind: RowKind, f: Found) => void | Promise<void>, seen: (tally: Tally, read: [number, number]) => void): Promise<Tally> {
  const n = r.order.length, tally: Tally = { changed: 0, here: 0, there: 0, same: 0 };
  const order = (a: Row, b: Row) => { for (let i = 0; i < n; i++) { const d = r.order[i](a[i]!, b[i]!); if (d) return d; } return 0; };
  const a = new Reader(more[0], order), b = new Reader(more[1], order);
  for (;;) {
    if (!a.row || !b.row) { await Promise.all([a.fill(), b.fill()]); seen(tally, [a.read, b.read]); }
    const x = a.row, y = b.row;
    if (!x && !y) return tally;
    const d = !x ? 1 : !y ? -1 : order(x, y);
    if (d < 0) { tally.here++; const p = found("here", { here: x!.slice(n), there: null, off: [] }); if (p) await p; a.step(); continue; }
    if (d > 0) { tally.there++; const p = found("there", { here: null, there: y!.slice(n), off: [] }); if (p) await p; b.step(); continue; }
    const off: number[] = [];
    for (let i = 0; i < r.columns.length; i++) if (!r.columns[i].same(x![n + i], y![n + i])) off.push(i);
    if (off.length) { tally.changed++; const p = found("changed", { here: x!.slice(n), there: y!.slice(n), off }); if (p) await p; } else tally.same++;
    a.step();
    b.step();
  }
}

// All that differs in one short text, to know later whether it is still the same.
export class Digest {
  #hash = createHash("sha256");
  #at: number[];
  constructor(columns: Column[]) { this.#at = columns.flatMap((c, i) => (c.out ? [] : [i])); }
  add(kind: RowKind, f: Found): void { this.#hash.update(JSON.stringify([kind, ...[f.here, f.there].map(l => l && this.#at.map(i => l[i]))])); }
  end(): string { return this.#hash.digest("hex"); }
}

// ---- what is shown ------------------------------------------------------------------
type Held = null | string | { cut: string; size: number };         // of a long one only how it begins
const hold = (v: string | null): Held => (v === null || v.length <= WHOLE ? v : { cut: v.slice(0, WHOLE), size: v.length });
const textOf = (h: Held): string | null => (h !== null && typeof h === "object" ? h.cut : h);
const shownAs = (h: Held, c: Column): Held => (h === null || !c.show ? h : typeof h === "string" ? c.show(h) : { ...h, cut: c.show(h.cut) });
// `from`: where the two begin to differ, which has to be in sight.
export function cellOf(h: Held, binary: boolean, from = 0): DbCell {
  const v = textOf(h);
  if (v === null) return null;
  if (binary) return { bytes: Math.floor((typeof h === "object" ? h!.size : v.length) / 2), head: v.slice(0, 32).toLowerCase() };
  const at = from > 20 ? from - 10 : 0, all = typeof h === "string" && v.length - at <= CELL;
  // Never one half of a character.
  const text = `${at ? "\u2026" : ""}${v.slice(at, at + CELL).replace(/^[\udc00-\udfff]/, "").replace(all ? /$^/ : /[\ud800-\udbff]$/, "")}`;
  return all ? text : { cut: text };
}
const apart = (a: string | null, b: string | null): number => { if (a === null || b === null) return 0; let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };

interface Kept { here: Held[] | null; there: Held[] | null; off: number[] }
interface Job { done?: { at: RowCompareAt; tally: Tally; digest: string }; stop?: () => void; sides: Side[]; stopped: boolean; busy: boolean; columns: Column[]; rows: Record<RowKind, Kept[]>; size: Record<RowKind, number> }
export class RowComparer {
  jobs = new Map<string, Job>();

  // `job` is the tab. What it found before goes with asking again.
  async run(job: string, from: Side, to: Side, at: RowCompareAt, tell: (s: RowCompareStep) => void): Promise<RowCompareSaid> {
    this.forget(job);
    const me: Job = { sides: [from, to], stopped: false, busy: true, columns: [], rows: { changed: [], here: [], there: [] }, size: { changed: 0, here: 0, there: 0 } };
    this.jobs.set(job, me);
    const run = `${job} ${++made}`, ends = [`${run} a`, `${run} b`], sides = me.sides, tables = [at.here, at.there];
    const go = <T>(n: number, a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return sides[n].ask<T>(a); };
    me.stop = () => sides.forEach((s, n) => { s.ask({ what: "given", job: ends[n] }).catch(() => { /* gone with the connection */ }); });
    try {
      const both = await Promise.all(sides.map((s, n) => go<Structure>(n, { what: "structure", schema: s.at.schema, table: tables[n] })));
      both.forEach((t, n) => { if (!t.columns.length && !t.view) throw new Error(`There is no table called "${tables[n]}" that you may read.`); });
      const names = sides.map((s, n) => { const d = s.product === "PostgreSQL" ? postgres : mariadb; return `${d.quote(s.at.schema)}.${d.quote(tables[n])}`; });
      const r = reading([from.product, to.product], [both[0], both[1]], [names[0], names[1]], at.without);
      if (typeof r === "string") return { no: r };
      me.columns = r.columns;
      const all = both[0].columns.filter(c => !c.key && both[1].columns.some(x => x.name === c.name)).map(c => c.name);
      // Both are waited for, or one that is still being made would stay open.
      const began = await Promise.allSettled(sides.map(async (_s, n) => go(n, { what: "give", job: ends[n], sql: r.sql[n] })));
      for (const b of began) if (b.status === "rejected") throw b.reason;
      const digest = new Digest(r.columns);
      let last = 0, read: [number, number] = [0, 0];
      const tally = await walk(r, [() => go(0, { what: "more", job: ends[0] }), () => go(1, { what: "more", job: ends[1] })], (kind, f) => { if (!at.count) { digest.add(kind, f); this.#keep(me, kind, f); } }, (t, n) => {
        if (me.stopped) throw new Error(STOPPED);
        read = n;
        if (Date.now() - last < TELL_MS) return;
        last = Date.now();
        tell({ ...t, read: n });
      });
      if (!at.count) me.done = { at, tally: { ...tally }, digest: digest.end() };
      return { ...tally, read, say: r.say, columns: r.columns.map(shownColumn), all };
    } catch (err) {
      if (me.stopped) throw new Error(STOPPED);
      throw err;
    } finally {
      me.busy = false;
      me.stop();
    }
  }
  #keep(me: Job, kind: RowKind, f: Found): void {
    const rows = me.rows[kind];
    if (rows.length >= KEPT || me.size[kind] >= CHARS) return;
    const k: Kept = { here: f.here?.map(hold) || null, there: f.there?.map(hold) || null, off: f.off };
    for (const v of [...(k.here || []), ...(k.there || [])]) me.size[kind] += textOf(v)?.length || 0;
    rows.push(k);
  }

  // Also while it goes on.
  page(job: string, kind: RowKind, page: number): RowComparePage {
    const me = this.#job(job), all = me.rows[kind];
    if (!all || !Number.isInteger(page) || page < 0) throw new Error("There is no such page.");
    return { columns: me.columns.map(shownColumn), kept: all.length, rows: all.slice(page * PAGE, (page + 1) * PAGE).map((k): RowDiff => {
      const from = (i: number) => (k.off.includes(i) ? apart(textOf(k.here![i]), textOf(k.there![i])) : 0), cells = (l: Held[] | null) => l && l.map((h, i) => cellOf(shownAs(h, me.columns[i]), me.columns[i].kind === "binary", from(i)));
      return { here: cells(k.here), there: cells(k.there), off: k.off };
    }) };
  }
  // Both sides of one value, as much of them as was kept.
  value(job: string, kind: RowKind, row: number, column: number): RowCompareValue {
    const me = this.#job(job), k = me.rows[kind]?.[row];
    if (!k || !(column in (k.here || k.there)!)) throw new Error("That row is not there any more. Compare again.");
    const one = (l: Held[] | null) => { if (!l) return undefined; const h = shownAs(l[column], me.columns[column]); return h !== null && typeof h === "object" ? { text: h.cut, size: h.size } : { text: h, size: h?.length || 0 }; };
    return { here: one(k.here), there: one(k.there) };
  }
  // For making them alike, once all of it was compared.
  found(job: string): { sides: Side[]; at: RowCompareAt; tally: Tally; digest: string } {
    const { sides, done } = this.#job(job);
    if (!done) throw new Error("Compare all of their rows first.");
    return { sides, ...done };
  }
  kept(job: string, kind: RowKind, most: number): { columns: Column[]; rows: { here: Row | null; there: Row | null; off: number[] }[] } {
    const me = this.#job(job);
    return { columns: me.columns, rows: me.rows[kind].slice(0, most).map(k => ({ here: k.here && k.here.map(textOf), there: k.there && k.there.map(textOf), off: k.off })) };
  }
  #job(job: string): Job {
    const me = this.jobs.get(job);
    if (!me) throw new Error("That is not kept any more. Compare again.");
    return me;
  }
  // What was found so far stays.
  stop(job: string): void {
    const me = this.jobs.get(job);
    if (!me?.busy || me.stopped) return;
    me.stopped = true;
    me.stop?.();
  }
  forget(job: string): void { this.stop(job); this.jobs.delete(job); }
  clear(): void { for (const job of [...this.jobs.keys()]) this.forget(job); }
}
let made = 0;                                    // so that one that was stopped is not taken for the next
const shownColumn = ({ name, type, there, key, kind }: Column): RowCompareColumn => ({ name, type, key, kind, ...(there === type ? {} : { there }) });
