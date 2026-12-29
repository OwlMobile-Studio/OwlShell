// Copying tables, from one database to any other. It runs in the app itself,
// between the processes of both connections, so the two servers never have to
// reach each other. What is shown before is made once and kept, and that runs.
import type { Backup, CopyAnswer, CopyPlan, CopyTable, CopyWish, DatabasePlan, DbObject, SchemaAt, Structure, TableBlank } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { carry, makeTable, passNumbers, type End } from "./carry.ts";
import { mariadbDdl, postgresDdl, type Table } from "./ddl.ts";
import type { Ask, Facts } from "./link.ts";
import type { Step } from "./move.ts";
import { GONE, Refusal } from "./process.ts";
import { backupName } from "./shape.ts";
import { mariadb, postgres } from "./sql.ts";

export interface Side { at: SchemaAt; product: SqlProduct; readOnly: boolean; ask: <T>(a: Ask) => Promise<T>; fresh?: Fresh }
// A database that is made when the copy runs. `undo`: what takes it away, when that could not be done.
interface Fresh { plan(): Promise<DatabasePlan>; schema: string | null; make(): Promise<string>; drop(): Promise<void>; undo: string }
interface Move { table: CopyTable; read: string; into: string; each: string[]; free: boolean; check: string[] }     // `check`: finds rows whose link goes nowhere
interface Plan {
  id: number;
  from: Side;
  to: Side;
  shown: CopyPlan;
  first: { step: Step; backup?: string }[];
  empty: { sql: string; free: boolean }[];
  moves: Move[];
  last: string[];
}
const STOPPED = "Stopped.";
const counted = (n: number, what: string) => `${n.toLocaleString("en")} ${what}${n === 1 ? "" : "s"}`;

// Those that others refer to come first, so that a link always has its other end.
export function inOrder(names: string[], refers: (name: string) => string[]): string[] {
  const out: string[] = [], seen = new Set<string>();
  const go = (n: string) => { if (seen.has(n)) return; seen.add(n); for (const r of refers(n)) if (names.includes(r)) go(r); out.push(n); };
  names.forEach(go);
  return out;
}

export class Copier {
  plans = new Map<string, Plan>();
  jobs = new Map<string, { stopped: boolean; ending: boolean; sides: Side[] }>();
  made = 0;

  async plan(job: string, from: Side, to: Side, wish: CopyWish, now = new Date()): Promise<CopyPlan> {
    const id = ++this.made, my = to.product !== "PostgreSQL", d = my ? mariadb : postgres, ddl = my ? mariadbDdl : postgresDdl, dFrom = from.product === "PostgreSQL" ? postgres : mariadb;
    const q = (n: string) => `${d.quote(to.at.schema)}.${d.quote(n)}`, here = from.at.group === to.at.group && from.at.database === to.at.database && from.at.schema === to.at.schema;
    const no = (text: string): CopyPlan => ({ id, tables: [], sql: [], no: text });
    if (to.readOnly) return no("That group is read-only.");
    const base = to.fresh ? await to.fresh.plan() : null;
    if (base?.no) return no(base.no);
    if (!wish.tables.length) return no("Choose at least one table.");
    if (wish.tables.some(t => !t.to.trim())) return no("Give the table a name.");
    if (new Set(wish.tables.map(t => t.to)).size < wish.tables.length) return no("Two tables would have the same name.");
    const [mine, theirs, blank] = await Promise.all([from.ask<DbObject[]>({ what: "objects", schema: from.at.schema }), to.ask<DbObject[]>({ what: "objects", schema: to.at.schema }), to.ask<TableBlank>({ what: "blank", schema: to.at.schema })]);
    const end: End = { product: to.product, schema: to.at.schema, types: blank.types };

    // ---- what is there on both sides
    interface One { table: CopyTable; src: Table; old: Table | null; facts: Facts | null }
    const all: One[] = [];
    for (const { from: name, to: name2 } of wish.tables) {
      const table: CopyTable = { from: name, to: name2, as: "new", note: "new", say: [], rows: mine.find(o => o.name === name)?.rows ?? null, backup: null };
      const src = await from.ask<Structure>({ what: "structure", schema: from.at.schema, table: name }) as Table;
      if (src.view || !src.columns.length) throw new Error(`There is no table called "${name}" that you may read.`);
      const there = theirs.find(o => o.name === name2), one: One = { table, src, old: null, facts: null };
      all.push(one);
      if (here && name === name2) table.no = wish.what === "rows" ? "That is the same table." : `The destination already has a table called ${name2}. Choose another name.`;
      else if (there && there.kind !== "table") { if (wish.there === "skip" || wish.tables.length > 1) Object.assign(table, { as: "skip", note: `the destination has a ${there.kind} of that name, skipped` }); else table.no = `${name2} is a ${there.kind} in the destination, so nothing can be copied to it.`; }
      else if (!there && wish.what === "rows") { if (wish.there === "stop" || wish.tables.length === 1) table.no = `The destination has no table called ${name2}. Copy its structure too.`; else Object.assign(table, { as: "skip", note: "not in destination, skipped" }); }
      else if (there && wish.there === "stop") table.no = `The destination already has a table called ${name2}. Choose another name, or copy only the rows.`;
      else if (there && (wish.what === "structure" || wish.there === "skip")) Object.assign(table, { as: "skip", note: "already in destination, skipped" });
      else if (there) {
        Object.assign(table, { as: wish.there, note: wish.there === "empty" ? `${there.rows === null ? "its rows" : `about ${counted(there.rows, "row")}`} deleted first` : "adds rows" });
        one.old = await to.ask<Structure>({ what: "structure", schema: to.at.schema, table: name2 }) as Table;
        one.facts = await to.ask<Facts>({ what: "facts", schema: to.at.schema, table: name2 });
        const as = backupName(name2, now);
        table.backup = { table: name2, as, sql: ddl.backup({ schema: to.at.schema }, name2, as), bytes: one.facts.bytes };
        if (!one.facts.atomic) table.no = `The server cannot take rows back out of ${name2} when a copy fails, because of its storage engine.`;
      }
    }

    // ---- the SQL
    const plan: Plan = { id, from, to, shown: { id, tables: [], sql: [] }, first: [], empty: [], moves: [], last: [] };
    if (to.fresh?.schema) plan.first.push({ step: { sql: to.fresh.schema } });
    const work = all.filter(o => o.table.as !== "skip" && !o.table.no), fresh = new Set(work.filter(o => o.table.as === "new").map(o => o.table.from));
    const refers = (o: One) => [...o.src.columns, ...(o.old?.columns || [])].flatMap(c => (c.fk ? [c.fk.table] : []));
    const order = inOrder(work.map(o => o.table.from), n => refers(work.find(o => o.table.from === n)!)).map(n => work.find(o => o.table.from === n)!);
    const emptied = work.filter(o => o.table.as === "empty").map(o => o.table.to), indexes: string[] = [], links: string[] = [], numbers: string[] = [];
    for (const { table, src, old, facts } of order) {
      const source = `${dFrom.quote(from.at.schema)}.${dFrom.quote(table.from)}`;
      const check: string[] = [];
      let columns: { name: string; type: string; into: string }[], loop = false;
      if (table.as === "new") {
        const m = makeTable(src, from.product, end, table.to, table.from);
        plan.first.push({ step: { sql: m.create[0], undo: ddl.dropTable({ schema: to.at.schema }, table.to)[0] } }, ...m.create.slice(1).map(sql => ({ step: { sql } })));
        (my ? plan.first : indexes).push(...m.indexes.map(sql => (my ? { step: { sql } } : sql)) as never[]);
        table.say.push(...m.say);
        columns = src.columns.map((c, i) => ({ name: c.name, type: c.type, into: m.columns[i].type }));
        if (m.auto && !my) numbers.push(passNumbers(to.at.schema, table.to, m.auto));
        for (const c of src.columns) if (c.fk) {
          const other = all.find(o => o.table.from === c.fk!.table);
          if (c.fk.schema === from.at.schema && other && fresh.has(c.fk.table)) links.push(`ALTER TABLE ${q(table.to)} ADD FOREIGN KEY (${d.quote(c.name)}) REFERENCES ${q(other.table.to)} (${d.quote(c.fk.column)})`);
          else table.say.push(`${c.name}: its link to ${c.fk.table} is not copied.`);
        }
      } else {
        // MariaDB and MySQL look at a link row by row, and one inside a table can
        // point at a row that comes later. Then it is looked at when all are there.
        const links2 = old!.columns.filter(c => c.fk);
        loop = my && links2.some(c => c.fk!.table === table.to && c.fk!.schema === to.at.schema) && links2.length === facts!.links;
        if (loop) check.push(...links2.map(c => `SELECT 1 FROM ${q(table.to)} c LEFT JOIN ${d.quote(c.fk!.schema)}.${d.quote(c.fk!.table)} p ON p.${d.quote(c.fk!.column)} = c.${d.quote(c.name)} WHERE c.${d.quote(c.name)} IS NOT NULL AND p.${d.quote(c.fk!.column)} IS NULL LIMIT 1`));
        const to2 = old!.columns, both = src.columns.filter(c => to2.some(x => x.name === c.name && !x.fixed)), left = src.columns.filter(c => !both.includes(c)), needs = to2.filter(x => !both.some(c => c.name === x.name) && !x.nullable && !x.default && !x.auto && !x.fixed);
        if (left.length) table.say.push(`${left.map(c => c.name).join(", ")}: not in the destination, or worked out by it, so left out.`);
        if (!both.length) table.no = `${table.to} has none of these columns.`;
        else if (needs.length) table.no = `${needs.map(c => c.name).join(", ")} in ${table.to} needs a value, and the source has none.`;
        columns = both.map(c => ({ name: c.name, type: c.type, into: to2.find(x => x.name === c.name)!.type }));
        if (!my) for (const c of to2) if ((c.auto || /^nextval\(/i.test(c.default)) && columns.some(x => x.name === c.name)) numbers.push(passNumbers(to.at.schema, table.to, c.name));
        if (table.as === "empty") {
          // Their rows could go along without a word, or keep these from going.
          const others = facts!.refer.filter(r => r !== table.to && !emptied.includes(r));
          if (others.length) table.no = `The table${others.length === 1 ? "" : "s"} ${others.join(", ")} ${others.length === 1 ? "has" : "have"} a foreign key to ${table.to}, so its rows are not deleted here.`;
          plan.empty.unshift({ sql: `DELETE FROM ${q(table.to)}`, free: loop });
        }
        for (const sql of table.backup!.sql) plan.first.push({ step: { sql, ...(/^CREATE/.test(sql) ? { undo: ddl.dropTable({ schema: to.at.schema }, table.backup!.as)[0] } : {}) }, backup: table.to });
      }
      if (wish.what === "structure") continue;
      const ways = columns.map(c => ({ c, way: carry(from.product, c.type, to.product, c.into) })), bad = ways.find(w => typeof w.way === "string");
      if (bad) { table.no ||= `${bad.c.name} cannot be copied: ${bad.way as string}.`; continue; }
      const reads: string[] = [], each: string[] = [];
      for (const { c, way } of ways) if (typeof way !== "string") { reads.push(way.read(dFrom.quote(c.name))); each.push(way.write); }
      plan.moves.push({ table, each, read: `SELECT ${reads.join(", ")} FROM ${source}`, free: table.as === "new" || loop, check,
                        into: `INSERT INTO ${q(table.to)} (${columns.map(c => d.quote(c.name)).join(", ")})${my ? "" : " OVERRIDING SYSTEM VALUE"}` });
    }
    // Backups come before anything else. MariaDB and MySQL cannot make a link in
    // a transaction, so there they are made ahead of the rows.
    plan.first = [...plan.first.filter(s => s.backup), ...plan.first.filter(s => !s.backup), ...(my ? links.map(sql => ({ step: { sql } })) : [])];
    plan.last = [...(my ? [] : [...indexes, ...links]), ...(wish.what === "structure" ? [] : numbers)];
    const say = (text: string) => ({ text: `${text};` });
    plan.shown = { id, tables: all.map(o => o.table), sql: [...(base ? [say(base.sql)] : []), ...(my ? [] : [say("BEGIN")]), ...plan.first.map(s => ({ ...say(s.step.sql), ...(s.backup ? { backup: s.backup } : {}) })), ...(my && (plan.empty.length || plan.moves.length) ? [say("START TRANSACTION")] : []), ...plan.empty.map(e => say(e.sql)),
      ...plan.moves.map(m => ({ text: `-- ${m.table.rows === null ? "all rows" : `about ${counted(m.table.rows, "row")}`} of ${m.table.from}, in parts\n${m.into} VALUES \u2026;` })), ...plan.last.map(say), ...(!my || plan.empty.length || plan.moves.length ? [say("COMMIT")] : [])] };
    const stops = all.find(o => o.table.no);
    if (stops) Object.assign(plan.shown, { no: stops.table.no, sql: [] });
    else if (!work.length) Object.assign(plan.shown, { no: "There is nothing to copy with these choices.", sql: [] });
    if ((this.plans.get(job)?.id || 0) < id) this.plans.set(job, plan);
    return plan.shown;
  }

  async run(job: string, id: number, backups: string[], tell: (table: string, done: number, rows: number) => void): Promise<CopyAnswer> {
    const plan = this.plans.get(job);
    if (!plan || plan.id !== id || plan.shown.no) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const { from, to } = plan, me = { stopped: false, ending: false, sides: [from, to] };
    this.jobs.set(job, me);
    this.plans.delete(job);
    const go = <T>(s: Side, a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return s.ask<T>(a); };
    const saved = plan.shown.tables.flatMap(t => (t.backup && backups.includes(t.to) ? [t.backup] : [])) as Backup[];
    let total = 0, sure = true, made: string | null = null;
    try {
      if (to.fresh) {
        sure = false;
        made = await to.fresh.make().catch(err => { if (!(err instanceof Refusal && err.said === GONE)) sure = true; throw err; });
        sure = true;
      }
      const steps = plan.first.filter(s => !s.backup || backups.includes(s.backup)).map(s => s.step);
      await go(to, { what: "take", job, steps });
      for (const e of plan.empty) await go(to, { what: "also", job, sql: [e.sql], free: e.free });
      for (const [n, m] of plan.moves.entries()) {
        let rows = 0;
        tell(m.table.to, n, 0);
        await go(from, { what: "give", job, sql: m.read });
        // The next part is read while this one is written.
        let next = go<(string | null)[][]>(from, { what: "more", job });
        for (;;) {
          const part = await next;
          if (!part.length) break;
          next = go<(string | null)[][]>(from, { what: "more", job });
          next.catch(() => {});        // heard when it is waited for
          const done = await go<number>(to, { what: "put", job, into: m.into, each: m.each, rows: part, free: m.free });
          if (done !== part.length) throw new Error(`${to.product} took ${done} of ${part.length} rows of ${m.table.from}.`);
          tell(m.table.to, n, rows += part.length);
        }
        for (const sql of m.check) if ((await go<unknown[]>(to, { what: "look", job, sql })).length) throw new Error(`A row of ${m.table.from} refers to one that is not there.`);
        total += rows;
      }
      if (plan.last.length) await go(to, { what: "also", job, sql: plan.last });
      if (me.stopped) throw new Error(STOPPED);
      me.ending = true;
      sure = false;
      const kept = await to.ask<{ unsure: string } | null>({ what: "keep", job }).catch(err => { if (!(err instanceof Refusal && err.said === GONE)) sure = true; throw err; });
      if (kept) return { unsure: kept.unsure, left: [] };
      return { done: { tables: plan.shown.tables.filter(t => t.as !== "skip").length, rows: total, backups: saved.map(b => b.as), ...(made === null ? {} : { database: made }) } };
    } catch (err) {
      const said = err instanceof Refusal ? err.said : { error: err instanceof Error ? err.message : String(err) };
      const undone = plan.first.filter(s => s.step.undo && (!s.backup || backups.includes(s.backup))).map(s => s.step.undo!);
      if (!sure) return { unsure: said.error, left: [] };
      if (to.fresh && made === null) return { failed: me.stopped ? { error: STOPPED } : said, left: [] };      // nothing was made
      // PostgreSQL takes all of it back when the connection ends. The others keep the new tables.
      let left = await to.ask<string[]>({ what: "undo", job }).catch(() => (to.product === "PostgreSQL" ? [] : undone));
      // What is left of its tables goes with it.
      if (made !== null) left = await to.fresh!.drop().then(() => [], () => [to.fresh!.undo]);
      if (me.stopped) return { failed: { error: STOPPED }, left };
      const twice = /\b(23505|ER_DUP_ENTRY)\b/.test(`${said.detail || ""}`);
      return { failed: twice ? { error: "Two rows would have the same key in the destination.", detail: said.error } : said, left };
    } finally {
      from.ask({ what: "given", job }).catch(() => { /* gone with the connection */ });
      this.jobs.delete(job);
    }
  }

  // Too late once it is being kept.
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.ending || j.stopped) return;
    j.stopped = true;
    for (const s of j.sides) s.ask({ what: "halt", job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void { this.plans.delete(job); }
}
