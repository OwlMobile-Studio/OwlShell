// A CSV or JSON file into a table that is there, or a new one. It runs in the app itself: the file is
// read here a part at a time, and the process of the connection writes the rows.
// All of it is one transaction, so a row that does not fit leaves nothing behind.
import fs from "node:fs";
import path from "node:path";
import { pipeline, Readable } from "node:stream";
import { pipeline as piped } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import type { DbObject, ImportAnswer, ImportPlan, ImportWish, LeftOut, TableBlank } from "../types/db.ts";
import { classOf, engineOf, passNumbers, type Class } from "./carry.ts";
import type { Side } from "./copy.ts";
import { Csv, Letters, encodingOf, firstRows, lineOf, nilOf, separatorOf, type CsvRow, type Encoding } from "./csv.ts";
import { mariadbDdl, postgresDdl, type Table } from "./ddl.ts";
import { begun, remove } from "./export.ts";
import { Seen, classFor, isName, namesFor, tableFor } from "./guess.ts";
import { Json, shown as inText, told, type Fields } from "./json.ts";
import type { Ask, Facts } from "./link.ts";
import type { Step } from "./move.ts";
import { GONE, Refusal } from "./process.ts";
import { mariadb, postgres } from "./sql.ts";

interface File { path: string; bytes: number; changed: number; zip: boolean; head: Buffer; whole: boolean; json?: Names; reading?: Promise<Names> | true; scan?: Scan }     // `head`: how it begins, unpacked
// Of a JSON file, which was read whole for it: every name, and how many rows have it.
interface Names { encoding: Encoding; names: Map<string, number>; rows: number; first: Fields[] }
// All values of the file, looked at once for each way to read it. `no`: what is wrong with a row.
interface Scan { as: string; got: Promise<{ seen: Seen[]; rows: number; no?: string }> }
interface Plan { id: number; steps: Step[]; to: Side; file: File; shown: ImportPlan; into: string; each: string[]; pick: { at: number; cls: Class }[]; width: number; last: string[]; there: Clash | null; loose: boolean }     // `loose`: rows that do not fit are left out
// The lines of what was left out. The rows themselves are still in the file.
interface Out { file: File; read: Read; width: number; lines: number[] }
// What to do with a key that is there. `after` the values, with a counter of such rows.
interface Clash { how: "skip" | "update"; after: string; keys: { name: string; at: number }[]; others: string }
export const STOPPED = "Stopped.";
const LISTED = 100, WHY = 300;       // of the rows that were left out
const FIELDS = 1000, HEAD = 1024 * 1024, SHOWN = 3, CUT = 60, PART = { rows: 1000, chars: 2 * 1024 * 1024 };
export const said = (err: unknown): { error: string; detail?: string } => (err instanceof Refusal ? { error: err.said.error, ...(err.said.detail ? { detail: err.said.detail } : {}) } : { error: err instanceof Error ? err.message : String(err) });
const cut = (v: string | null): string | null => (v !== null && v.length > CUT ? `${v.slice(0, CUT)}\u2026` : v);

// ---- one value -----------------------------------------------------------------
type Read = ImportPlan["read"];
const TEXT = new Set<Class>(["text", "bytes", "other"]), WHEN = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d)?)(\.\d+)?\s*(Z|[+-]\d\d(?::?\d\d)?)$/i;
// In the words that the server takes. What does not fit is left for it to refuse.
export function worded(v: string | null, c: Class, my: boolean): string | null {
  // Many programs put quotes around everything, and an empty text is no number.
  if (v === null || (v === "" && !TEXT.has(c))) return null;
  if (!my) return v;
  if (c === "bytes") return /^\\x([0-9a-f]{2})*$/i.test(v) ? v.slice(2) : Buffer.from(v).toString("hex");
  if (c === "bool") return /^(true|t)$/i.test(v) ? "1" : /^(false|f)$/i.test(v) ? "0" : v;
  if (c === "bit" && /^(true|false)$/i.test(v)) return /^t/i.test(v) ? "1" : "0";
  // The most that a float takes is written a hair above it by others.
  if (c === "real" && v.trim() && Number.isFinite(Math.fround(Number(v)))) return String(Math.fround(Number(v)));
  if (c === "stamptz" || c === "stamp") {
    const m = WHEN.exec(v), at = m && new Date(`${m[1]}T${m[2]}${m[4].toUpperCase() === "Z" ? "Z" : `${m[4].slice(0, 3)}:${m[4].replace(":", "").slice(3) || "00"}`}`);
    if (at && !Number.isNaN(at.getTime())) return `${at.toISOString().slice(0, 19).replace("T", " ")}${m![3] || ""}`;
  }
  return v;
}
// MariaDB and MySQL take a clash in any unique column for one, and would then
// change a row with another key. This is what no such key can hold, so that they
// refuse it. NULL would make an id that numbers itself 0.
const OTHER = "a row with another key";
const COUNT = { my: "(@owl_there := @owl_there + 1) > 0", pg: "set_config('owl.there', (current_setting('owl.there')::bigint + 1)::text, true) <> ''" };
const bare = (n: string): string => n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Which row it was, after the savepoint owl_import. Half of them at a time, over
// what fitted before, as a row can be refused for one that came ahead of it.
export async function blame<T>(all: T[], put: (rows: T[]) => Promise<void>, also: (sql: string) => Promise<unknown>): Promise<{ at: number; why: unknown } | null> {
  let from = 0, to = all.length;
  try {
    await also("ROLLBACK TO SAVEPOINT owl_import");
    while (to - from > 1) {
      const mid = (from + to) >> 1;
      let fits = true;
      try { await put(all.slice(from, mid)); } catch { fits = false; }
      await also(fits ? "SAVEPOINT owl_import" : "ROLLBACK TO SAVEPOINT owl_import");
      if (fits) from = mid; else to = mid;
    }
    try { await put([all[from]]); } catch (why) { return { at: from, why }; }
  } catch { /* the transaction is over, or the connection: the first error says it */ }
  return null;
}

export class Importer {
  files = new Map<string, File>();
  plans = new Map<string, Plan>();
  jobs = new Map<string, { stopped: boolean; ending: boolean; to: Side }>();
  outs = new Map<string, Out>();
  made = 0;

  // `file` was chosen in a dialog of this side, never named by the window.
  async choose(job: string, file: string): Promise<{ file: string; bytes: number }> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    if (/\.sql(\.gz)?$/i.test(file)) throw new Error(`${path.basename(file)} has SQL in it. Use "Import SQL file\u2026" in the menu of the database.`);
    if (/\.(dump|xlsx?|ods)(\.gz)?$/i.test(file)) throw new Error(`${path.basename(file)} is not a CSV or JSON file. OwlShell can only import those into a table.`);
    const s = await fs.promises.stat(file);
    if (!s.isFile()) throw new Error("That is not a file.");
    const first = await take(fs.createReadStream(file, { end: 1 }), 2), zip = first.head[0] === 0x1f && first.head[1] === 0x8b;
    const { head, whole } = await take(open(file, zip), HEAD);
    const f: File = { path: file, bytes: s.size, changed: s.mtimeMs, zip, head, whole };
    if (/\.(json|jsonl|ndjson)(\.gz)?$/i.test(file) || (!/\.(csv|tsv)(\.gz)?$/i.test(file) && /^(\ufeff)?\s*[[{]/.test(head.subarray(0, 1000).toString()))) f.reading = true;
    this.files.set(job, f);
    this.plans.delete(job);
    this.outs.delete(job);
    return { file: path.basename(file), bytes: s.size };
  }

  async plan(job: string, to: Side, wish: ImportWish): Promise<ImportPlan> {
    const id = ++this.made, file = this.files.get(job), my = to.product !== "PostgreSQL", d = my ? mariadb : postgres;
    if (!file) throw new Error("Choose a file first.");
    // Once, and not before there is something on screen that says so.
    if (file.reading) file.json = await (file.reading = file.reading === true ? namesIn(file, () => this.files.get(job) !== file) : file.reading);

    // ---- how the file is written
    const { json } = file, encoding: Encoding = json ? json.encoding : wish.encoding || encodingOf(file.head, file.whole), letters = new Letters(encoding), text = json ? "" : letters.read(file.head) + (file.whole ? letters.end() : "");
    const separator = wish.separator || separatorOf(text, file.whole), nil = wish.nil ?? nilOf(firstRows(text, file.whole, separator, "")), all = json && [...json.names.keys()];
    const rows: CsvRow[] = all ? [{ line: 0, cells: all, blank: false }, ...json.first.map((r, i) => ({ line: i + 1, blank: false, cells: all.map(n => inText(r.get(n) ?? "null")) }))] : firstRows(text, file.whole, separator, nil), width = rows[0]?.cells.length || 0;
    const some = rows.filter(r => !(r.blank && width > 1)), head = some[0]?.cells || [];

    // ---- where it goes
    const { fresh } = wish, loose = wish.bad === "skip", name = (fresh ? wish.table ?? tableFor(path.basename(file.path)) : wish.table ?? "").trim();
    const made = fresh && await this.#fresh(job, to, file, fresh, name, { separator, nil, encoding, names: json ? true : wish.names ?? (head.some(Boolean) && head.every(isName) && new Set(head.filter(Boolean)).size === head.filter(Boolean).length) }, some, width, loose);
    const table = made ? made.table : await to.ask<Table>({ what: "structure", schema: to.at.schema, table: name }), facts = made ? { atomic: true } : await to.ask<Facts>({ what: "facts", schema: to.at.schema, table: name });
    if (!made && !table.columns.length) throw new Error(`There is no table called "${name}" that you may read.`);
    const open = table.columns.filter(c => !c.fixed), known = new Map(open.map(c => [bare(c.name), c.name]));
    // Names in the first row, when one is a column's, or when none could be a value of a number.
    const names = made ? made.names : json ? true : wish.names ?? (head.some(c => c !== null && known.has(bare(c))) || (some.length > 1 && head.every(c => !!c && !/^[\d.,+-]+$/.test(c)) && some[1].cells.some(c => !!c && /^[\d.,+-]+$/.test(c))));
    const used = new Set<string>(), first = (n: string | undefined) => (n === undefined || used.has(n) ? null : (used.add(n), n));
    const guess = names ? head.map(c => first(known.get(bare(c || "")))) : head.map((_c, i) => first(open[i]?.name));
    const map = made ? made.map : wish.map && wish.map.length === width ? wish.map.map(n => (open.some(c => c.name === n) ? n : null)) : guess, body = names ? some.slice(1) : some;

    const keys = table.columns.filter(c => c.key).map(c => c.name);
    const shown: ImportPlan = { id, file: path.basename(file.path), bytes: file.bytes, read: { separator, nil, names, encoding }, ...(json ? { json: { rows: json.rows } } : {}), keys: made ? [] : keys, into: name, ...(made ? { fresh: made.shown } : {}), sql: "", say: [], atomic: facts.atomic,
      columns: head.map((c, i) => ({ name: names ? c || `column ${i + 1}` : `column ${i + 1}`, into: map[i], sample: body.slice(0, SHOWN).map(r => cut(r.cells[i] ?? null)) })),
      table: table.columns.map(c => ({ name: c.name, type: c.type, fixed: !!c.fixed, needed: !c.nullable && !c.default && !c.auto && !c.fixed })) };
    const into = map.filter(n => n !== null), twice = into.find((n, i) => into.indexOf(n) !== i), needs = shown.table.filter(c => c.needed && !into.includes(c.name)).map(c => c.name);
    const odd = body.find(r => r.cells.length !== width);
    shown.no = to.readOnly ? "This group is read-only." : table.view ? "Rows cannot be imported into a view." : json && !json.rows ? "The file has no rows." : !width ? (json ? "The rows of the file are empty." : file.bytes ? "The first line is too long to read." : "The file is empty.") : !body.length ? "The file has no rows below the names."
      : odd && !(loose && facts.atomic) ? wrong(odd, width) : made?.no ? made.no : twice !== undefined ? `Two columns of the file go to ${twice}.` : !into.length ? "Choose where at least one column goes." : needs.length ? `${needs.join(", ")} ${needs.length === 1 ? "needs" : "need"} a value, and nothing in the file goes there.` : undefined;

    // There may be no name yet to make SQL of. What was shown before must not run either.
    if (made && shown.no) {
      if (this.files.get(job) === file && (this.plans.get(job)?.id || 0) < id) this.plans.delete(job);
      return shown;
    }
    const pick = map.flatMap((n, at) => { const c = table.columns.find(x => x.name === n); return c ? [{ at, c, cls: made ? classFor(c.type, to.product) : classOf(engineOf(to.product), c.type) }] : []; }), is = (c: Class) => pick.some(p => p.cls === c), at = `${d.quote(to.at.schema)}.${d.quote(name)}`;
    const plan: Plan = { id, steps: made?.steps || [], to, file, shown, width, there: null, loose: loose && facts.atomic, pick: pick.map(({ at: i, cls }) => ({ at: i, cls })),
      into: `INSERT INTO ${at} (${pick.map(p => d.quote(p.c.name)).join(", ")})${my ? "" : " OVERRIDING SYSTEM VALUE"}`,
      each: pick.map(({ cls }) => (!my ? "?" : cls === "bytes" ? "UNHEX(?)" : cls === "shape" ? "ST_GeomFromText(?)" : cls === "vector" ? (to.product === "MySQL" ? "STRING_TO_VECTOR(?)" : "VEC_FromText(?)") : cls === "bit" ? "CAST(? AS UNSIGNED)" : "?")),
      // The next number comes after those that came with the file.
      last: my ? [] : pick.filter(p => p.c.auto || /^nextval\(/i.test(p.c.default)).map(p => passNumbers(to.at.schema, name, p.c.name)) };
    let after = "";
    if (!made && wish.there !== "stop" && !shown.no) {
      const how = wish.there, put = pick.filter(p => !p.c.key), q = d.quote, lacks = keys.filter(k => !into.includes(k)), others = table.indexes.filter(i => i.unique && !i.key).map(i => i.shown).join("; ");
      if (!keys.length) shown.no = "This table has no primary key, so there is no telling which rows are there already.";
      else if (lacks.length) shown.no = `To know which rows are there already, something in the file has to go to ${lacks.join(", ")}, the primary key.`;
      else if (how === "update" && !put.length) shown.no = "Only the primary key comes from the file, so there is nothing to update.";
      else {
        const make = (count: boolean): string => {
          if (!my) return ` ON CONFLICT (${keys.map(q).join(", ")}) DO ${how === "skip" ? "NOTHING" : `UPDATE SET ${put.map(p => `${q(p.c.name)} = EXCLUDED.${q(p.c.name)}`).join(", ")}${count ? ` WHERE ${COUNT.pg}` : ""}`}`;
          const k = pick.filter(p => p.c.key), g = k.find(p => !p.c.auto && p.cls !== "stamptz") || k[0], held = q(g.c.name), same = k.map(p => `${q(p.c.name)} <=> VALUES(${q(p.c.name)})`).join(" AND ");
          return ` ON DUPLICATE KEY UPDATE ${[`${held} = IF(${same}${count ? ` AND ${COUNT.my}` : ""}, ${held}, ${g.c.auto || g.cls === "stamptz" ? `'${OTHER}'` : "NULL"})`, ...(how === "skip" ? [] : put.map(p => `${q(p.c.name)} = VALUES(${q(p.c.name)})`))].join(", ")}`;
        };
        after = make(false);
        plan.there = { how, after: make(true), others, keys: keys.map(name => ({ name, at: pick.find(p => p.c.name === name)!.at })) };
        if (my || how === "update") shown.say.push("OwlShell adds a counter to this SQL, to tell you how many rows were there.");
        if (others) shown.say.push(`A value that has to be unique in another column, and is there in another row, ${plan.loose ? "is left out" : "still stops it"}: ${others}.`);
        shown.say.push(`If the file has the same ${keys.join(", ")} twice, the ${how === "skip" ? "first" : "last"} one counts.`);
      }
    }
    if (!shown.no) shown.sql = `${plan.steps.map(s => `${s.sql};\n\n`).join("")}${plan.into} VALUES \u2026${after}`;
    const out = shown.columns.filter(c => c.into === null).map(c => c.name), rest = shown.table.filter(c => !c.fixed && !into.includes(c.name)).map(c => c.name);
    if (out.length) shown.say.push(`Not imported: ${out.join(", ")}.`);
    if (rest.length) shown.say.push(`Not in the file, so they get their default or NULL: ${rest.join(", ")}.`);
    const partly = json ? shown.columns.filter(c => c.into !== null && json.names.get(c.name)! < json.rows).map(c => c.name) : [];
    if (partly.length) shown.say.push(`Not in every row, and NULL where it is missing: ${partly.join(", ")}.`);
    if (made && !shown.no) {
      if (!keys.length) shown.say.push("Without a primary key the rows cannot be told apart, so you will not be able to edit them here.");
      if (made.blanks.length) shown.say.push(`An empty text becomes NULL in ${made.blanks.join(", ")}.`);
      if (is("json") && to.product === "MySQL") shown.say.push("MySQL keeps the numbers in json as doubles, so long ones can lose digits.");
    }
    if (made?.gaps && !shown.no) shown.say.push(`${made.gaps.toLocaleString("en")} row${made.gaps === 1 ? " has" : "s have"} no ${keys[0]}, and ${made.gaps === 1 ? "is" : "are"} left out.`);
    if (plan.loose && odd) shown.say.push(`${wrong(odd, width)} It is left out, as any other like it.`);
    if (plan.loose && table.columns.some(c => c.fk?.table === name)) shown.say.push("A row that refers to one much further on in the file can be left out too.");
    if (is("stamptz") || (my && is("stamp"))) shown.say.push("Times are taken as UTC, unless the file says another time zone.");
    if (this.files.get(job) === file && (this.plans.get(job)?.id || 0) < id) this.plans.set(job, plan);
    return shown;
  }

  // A table for the file, made of what is in all of its rows and of what you changed.
  async #fresh(job: string, to: Side, file: File, want: NonNullable<ImportWish["fresh"]>, name: string, read: Read, some: CsvRow[], width: number, loose: boolean) {
    const my = to.product !== "PostgreSQL", { json } = file, head = some[0]?.cells || [], body = read.names ? some.slice(1) : some, named = read.names ? head : head.map(() => null);
    const [objects, blank] = await Promise.all([to.ask<DbObject[]>({ what: "objects", schema: to.at.schema }), to.ask<TableBlank>({ what: "blank", schema: to.at.schema })]);
    const id = named.findIndex(n => !!n && bare(n) === "id"), as = JSON.stringify([read, loose]);
    let all: Awaited<Scan["got"]> | null = null;
    // What is wrong at its beginning is said without reading all of it.
    if (width && body.length && (loose || !body.some(r => r.cells.length !== width))) {
      if (file.scan?.as !== as) {
        const scan: Scan = file.scan = { as, got: look(file, read, width, id, loose, () => this.files.get(job) !== file || file.scan !== scan) };
        scan.got.catch(() => { if (file.scan === scan) delete file.scan; });
      }
      all = await file.scan.got;
    }
    const mine = want.columns?.length === width ? want.columns : null, names = namesFor(named), isOut = (i: number) => !!mine?.[i].out;
    const key = want.key === "guess" ? (all && id >= 0 && !isOut(id) && all.seen[id].tells() ? id : null) : want.key !== null && want.key >= 0 && want.key < width && !isOut(want.key) ? want.key : null;
    const columns = names.map((n, i) => ({ name: (mine?.[i].name ?? n).trim(), type: (mine?.[i].type ?? all?.seen[i].type(to.product, i === key, blank.types) ?? "text").trim() }));
    const used = columns.flatMap((c, i) => (isOut(i) ? [] : [{ ...c, i }])), same = (n: string) => (my ? n.toLowerCase() : n), twice = used.find((c, k) => used.findIndex(x => same(x.name) === same(c.name)) < k);
    const long = [name, ...used.map(c => c.name)].find(n => (my ? [...n].length > 64 : Buffer.byteLength(n) > 63)), nameless = used.find(c => !c.name), untyped = used.find(c => !c.type), there = objects.find(o => o.name === name);
    const seen = key === null || !all ? null : all.seen[key], gaps = seen ? seen.nulls + (TEXT.has(classFor(columns[key!].type, to.product)) ? 0 : seen.empties) : 0;
    let no = all?.no || (!name ? "Give the table a name." : there ? `There is already a ${there.kind} called ${name}. Choose another name.` : !used.length ? "Choose at least one column." : nameless ? `Column ${nameless.i + 1} needs a name.` : untyped ? `${untyped.name} needs a type.`
      : twice ? `Two columns are called ${twice.name}.` : long ? `"${long}" is too long for a name.` : gaps && !loose ? `${columns[key!].name} is empty in ${gaps.toLocaleString("en")} row${gaps === 1 ? "" : "s"}, so it cannot be the primary key.` : undefined);
    const steps: Step[] = [], ddl = my ? mariadbDdl : postgresDdl;
    if (!no && all) {
      try {
        const [sql] = ddl.table(to.at, { what: "table", was: null, name, columns: used.map(c => ({ name: c.name, key: c.i === key, auto: false, nullable: c.i !== key, default: "", refers: null,
          // Or a and A would be the same key.
          type: my && c.i === key && /^((var)?char|(tiny|medium|long)?text)\b(?!.*\b(collate|character|charset)\b)/i.test(c.type) ? `${c.type} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin` : c.type })) });
        // Said, as a server can have another engine for new tables, which takes no rows back.
        steps.push({ sql: `${sql}${my ? " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4" : ""}`, undo: ddl.dropTable(to.at, name)[0] });
      } catch (err) { no = said(err).error; }
    }
    const table: Table = { view: false, types: [], methods: [], indexes: [], columns: used.map(c => ({ name: c.name, type: c.type, nullable: c.i !== key, default: "", key: c.i === key })) };
    const blanks = no || !all ? [] : used.filter(c => { const k = classFor(c.type, to.product); return all.seen[c.i].empties && !TEXT.has(k) && !(json && k === "json"); }).map(c => c.name);
    return { table, gaps, blanks, names: read.names, map: columns.map((c, i) => (isOut(i) ? null : c.name)), steps, no, shown: { columns, key, types: blank.types, rows: json ? json.rows : all && !all.no ? all.rows : null } };
  }

  // `tell` hears how many rows are in, how much of the file was read, up to 1, and how many were left out.
  async run(job: string, id: number, tell: (rows: number, part: number, out: number) => void): Promise<ImportAnswer> {
    const plan = this.plans.get(job);
    if (!plan || plan.id !== id || plan.shown.no) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const { to, file, shown } = plan, me = { stopped: false, ending: false, to }, { atomic } = shown;
    const now = await fs.promises.stat(file.path);
    if (now.size !== file.bytes || now.mtimeMs !== file.changed) throw new Error("The file has changed since it was read. Choose it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    this.jobs.set(job, me);
    this.plans.delete(job);
    const go = <T>(a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return to.ask<T>(a); };
    const also = (...sql: string[]) => go<null>({ what: "also", job, sql });
    const { there } = plan, my = to.product !== "PostgreSQL";
    let added = 0;
    const send = (rows: CsvRow[]) => go<number>({ what: "put", job, into: plan.into, each: plan.each, free: false, ...(there ? { after: there.after } : {}), rows: rows.map(r => plan.pick.map(p => worded(file.json ? told(r.cells[p.at], p.cls) : r.cells[p.at], p.cls, my))) });
    const put = async (rows: CsvRow[]): Promise<number> => {
      if (there && !my && there.how === "update") return twice(rows);
      const n = await send(rows);
      if (there) return n;
      if (n !== rows.length) throw new Error(`${to.product} took ${n} of ${rows.length} rows.`);
      return n;
    };
    // PostgreSQL does not update a row twice in one statement, so the same key
    // twice in the file goes in two.
    const twice = async (rows: CsvRow[]): Promise<number> => {
      await also("SAVEPOINT owl_twice");
      let n: number;
      try { n = await send(rows); } catch (err) {
        if (rows.length < 2 || !(err instanceof Refusal && /\b21000\b/.test(err.said.detail || ""))) throw err;
        await also("ROLLBACK TO SAVEPOINT owl_twice");
        const half = rows.length >> 1;
        n = await twice(rows.slice(0, half)) + await twice(rows.slice(half));
      }
      await also("RELEASE SAVEPOINT owl_twice");
      return n;
    };
    // In words, when it is the guard that refused it.
    const plainly = (err: unknown, rows: CsvRow[]): unknown => (there && err instanceof Refusal && (err.said.error.includes(OTHER) || (my && /ER_BAD_NULL_ERROR/.test(err.said.detail || "") && there.keys.some(k => err.said.error.includes(`'${k.name}'`)) && !rows.some(r => there.keys.some(k => r.cells[k.at] === null))))
      ? new Error(`There is a row with another ${there.keys.map(k => k.name).join(", ")} that has the same value where each has to be unique: ${there.others}.`) : err);
    let rows = 0, sure = true, began = false, line: number | undefined, tried = 0;
    const find = async (all: CsvRow[], err: unknown): Promise<unknown> => {
      const it = await blame(all, async some => { await put(some); }, also);
      if (!it || me.stopped) return err;
      line = all[it.at].line;
      return plainly(it.why, [all[it.at]]);
    };
    // ---- what does not fit is left out
    const { loose } = plan, lines: number[] = [], first: LeftOut["first"] = [], counts = there && my;
    type Bad = { row: CsvRow; err: unknown; link: boolean };
    // Halves of what was refused, until it is one row. What a variable of MariaDB
    // and MySQL counted is not taken back with the rows, so that is done here.
    const fit = async (some: CsvRow[]): Promise<Bad[]> => {
      await also("SAVEPOINT owl_import", ...(counts ? ["SET @owl_sure = @owl_there"] : []));
      let n: number;
      try { n = await put(some); } catch (err) {
        if (me.stopped || !(err instanceof Refusal) || !err.said.row) throw err;
        await also("ROLLBACK TO SAVEPOINT owl_import", "RELEASE SAVEPOINT owl_import", ...(counts ? ["SET @owl_there = @owl_sure"] : []));
        if (some.length === 1) return [{ row: some[0], err, link: err.said.row === "link" }];
        const half = some.length >> 1, one = await fit(some.slice(0, half));
        return [...one, ...await fit(some.slice(half))];
      }
      added += n;
      await also("RELEASE SAVEPOINT owl_import");
      return [];
    };
    const leave = (line: number, why: unknown) => { lines.push(line); if (first.length < LISTED) { const { error } = said(why); first.push({ line, why: error.length > WHY ? `${error.slice(0, WHY)}\u2026` : error }); } };
    const most = async (part: CsvRow[]): Promise<number> => {
      const whole = part.filter(r => r.cells.length === plan.width);
      let bad = whole.length ? await fit(whole) : [];
      // In one statement a row may refer to a later one, and by itself it was too early. Not where
      // the order says which of two rows counts.
      for (let was = whole.length; !there;) {
        const links = bad.filter(b => b.link);
        if (!links.length || links.length >= was) break;
        was = links.length;
        bad = [...bad.filter(b => !b.link), ...await fit(links.map(b => b.row))];
      }
      const why = new Map(bad.map(b => [b.row, plainly(b.err, [b.row])]));
      for (const r of part) if (r.cells.length !== plan.width) leave(r.line, new Error(`It has ${r.cells.length} value${r.cells.length === 1 ? "" : "s"}, and the first line has ${plan.width}.`)); else if (why.has(r)) leave(r.line, why.get(r));
      return whole.length - bad.length;
    };
    const src = fs.createReadStream(file.path), part = () => (file.bytes ? Math.min(1, src.bytesRead / file.bytes) : 1);
    try {
      await go({ what: "take", job, steps: plan.steps });
      began = true;
      if (there) await also(my ? "SET @owl_there = 0" : "SELECT set_config('owl.there', '0', true)");
      tell(0, 0, 0);
      if (loose) for await (const some of parts(file, shown.read, plan.width, src, true)) { rows += await most(some); tell(rows, part(), lines.length); }
      else for await (const some of parts(file, shown.read, plan.width, src)) {
        if (atomic) await also("SAVEPOINT owl_import");
        tried = some[some.length - 1].line;
        try { added += await put(some); } catch (err) { throw atomic && !me.stopped ? await find(some, err) : plainly(err, some); }
        if (atomic) await also("RELEASE SAVEPOINT owl_import");
        tell(rows += some.length, part(), 0);
      }
      if (lines.length && !rows) throw new Error(`None of the rows fits. ${file.json ? "Row" : "Line"} ${first[0].line.toLocaleString("en")}: ${first[0].why}`);
      if (rows) for (const sql of plan.last) await also(sql);
      // Those that were there. PostgreSQL says itself how many it did not skip.
      const [[was]] = !there || (!my && there.how === "skip") ? [[String(rows - added)]] : await go<(string | null)[][]>({ what: "look", job, sql: my ? "SELECT CAST(@owl_there AS CHAR)" : "SELECT current_setting('owl.there')" }), n = Number(was);
      if (me.stopped) throw new Error(STOPPED);
      me.ending = true;
      sure = false;
      const kept = await to.ask<{ unsure: string } | null>({ what: "keep", job }).catch(err => { if (!(err instanceof Refusal && err.said === GONE)) sure = true; throw err; });
      if (kept) return { unsure: kept.unsure };
      if (lines.length) this.outs.set(job, { file, read: shown.read, width: plan.width, lines });
      return { done: { ...(!there ? { rows } : there.how === "skip" ? { rows: rows - n, skipped: n } : { rows: rows - n, updated: n }), ...(lines.length ? { out: { count: lines.length, first } } : {}) } };
    } catch (err) {
      if (!sure) return { unsure: said(err).error };
      // Gone with the connection, all of it is taken back too, but for a new table of MariaDB and MySQL.
      const left = await to.ask<string[] | null>({ what: "undo", job }).catch(() => (my && began ? plan.steps.map(s => s.undo!) : []));
      return { failed: { ...(me.stopped ? { error: STOPPED } : said(err)), ...(line !== undefined && !me.stopped ? { line } : {}) }, ...(began && !atomic && tried ? { partly: tried } : {}), ...(left?.length ? { left } : {}) };
    } finally {
      src.destroy();
      this.jobs.delete(job);
    }
  }
  // ---- the rows that were left out, in a file like the one they came from
  outName(job: string): string {
    const o = this.#out(job);
    return `${path.basename(o.file.path).replace(/\.gz$/i, "").replace(/(.)\.\w+$/, "$1")}_left_out.${o.file.json ? "json" : o.read.separator === "\t" ? "tsv" : "csv"}`;
  }
  #out(job: string): Out { const o = this.outs.get(job); if (!o) throw new Error("There are no rows that were left out."); return o; }
  async saveOut(job: string, target: string): Promise<{ path: string; bytes: number }> {
    const { file, read, width, lines } = this.#out(job), now = await fs.promises.stat(file.path).catch(() => null), there = await fs.promises.stat(target).catch(() => null);
    if (!now || now.size !== file.bytes || now.mtimeMs !== file.changed) throw new Error("The file has changed since it was imported, so OwlShell cannot find those rows in it any more.");
    if (there && there.ino === now.ino && there.dev === now.dev) throw new Error("That is the file that the rows come from. Choose another name.");
    const part = `${target}.${process.pid}-${++this.made}.part`, src = fs.createReadStream(file.path), names = file.json ? [...file.json.names.keys()] : [];
    async function* text(): AsyncGenerator<string> {
      let at = 0;
      if (file.json) yield "[";
      else if (read.names) for await (const some of parts(file, { ...read, names: false }, width, fs.createReadStream(file.path), true)) { yield `${lineOf(some[0].cells, read.separator, read.nil)}\n`; break; }
      for await (const some of parts(file, read, width, src, true)) {
        let out = "";
        for (const r of some) {
          if (r.line !== lines[at]) continue;
          out += file.json ? `${at ? "," : ""}\n${`{${r.cells.flatMap((v, i) => (v === null ? [] : [`${JSON.stringify(names[i])}: ${v}`])).join(", ")}}`}` : `${lineOf(r.cells, read.separator, read.nil)}\n`;
          at++;
        }
        if (out) yield out;
        if (at === lines.length) break;
      }
      if (at !== lines.length) throw new Error("OwlShell could not find all of those rows in the file again.");
      if (file.json) yield "\n]\n";
    }
    try {
      begun(part);
      await piped(Readable.from(text()), fs.createWriteStream(part, { flags: "wx", flush: true }));
      const { size } = await fs.promises.stat(part);
      await fs.promises.rename(part, target);
      return { path: target, bytes: size };
    } finally { src.destroy(); remove(part); }
  }

  // Too late once it is being kept.
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.ending || j.stopped) return;
    j.stopped = true;
    j.to.ask({ what: "halt", job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void { if (!this.jobs.has(job)) { this.files.delete(job); this.plans.delete(job); this.outs.delete(job); } }
}

export const wrong = (r: CsvRow, width: number): string => `Line ${r.line} has ${r.cells.length} value${r.cells.length === 1 ? "" : "s"}, and the first line has ${width}. Perhaps another separator is right.`;
export function open(file: string, zip: boolean, from: fs.ReadStream = fs.createReadStream(file)): Readable {
  // What goes wrong is heard by whoever reads the end of it.
  return zip ? pipeline(from, createGunzip({ chunkSize: 256 * 1024 }), () => {}) : from;
}
export async function take(from: Readable, most: number): Promise<{ head: Buffer; whole: boolean }> {
  const all: Buffer[] = [];
  let size = 0, whole = true;
  for await (const b of from as AsyncIterable<Buffer>) { all.push(b); if ((size += b.length) > most) { whole = false; break; } }
  return { head: Buffer.concat(all).subarray(0, most), whole };
}
async function* objects(f: Pick<File, "path" | "zip">, encoding: Encoding, src: fs.ReadStream): AsyncGenerator<Fields[]> {
  const letters = new Letters(encoding), json = new Json();
  const text = (get: () => string): string => { try { return get(); } catch { throw new Error("The file has letters that are not UTF-8."); } };
  for await (const b of open(f.path, f.zip, src) as AsyncIterable<Buffer>) yield json.read(text(() => letters.read(b)));
  yield json.read(text(() => letters.end()));
  json.end();
}
async function namesIn(f: File, over: () => boolean): Promise<Names> {
  const encoding: Encoding = f.head[0] === 0xff && f.head[1] === 0xfe ? "utf16" : "utf8", src = fs.createReadStream(f.path, { highWaterMark: 256 * 1024 }), out: Names = { encoding, names: new Map(), rows: 0, first: [] };
  try {
    for await (const rows of objects(f, encoding, src)) {
      if (over()) throw new Error(STOPPED);
      for (const r of rows) {
        if (out.rows++ < SHOWN) out.first.push(r);
        for (const n of r.keys()) out.names.set(n, (out.names.get(n) || 0) + 1);
        if (out.names.size > FIELDS) throw new Error(`The rows have more than ${FIELDS.toLocaleString("en")} different names in them, which is too many for a table.`);
      }
    }
  } finally { src.destroy(); }
  return out;
}
// Every value of the file, for the types of a new table. `id`: the column that may tell the rows apart.
async function look(file: File, read: Read, width: number, id: number, loose: boolean, over: () => boolean): Promise<Awaited<Scan["got"]>> {
  const seen = Array.from({ length: width }, (_, i) => new Seen(!!file.json, i === id)), src = fs.createReadStream(file.path, { highWaterMark: 256 * 1024 });
  let rows = 0;
  try {
    for await (const part of parts(file, read, width, src, loose)) {
      if (over()) throw new Error(STOPPED);
      for (const r of part) if (r.cells.length === width) for (let i = 0; i < width; i++) seen[i].add(r.cells[i]);
      rows += part.length;
    }
    return { seen, rows };
  } catch (err) {
    if (over()) throw new Error(STOPPED);
    return { seen, rows, no: said(err).error };
  } finally { src.destroy(); }
}
// The rows of the file, some at a time. `loose`: with those that have more or fewer values.
export async function* parts(file: Pick<File, "path" | "zip" | "json">, read: Read, width: number, src: fs.ReadStream, loose = false): AsyncGenerator<CsvRow[]> {
  const letters = new Letters(read.encoding), csv = new Csv(read.separator, read.nil);
  let out: CsvRow[] = [], chars = 0, names = read.names;
  const add = function* (rows: CsvRow[]): Generator<CsvRow[]> {
    for (const r of rows) {
      if (r.blank && width > 1) continue;
      if (names) { names = false; continue; }
      if (r.cells.length !== width && !loose) throw new Error(wrong(r, width));
      out.push(r);
      for (const v of r.cells) chars += v?.length || 0;
      if (out.length >= PART.rows || chars >= PART.chars) { yield out; out = []; chars = 0; }
    }
  };
  if (file.json) {
    const all = [...file.json.names.keys()];
    let n = 0;
    names = false;
    for await (const some of objects(file, read.encoding, src)) yield* add(some.map(r => ({ line: ++n, blank: false, cells: all.map(k => r.get(k) ?? null) })));
    if (out.length) yield out;
    return;
  }
  for await (const b of open(file.path, file.zip, src) as AsyncIterable<Buffer>) yield* add(csv.read(letters.read(b)));
  yield* add([...csv.read(letters.end()), ...csv.end()]);
  if (out.length) yield out;
}
