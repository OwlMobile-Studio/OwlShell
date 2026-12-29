// Tables, and what SQL of your own gave, into files: SQL for any of the engines, CSV or JSON. It runs in the app
// itself. The rows come from the process of the connection, a part at a time and
// all as of one moment, and go to a file under another name until it is whole.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { DbColumn, DbObject, ExportAnswer, ExportPlan, ExportTable, ExportWish, ResultQuery, Structure } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { carry, classOf, engineOf, literal, makeTable, passNumbers, type Class, type End } from "./carry.ts";
import { inOrder, type Side } from "./copy.ts";
import type { Table } from "./ddl.ts";
import type { Ask, Tried } from "./link.ts";
import { Refusal } from "./process.ts";
import type { KeptAbout } from "./runner.ts";
import { mariadb, postgres } from "./sql.ts";

type Row = (string | null)[];
export interface Col { name: string; from: Class; into: Class; read: string; write: string }
// Of a result, or of SQL of your own: where its rows come from, and which of its
// columns are kept. Both give every column of the SQL, and the file has `pick`.
type Where = { tab: string; id: number; sort: ResultQuery["sort"]; all: boolean } | { sql: string };
interface Own { where: Where; pick: number[]; width: number }
interface Part { own?: Own; name: string; cols: Col[]; file: string; into: string; first: string[]; last: string[] }     // `first` and `last`: SQL around its rows
interface Plan { id: number; from: Side; wish: ExportWish; shown: ExportPlan; parts: Part[]; head: string[]; links: string[]; foot: string[] }
interface Seen { at: string; objects: DbObject[] | null; tables: Map<string, Table>; sizes: Map<string, number | null>; rows: Map<string, Row[]>; tries: Map<string, Tried> }

const STOPPED = "Stopped.", SHOWN = 3, CUT = 120, ROWS = 500, CHARS = 1_000_000;     // of one INSERT, which a server takes only up to a size
const RAW = /^-?(0|[1-9]\d*)(\.\d+)?$/, NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
export const flat = (s: string) => s.replace(/[\0-\x1f\x7f\u2028\u2029]+/g, " ");      // in a comment, a new line would end it

// ---- one value ---------------------------------------------------------------
// As text that a person can read. For CSV and JSON.
export function reading(product: SqlProduct, type: string, json: boolean): string {
  const c = classOf(engineOf(product), type);
  if (product === "PostgreSQL") return c === "bytes" ? "encode(?, 'hex')" : c === "array" && json ? "to_jsonb(?)::text" : c === "money" ? "?::numeric::text" : "?::text";
  return c === "bytes" ? "HEX(?)" : c === "shape" ? "ST_AsText(?)" : c === "vector" ? `${product === "MySQL" ? "VECTOR_TO_STRING" : "VEC_ToText"}(?)` : c === "bit" ? "? + 0" : c === "real" ? "? + 0e0" : "?";
}
// A column of a result, by what the driver calls it. What has no words of its own in a file is text.
export function classIn(product: SqlProduct, c: Pick<DbColumn, "type" | "kind">): Class {
  const t = c.type.toLowerCase();
  if (product === "PostgreSQL") { const k = classOf("postgres", t); return k === "array" || k === "bit" ? "other" : k; }
  if (c.kind === "binary") return "bytes";
  if (c.kind === "json") return product === "MySQL" ? "json" : "text";
  if (c.kind === "number") return /^float/.test(t) ? "real" : /^double/.test(t) ? "double" : /decimal/.test(t) ? "number" : "int";
  return t === "year" ? "int" : t.startsWith("timestamp") ? "stamptz" : "text";
}
// A query can give two columns of one name, which JSON and a table cannot have.
export function apart(names: string[]): string[] {
  const used = new Set(names.map(n => n.toLowerCase())), seen = new Set<string>();
  return names.map(n => {
    let s = n;
    if (seen.has(n.toLowerCase())) for (let i = 2; used.has((s = `${n}_${i}`).toLowerCase()); i++);
    seen.add(s.toLowerCase());
    used.add(s.toLowerCase());
    return s;
  });
}
// The fewest digits that are still that number. MariaDB and MySQL show six, or those of a double.
function short(v: string): string {
  const x = Number(v);
  if (Number.isFinite(x)) for (let p = 1; p <= 9; p++) { const y = Number(x.toPrecision(p)); if (Math.fround(y) === Math.fround(x)) return String(y); }
  return v;
}
const words = (v: string, c: Class): string => (c === "bytes" ? `\\x${v.toLowerCase()}` : c === "real" ? short(v) : v);
export function csvCell(v: string | null, c: Class, separator: string, nil: string): string {
  if (v === null) return nil;
  const s = words(v, c);
  return s === "" || s === nil || s.includes(separator) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function jsonCell(v: string | null, c: Class): string {
  if (v === null) return "null";
  const s = words(v, c);
  // Every digit of a number stays, also of one that is too big for JavaScript.
  if (/^(int|number|real|double|bool|bit|money)$/.test(c) && (NUMBER.test(s) || (c === "bool" && /^(true|false)$/.test(s)))) return s;
  // A new line in it is only ever between its parts.
  if (c === "json" || c === "array" || c === "vector") return s.replace(/[\r\n]+/g, " ");
  return JSON.stringify(s);
}
export function sqlCell(v: string | null, c: Col, my: boolean): string {
  if (v === null) return "NULL";
  if (c.write === "?" && (c.into === "int" || c.into === "number") && RAW.test(v)) return v;
  let s = literal(v, my);
  // The programs that read such a file can change these.
  if (my) s = s.replace(/[\0\n\r\x1a]/g, x => ({ "\0": "\\0", "\n": "\\n", "\r": "\\r", "\x1a": "\\Z" })[x]!);
  return c.write.replace("?", () => s);
}

const cut = (v: string | null): string | null => (v !== null && [...v].length > CUT ? `${[...v].slice(0, CUT).join("")}\u2026` : v);

// ---- rows of SQL of your own ---------------------------------------------------
// Its columns as the file will have them. Every value comes in the words it came
// in, so nothing is turned into another type on the way.
function ownCols(product: SqlProduct, columns: DbColumn[], names: string[], pick: number[]): Col[] {
  const my = product !== "PostgreSQL";
  return pick.map((i): Col => {
    const c = classIn(product, columns[i]);
    return { name: names[i], from: c, into: c === "bit" ? "int" : c, read: "", write: c === "bytes" ? (my ? "UNHEX(?)" : "decode(?, 'hex')") : "?" };
  });
}
// What goes around its INSERTs in a SQL file. The table is never made: a query's
// columns are not one table's, so there is nothing to make it from.
function ownSql(from: Side, name: string, now: Date): { head: string[]; foot: string[] } {
  const my = from.product !== "PostgreSQL";
  return {
    head: [`-- ${flat(name)} in ${flat(from.at.database)}, exported from ${from.product} by OwlShell on ${now.toISOString().slice(0, 16).replace("T", " ")} UTC`,
      ...(my ? ["SET NAMES utf8mb4;", "SET @old_sql_mode = @@sql_mode;", "SET sql_mode = 'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ENGINE_SUBSTITUTION';"]
        : ["BEGIN;", "SET LOCAL client_encoding = 'UTF8';", "SET LOCAL standard_conforming_strings = on;"])],
    foot: [my ? "SET sql_mode = @old_sql_mode;" : "COMMIT;"],
  };
}

// ---- names of files ------------------------------------------------------------
export function fileName(name: string): string {
  let s = name.replace(/[\0-\x1f\x7f/\\:*?"<>|]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "_") || "_";
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += "_";
  while (Buffer.byteLength(s) > 180) s = [...s].slice(0, -1).join("");
  return s;
}
function filesFor(names: string[], ending: string): Map<string, string> {
  const used = new Set<string>(), out = new Map<string, string>();
  for (const n of names) {
    const base = fileName(n);
    let s = base;
    // Some systems take big and small letters for the same.
    for (let i = 2; used.has(s.toLowerCase()); i++) s = `${base}_${i}`;
    used.add(s.toLowerCase());
    out.set(n, s + ending);
  }
  return out;
}

// What is not finished yet, so that nothing of it stays when OwlShell quits.
export const unfinished = new Set<string>();
let watching = false;
export const remove = (p: string) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (err) { console.error("could not remove an unfinished export:", err); } unfinished.delete(p); };
export function begun(p: string): void {
  unfinished.add(p);
  if (!watching) { watching = true; process.on("exit", () => { for (const x of [...unfinished]) remove(x); }); }
}

export class Exporter {
  plans = new Map<string, Plan>();
  jobs = new Map<string, { stopped: boolean; from: Side }>();
  seen = new Map<string, Seen>();            // what was read of the tables, while a dialog is open
  made = 0;

  // What was read of a database stays while the dialog is open, so that changing
  // a choice does not ask for it all again.
  #seen(job: string, from: Side): Seen {
    const at = JSON.stringify(from.at);
    let seen = this.seen.get(job);
    if (seen?.at !== at) this.seen.set(job, seen = { at, objects: null, tables: new Map(), sizes: new Map(), rows: new Map(), tries: new Map() });
    return seen;
  }

  async plan(job: string, from: Side, wish: ExportWish, now = new Date()): Promise<ExportPlan> {
    if (wish.query) return this.#planQuery(job, from, wish, wish.query, now);
    if (wish.result) return this.#planResult(job, from, wish, wish.result, now);
    const id = ++this.made, sql = wish.format === "sql", what = sql ? wish.what : "rows", my = wish.product !== "PostgreSQL", d = my ? mariadb : postgres, dFrom = from.product === "PostgreSQL" ? postgres : mariadb;
    const plan: Plan = { id, from, wish, shown: { id, tables: [], sample: "", name: "", files: 1 }, parts: [], head: [], links: [], foot: [] }, { shown } = plan;
    const s = this.#seen(job, from), objects = s.objects ||= await from.ask<DbObject[]>({ what: "objects", schema: from.at.schema });
    const end: End = { product: wish.product, schema: null, types: [] };
    const names = wish.tables.map(t => t.name), one = sql || names.length === 1, ending = `.${wish.format}${wish.gzip ? ".gz" : ""}`, files = filesFor(names, ending);
    const refers = new Map<string, string[]>(), kept = new Map<string, Table>(), numbers: string[] = [];

    for (const { name, without } of wish.tables) {
      let t = s.tables.get(name);
      if (!t) {
        t = await from.ask<Structure>({ what: "structure", schema: from.at.schema, table: name }) as Table;
        if (t.view || !t.columns.length) throw new Error(`There is no table called "${name}" that you may read.`);
        s.tables.set(name, t);
        s.sizes.set(name, await from.ask<number | null>({ what: "size", schema: from.at.schema, table: name }));
      }
      const row: ExportTable = { name, rows: objects.find(o => o.name === name)?.rows ?? null, bytes: s.sizes.get(name) ?? null, columns: t.columns.map(c => c.name), say: [] };
      shown.tables.push(row);
      const has = (n: string) => !without.includes(n), computed = what === "rows" && sql ? t.columns.filter(c => /worked out/.test(c.fixed || "") && has(c.name)).map(c => c.name) : [];
      const columns = t.columns.filter(c => has(c.name) && !computed.includes(c.name)), key = t.indexes.find(i => i.key);
      if (!columns.length) row.no = `Choose at least one column of ${name}.`;
      if (computed.length) row.say.push(`${computed.join(", ")}: worked out by the server, so left out.`);
      if (t.columns.some(c => c.key && !has(c.name)) && what !== "structure") row.say.push("Without all of its primary key, its rows cannot be matched later.");
      const whole = (i: { columns: string[] | null; uses: string[] }) => [...(i.columns || []), ...i.uses].every(has);
      const less: Table = { ...t, columns: columns.map(c => (key && !whole(key) ? { ...c, key: false } : c)), indexes: t.indexes.filter(whole) };
      kept.set(name, less);
      refers.set(name, columns.flatMap(c => (c.fk && c.fk.schema === from.at.schema ? [c.fk.table] : [])));
    }
    shown.no = !names.length ? "Choose at least one table." : shown.tables.find(t => t.no)?.no;

    // ---- the parts of it, in an order in which each link finds its other end
    for (const name of shown.no ? [] : sql ? inOrder(names, n => refers.get(n) || []) : names) {
      const t = kept.get(name)!, say = shown.tables.find(x => x.name === name)!.say, own = d.quote(name), part: Part = { name, cols: [], file: files.get(name)!, into: "", first: [], last: [] };
      let into = t.columns.map(c => c.type);
      if (what !== "rows") {
        const m = makeTable(t, from.product, end, name, name);
        part.first.push(...m.create);
        part.last.push(...m.indexes);
        into = m.columns.map(c => c.type);
        say.push(...m.say.map(x => x.replace(/^(.*?)the destination has no type (.*)$/, "$1the file does not have the type $2").replace("but not worked out by the destination", "but the table no longer works them out").replace("the destination", "the file").replace(/\bcopied\b/, "included")));
        if (m.auto && !my && what === "both") numbers.push(passNumbers(null, name, m.auto));
        for (const c of t.columns) if (c.fk) {
          const other = c.fk.schema === from.at.schema ? kept.get(c.fk.table) : undefined, held = other?.indexes.some(i => (i.key || i.unique) && i.columns?.length === 1 && i.columns[0] === c.fk!.column);
          if (held) plan.links.push(`ALTER TABLE ${own} ADD FOREIGN KEY (${d.quote(c.name)}) REFERENCES ${d.quote(c.fk.table)} (${d.quote(c.fk.column)})`);
          else say.push(`${c.name}: its link to ${c.fk.table} is not included.`);
        }
      } else if (sql && from.product !== wish.product) {
        // Nothing says what the table is there, so it is taken for the one OwlShell would make.
        into = makeTable(t, from.product, end, name, name).columns.map(c => c.type);
      } else if (sql && !my) for (const c of t.columns) if (c.auto || /^nextval\(/i.test(c.default)) numbers.push(passNumbers(null, name, c.name));
      if (what !== "structure") {
        for (const [i, c] of t.columns.entries()) {
          const q = dFrom.quote(c.name), cls = classOf(engineOf(from.product), c.type);
          if (!sql) { part.cols.push({ name: c.name, from: cls, into: cls, read: reading(from.product, c.type, wish.format === "json").replace("?", () => q), write: "?" }); continue; }
          const way = carry(from.product, c.type, wish.product, into[i]);
          if (typeof way === "string") { shown.no = `${name}.${c.name} cannot be exported: ${way}.`; continue; }
          part.cols.push({ name: c.name, from: cls, into: classOf(engineOf(wish.product), into[i]), read: way.read(q), write: way.write });
        }
        const is = (c: Class) => part.cols.some(x => x.from === c);
        if (!sql && is("stamptz")) say.push("Times with a time zone are written in UTC.");
        if (!sql && is("bytes")) say.push("Bytes are written as hex, after \\x.");
        part.into = `INSERT INTO ${own} (${t.columns.map(c => d.quote(c.name)).join(", ")})${my ? "" : " OVERRIDING SYSTEM VALUE"} VALUES`;
      }
      plan.parts.push(part);
    }

    if (sql) {
      const all = plan.parts.map(p => d.quote(p.name)).reverse().join(", ");
      plan.head = [`-- ${flat(from.at.database)}${from.product === "PostgreSQL" ? `.${flat(from.at.schema)}` : ""}, exported from ${from.product} for ${wish.product} by OwlShell on ${now.toISOString().slice(0, 16).replace("T", " ")} UTC`,
        ...(my ? ["SET NAMES utf8mb4;", "SET @old_time_zone = @@time_zone, @old_sql_mode = @@sql_mode, @old_checks = @@foreign_key_checks;", "SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ENGINE_SUBSTITUTION', foreign_key_checks = 0;"]
          : ["BEGIN;", "SET LOCAL client_encoding = 'UTF8';", "SET LOCAL standard_conforming_strings = on;", "SET LOCAL timezone = 'UTC';", "SET LOCAL datestyle = 'ISO, YMD';", "SET LOCAL intervalstyle = 'postgres';"]),
        // All in one, as they can refer to each other.
        ...(wish.drop && what !== "rows" ? [`DROP TABLE IF EXISTS ${all};`] : [])];
      plan.foot = [...(what === "structure" ? [] : numbers.map(x => `${x};`)), my ? "SET time_zone = @old_time_zone, sql_mode = @old_sql_mode, foreign_key_checks = @old_checks;" : "COMMIT;"];
    }
    shown.files = one ? 1 : names.length;
    shown.name = one ? (names.length === 1 ? files.get(names[0])! : fileName(from.at.database) + ending) : fileName(from.at.database);
    if (!shown.no) shown.sample = await this.#sample(job, plan, s, plan.parts.find(p => p.name === wish.look) || plan.parts[0]);
    if (this.seen.get(job) === s && (this.plans.get(job)?.id || 0) < id) this.plans.set(job, plan);
    return shown;
  }

  // What is on screen, in that order. When there were more than are kept, it can be run again for all.
  async #planResult(job: string, from: Side, wish: ExportWish, r: NonNullable<ExportWish["result"]>, now: Date): Promise<ExportPlan> {
    const id = ++this.made, sql = wish.format === "sql", my = from.product !== "PostgreSQL", d = my ? mariadb : postgres, [{ name, without }] = wish.tables;
    const kept = await from.ask<KeptAbout>({ what: "kept", tab: r.tab }), all = r.all && kept.capped && kept.again, names = apart(kept.columns.map(c => c.name || "column")), say: string[] = [];
    const pick = names.flatMap((n, i) => (without.includes(n) ? [] : [i])), into = r.into.trim(), file = fileName(name) + `.${wish.format}${wish.gzip ? ".gz" : ""}`;
    const cols = ownCols(from.product, kept.columns, names, pick);
    const shown: ExportPlan = { id, tables: [{ name, columns: names, rows: all ? null : kept.total, bytes: null, say }], sample: "", name: file, files: 1, kept: { total: kept.total, capped: kept.capped, again: kept.again } };
    const part: Part = { own: { where: { tab: r.tab, id: kept.id, sort: r.sort, all }, pick, width: names.length }, name, cols, file, first: [], last: [],
      into: !sql || !into ? "" : `INSERT INTO ${d.quote(into)} (${cols.map(c => d.quote(c.name)).join(", ")})${my ? "" : " OVERRIDING SYSTEM VALUE"} VALUES` };
    // Always for the same product, so every value goes in the words it came in.
    const around = ownSql(from, name, now);
    const plan: Plan = { id, from, wish: { ...wish, product: from.product, what: "rows" }, shown, parts: [part], links: [], head: sql ? around.head : [], foot: sql ? around.foot : [] };
    const n = kept.total.toLocaleString("en"), is = (c: Class) => cols.some(x => x.from === c);
    if (all) say.push(`Your SQL is run again for all of its rows, where it can only read. They can have changed since.${r.sort ? " They come in the order of your SQL, and not as you sorted them here." : ""}`);
    else if (kept.capped) say.push(`Only the first ${n} rows are exported.${kept.again ? "" : " For all of them, run one SELECT by itself, or add a LIMIT or a WHERE to choose which."}`);
    if (names.some((x, i) => x !== (kept.columns[i].name || "column"))) say.push("Columns with the same name get a number after it.");
    if (sql) say.push("The table has to be there already, with these columns.");
    if (my && is("stamptz")) say.push("Timestamps are as you see them here, in the time zone of the connection.");
    if (my && is("real")) say.push("Values of the type float have six digits, as you see them here.");
    if (!sql && is("bytes")) say.push("Bytes are written as hex, after \\x.");
    shown.no = !cols.length ? "Choose at least one column." : sql && !into ? "Type the name of the table that the rows are for." : undefined;
    if (!shown.no) {
      const rows = await from.ask<Row[]>({ what: "keeps", tab: r.tab, id: kept.id, sort: all ? null : r.sort, from: 0, most: SHOWN });
      shown.sample = this.#text(plan, part, rows.map(x => pick.map(i => cut(x[i]))), kept.total > SHOWN ? `\u2026 ${all ? "and all others" : `${(kept.total - SHOWN).toLocaleString("en")} more`}` : "");
    }
    if ((this.plans.get(job)?.id || 0) < id) this.plans.set(job, plan);
    return shown;
  }

  // SQL of your own that no tab has run, and whose rows are never shown. Its
  // columns and a few rows are read once for the dialog; the file then gets
  // every row, a part at a time. How many there are is not known beforehand.
  async #planQuery(job: string, from: Side, wish: ExportWish, q: NonNullable<ExportWish["query"]>, now: Date): Promise<ExportPlan> {
    const id = ++this.made, sql = wish.format === "sql", my = from.product !== "PostgreSQL", d = my ? mariadb : postgres, [{ name, without }] = wish.tables;
    const text = q.sql.trim(), into = q.into.trim(), say: string[] = [], file = fileName(name) + `.${wish.format}${wish.gzip ? ".gz" : ""}`;
    const shown: ExportPlan = { id, tables: [{ name, columns: [], rows: null, bytes: null, say }], sample: "", name: file, files: 1 };
    if (!text) { shown.no = "Type the SQL whose rows you want in the file."; return shown; }
    const s = this.#seen(job, from);
    let tried = s.tries.get(text);
    if (!tried) s.tries.set(text, tried = await from.ask<Tried>({ what: "try", job, sql: text, rows: SHOWN }));
    const names = apart(tried.columns.map(c => c.name || "column")), pick = names.flatMap((n, i) => (without.includes(n) ? [] : [i]));
    const cols = ownCols(from.product, tried.columns, names, pick);
    shown.tables[0].columns = names;
    const part: Part = { own: { where: { sql: text }, pick, width: names.length }, name, cols, file, first: [], last: [],
      into: !sql || !into ? "" : `INSERT INTO ${d.quote(into)} (${cols.map(c => d.quote(c.name)).join(", ")})${my ? "" : " OVERRIDING SYSTEM VALUE"} VALUES` };
    const around = ownSql(from, name, now);
    // Always for the same product, so every value goes in the words it came in.
    const plan: Plan = { id, from, wish: { ...wish, product: from.product, what: "rows" }, shown, parts: [part], links: [], head: sql ? around.head : [], foot: sql ? around.foot : [] };
    const is = (c: Class) => cols.some(x => x.from === c);
    say.push("Your SQL is read once, on a connection of its own that can only read. Nothing of it is kept in memory, so there is no limit on how many rows it may give.");
    if (names.some((x, i) => x !== (tried.columns[i].name || "column"))) say.push("Columns with the same name get a number after it.");
    if (sql) say.push("The table has to be there already, with these columns.");
    if (my && is("stamptz")) say.push("Timestamps are written in the time zone of the connection.");
    if (my && is("real")) say.push("Values of the type float have six digits.");
    if (!sql && is("bytes")) say.push("Bytes are written as hex, after \\x.");
    shown.no = !tried.columns.length ? "Your SQL gives no columns to write." : !cols.length ? "Choose at least one column." : sql && !into ? "Type the name of the table that the rows are for." : undefined;
    if (!shown.no) shown.sample = this.#text(plan, part, tried.rows.map(r => pick.map(i => cut(r[i]))), tried.more ? "\u2026 and all others" : "");
    if ((this.plans.get(job)?.id || 0) < id) this.plans.set(job, plan);
    return shown;
  }

  // The first rows as they will be in the file, but for what is long.
  async #sample(job: string, plan: Plan, seen: Seen, part: Part): Promise<string> {
    const { from, wish } = plan, d = from.product === "PostgreSQL" ? postgres : mariadb;
    let rows: Row[] = [];
    if (part.cols.length) {
      const text = `SELECT ${part.cols.map(c => `LEFT(${c.read}, ${CUT + 1})`).join(", ")} FROM ${d.quote(from.at.schema)}.${d.quote(part.name)} LIMIT ${SHOWN}`, name = `${job}/look${plan.id}`;
      const known = seen.rows.get(text);
      if (known) rows = known;
      else try {
        await from.ask({ what: "give", job: name, sql: text });
        for (;;) { const more = await from.ask<Row[]>({ what: "more", job: name }); if (!more.length) break; rows.push(...more); }
        rows = rows.map(r => r.map(cut));
        seen.rows.set(text, rows);
      } finally { from.ask({ what: "given", job: name }).catch(() => { /* gone with the connection */ }); }
    }
    const about = plan.shown.tables.find(t => t.name === part.name)!.rows, more = rows.length < SHOWN ? "" : `\u2026 ${about !== null && about > SHOWN ? `about ${(about - SHOWN).toLocaleString("en")} more` : "and all others"}`;
    return this.#text(plan, part, rows, more);
  }
  #text(plan: Plan, part: Part, rows: Row[], more: string): string {
    const { wish } = plan;
    if (wish.format === "csv") return [...(wish.names ? [this.#names(part, wish)] : []), ...rows.map(r => this.#csv(part, r, wish)), more].filter(Boolean).join("\n");
    if (wish.format === "json") { const o = rows.map(r => this.#json(part, r)); return wish.lines ? [...o, more].filter(Boolean).join("\n") : `[\n${o.map(x => `  ${x}`).join(",\n")}${more && `,\n  ${more}`}\n]`; }
    const my = wish.product !== "PostgreSQL";
    return [...plan.head, "", ...part.first.map(x => `${x};`), ...(rows.length ? [`${part.into}\n${rows.map(r => `  ${this.#sql(part, r, my)}`).join(",\n")};`] : []), ...(more ? [`-- ${more}`] : []), ...part.last.map(x => `${x};`), ...plan.links.map(x => `${x};`), ...plan.foot].join("\n").trim();
  }
  #names(p: Part, w: ExportWish): string { return p.cols.map(c => csvCell(c.name, "text", w.separator, w.nil)).join(w.separator); }
  #csv(p: Part, r: Row, w: ExportWish): string { return r.map((v, i) => csvCell(v, p.cols[i].from, w.separator, w.nil)).join(w.separator); }
  #json(p: Part, r: Row): string { return `{${r.map((v, i) => `${JSON.stringify(p.cols[i].name)}: ${jsonCell(v, p.cols[i].from)}`).join(", ")}}`; }
  #sql(p: Part, r: Row, my: boolean): string { return `(${r.map((v, i) => sqlCell(v, p.cols[i], my)).join(", ")})`; }

  // What a dialog suggests, and whether that is a folder.
  suggested(job: string, id: number): { name: string; folder: boolean } {
    const plan = this.plans.get(job);
    if (!plan || plan.id !== id || plan.shown.no) throw new Error("That is not what was shown. Look at it again.");
    return { name: plan.shown.name, folder: plan.shown.files > 1 };
  }

  // `target` is the file, or the folder to be made. A file that is there is
  // replaced once the new one is whole, as the dialog has asked.
  async run(job: string, id: number, target: string, tell: (table: string, nth: number, rows: number) => void): Promise<ExportAnswer> {
    const { folder } = this.suggested(job, id), plan = this.plans.get(job)!, { from, wish, parts } = plan;
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const me = { stopped: false, from }, count = new Map<string, number>();
    this.jobs.set(job, me);
    const go = <T>(a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return from.ask<T>(a); };
    const d = from.product === "PostgreSQL" ? postgres : mariadb, my = wish.product !== "PostgreSQL";
    const part = `${target}.${process.pid}-${id}.part`;

    async function* rowsOf(p: Part, nth: number): AsyncGenerator<Row[]> {
      let n = 0, at = 0;
      // `held`: the rows a tab has. `mine`: SQL of your own that no tab ran.
      const { own } = p, w = own?.where, held = w && "tab" in w ? w : null, mine = w && !("tab" in w) ? w : null;
      tell(p.name, nth, 0);
      if (held?.all) await go({ what: "again", job, tab: held.tab, id: held.id });
      else if (mine) await go({ what: "own", job, sql: mine.sql });
      else if (!own) await go({ what: "give", job, sql: `SELECT ${p.cols.map(c => c.read).join(", ")} FROM ${d.quote(from.at.schema)}.${d.quote(p.name)}` });
      // The next part is read while this one is written.
      const more = async (): Promise<Row[]> => {
        if (!own) return go<Row[]>({ what: "more", job });
        const rows = await go<Row[]>(held && !held.all ? { what: "keeps", tab: held.tab, id: held.id, sort: held.sort, from: at } : { what: "more", job });
        at += rows.length;
        if (rows.some(r => r.length !== own.width)) throw new Error(`Your SQL gives other columns now.${held ? " Run it again." : " Look at it again."}`);
        return rows.map(r => own.pick.map(i => r[i]));
      };
      let next = more();
      for (;;) {
        const rows = await next;
        if (!rows.length) break;
        next = more();
        next.catch(() => {});                // heard when it is waited for
        yield rows;
        tell(p.name, nth, n += rows.length);
      }
      count.set(p.name, n);
    }
    const text = (p: Part, nth: number): AsyncGenerator<string> => (wish.format === "csv" ? csv(p, nth) : json(p, nth));
    const lineCsv = (p: Part, r: Row) => this.#csv(p, r, wish), lineJson = (p: Part, r: Row) => this.#json(p, r), lineSql = (p: Part, r: Row) => this.#sql(p, r, my), names = (p: Part) => this.#names(p, wish);
    async function* csv(p: Part, nth: number): AsyncGenerator<string> {
      const head = (wish.bom ? "\ufeff" : "") + (wish.names ? `${names(p)}\n` : "");
      if (head) yield head;
      for await (const rows of rowsOf(p, nth)) yield rows.map(r => `${lineCsv(p, r)}\n`).join("");
    }
    async function* json(p: Part, nth: number): AsyncGenerator<string> {
      let first = true;
      if (!wish.lines) yield "[";
      for await (const rows of rowsOf(p, nth)) { yield wish.lines ? rows.map(r => `${lineJson(p, r)}\n`).join("") : `${first ? "\n" : ",\n"}${rows.map(r => `  ${lineJson(p, r)}`).join(",\n")}`; first = false; }
      if (!wish.lines) yield first ? "]\n" : "\n]\n";
    }
    async function* sql(): AsyncGenerator<string> {
      yield `${plan.head.join("\n")}\n`;
      for (const [nth, p] of parts.entries()) {
        if (me.stopped) throw new Error(STOPPED);
        yield `\n-- ${flat(p.name)}\n${p.first.map(x => `${x};\n`).join("")}`;
        if (p.cols.length) for await (const rows of rowsOf(p, nth)) {
          let lines: string[] = [], chars = 0;
          for (const r of rows) {
            const l = lineSql(p, r);
            if (lines.length && (lines.length >= ROWS || chars + l.length > CHARS)) { yield `${p.into}\n${lines.join(",\n")};\n`; lines = []; chars = 0; }
            lines.push(l);
            chars += l.length;
          }
          yield `${p.into}\n${lines.join(",\n")};\n`;
        }
        yield p.last.map(x => `${x};\n`).join("");
      }
      yield `\n${[...plan.links.map(x => `${x};`), ...plan.foot].join("\n")}\n`;
    }
    const write = async (file: string, chunks: AsyncGenerator<string>): Promise<void> => {
      // Named only when it is on the disk, and not when it is on its way there.
      const to = fs.createWriteStream(file, { flags: "wx", flush: true }), source = Readable.from(chunks);
      await (wish.gzip ? pipeline(source, createGzip(), to) : pipeline(source, to));
    };

    try {
      begun(part);
      if (folder) { fs.mkdirSync(part); for (const [nth, p] of parts.entries()) await write(path.join(part, p.file), text(p, nth)); }
      else await write(part, wish.format === "sql" ? sql() : text(parts[0], 0));
      if (me.stopped) throw new Error(STOPPED);
      const bytes = (folder ? parts.map(p => path.join(part, p.file)) : [part]).reduce((n, f) => n + fs.statSync(f).size, 0);
      if (folder && fs.existsSync(target)) throw new Error(`There is something called ${path.basename(target)} already.`);
      fs.renameSync(part, target);
      unfinished.delete(part);
      this.plans.delete(job);
      return { done: { path: target, bytes, tables: parts.map(p => ({ name: p.name, rows: p.cols.length ? count.get(p.name) || 0 : null, file: folder ? p.file : null })) } };
    } catch (err) {
      remove(part);
      if (me.stopped) return { failed: { error: STOPPED } };
      const code = err instanceof Error && "code" in err ? err.code : "";
      return { failed: err instanceof Refusal ? err.said : code === "ENOSPC" ? { error: "The disk is full." } : code === "EACCES" || code === "EROFS" || code === "EPERM" ? { error: "You may not write there.", detail: target } : { error: err instanceof Error ? err.message : String(err) } };
    } finally {
      from.ask({ what: "given", job }).catch(() => { /* gone with the connection */ });
      this.jobs.delete(job);
    }
  }
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.stopped) return;
    j.stopped = true;
    j.from.ask({ what: "halt", job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void { if (!this.jobs.has(job)) { this.plans.delete(job); this.seen.delete(job); } }
}
