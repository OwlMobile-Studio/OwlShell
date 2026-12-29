// Making the rows of one table like those of another, after they were compared. Both
// are read again, as what was kept of the comparison is not all of it. If they do not
// differ as they did then, nothing is written. All of it is one transaction, or a file.
import type { Backup, RowApplyAnswer, RowApplyPlan, RowApplyStep, RowApplyWish, RowKind, RowOp, SqlFileAnswer, Structure } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { carry, classOf, engineOf, passNumbers } from "./carry.ts";
import type { Side } from "./copy.ts";
import { mariadbDdl, postgresDdl } from "./ddl.ts";
import { sqlCell } from "./export.ts";
import type { Ask, Facts } from "./link.ts";
import type { Step } from "./move.ts";
import { GONE, Refusal } from "./process.ts";
import { Digest, reading, walk, type Column, type Found, type Reading, type RowComparer } from "./rowcompare.ts";
import { backupName } from "./shape.ts";
import { around, writeSql } from "./sqlfile.ts";
import { mariadb, postgres } from "./sql.ts";

type Row = (string | null)[];
const STOPPED = "Stopped.", TELL_MS = 200, HELD = 32 * 1024 * 1024;      // characters of rows that wait here to be written
const ROWS = 500, UPDATES = 200, CHARS = 1_000_000;                        // of one statement or message
// What goes comes first, and what is new last: a new row can have a value that has to be one of its kind.
const ORDER: RowOp[] = ["remove", "update", "add"];
const kindOf = (op: RowOp, into: "here" | "there"): RowKind => (op === "update" ? "changed" : (op === "add") === (into === "there") ? "here" : "there");

// ---- the SQL -------------------------------------------------------------------
interface Target extends Column { into: string; write: string; fixed: boolean }     // `into`: its type where it goes
type Put = (v: string | null, c: Target, key: boolean) => string;
// The same statements twice: with the values apart, to be run, and with them in it, for a file.
export class Writer {
  my: boolean;
  table: string;
  columns: Target[];
  keys: number[];
  product: SqlProduct;
  from: SqlProduct;                  // where the values are of
  constructor(product: SqlProduct, table: string, columns: Target[], from = product) {
    this.product = product; this.from = from; this.my = product !== "PostgreSQL"; this.table = table; this.columns = columns;
    this.keys = columns.flatMap((c, i) => (c.key ? [i] : []));
  }
  get d() { return this.my ? mariadb : postgres; }
  open = (i: number): boolean => !this.columns[i].fixed;
  // Without a value of its own to set, there is nothing to do in that row.
  sets(f: Found): number[] { return f.off.filter(this.open); }
  update(model: Row, f: Found, put: Put): string {
    const set = this.sets(f).map(i => `${this.d.quote(this.columns[i].name)} = ${put(model[i], this.columns[i], false)}`);
    return `UPDATE ${this.table} SET ${set.join(", ")} WHERE ${this.keys.map(i => `${this.d.quote(this.columns[i].name)} = ${put(model[i], this.columns[i], true)}`).join(" AND ")}`;
  }
  remove(rows: Row[], put: Put): string {
    const names = this.keys.map(i => this.d.quote(this.columns[i].name)), one = names.length === 1, each = (r: Row) => { const v = this.keys.map(i => put(r[i], this.columns[i], true)); return one ? v[0] : `(${v.join(", ")})`; };
    return `DELETE FROM ${this.table} WHERE ${one ? names[0] : `(${names.join(", ")})`} IN (${rows.map(each).join(", ")})`;
  }
  get into(): string { return `INSERT INTO ${this.table} (${this.columns.filter(c => !c.fixed).map(c => this.d.quote(c.name)).join(", ")})${this.my ? "" : " OVERRIDING SYSTEM VALUE"}`; }
  values(r: Row): Row { return r.filter((_v, i) => this.open(i)); }
  add(rows: Row[], put: Put): string { return `${this.into} VALUES\n${rows.map(r => `  (${r.flatMap((v, i) => (this.open(i) ? [put(v, this.columns[i], false)] : [])).join(", ")})`).join(",\n")}`; }

  // To be run: each value is a parameter.
  asked(make: (put: Put) => string): { sql: string; params: Row } {
    const params: Row = [], sql = make((v, c, key) => {
      params.push(v);
      const p = this.my ? "?" : `$${params.length}`;
      return key ? this.d.own(p, { name: c.name, type: c.into, kind: c.kind, key: true }) : c.write.replace("?", () => p);
    });
    return { sql, params };
  }
  // For a file, or to be looked at.
  told = (cut?: (v: string | null) => string | null): Put => (v, c) => sqlCell(cut ? cut(v) : v, { name: c.name, from: classOf(engineOf(this.from), c.type), into: classOf(engineOf(this.product), c.into), read: "", write: c.write }, this.my);
}

// ---- the work -------------------------------------------------------------------
interface Plan { shown: RowApplyPlan; to: Side; into: "here" | "there"; sides: [Side, Side]; read: Reading; writer: Writer; digest: string; lock: string; backup: Backup | null; numbers: string[]; names: [string, string]; atomic: boolean }
interface Job { stopped: boolean; ending: boolean; halt: () => void }
interface Item { op: RowOp; model: Row; f: Found }
let made = 0;

export class RowApplier {
  plans = new Map<string, Plan>();
  jobs = new Map<string, Job>();
  comparer: RowComparer;
  held = HELD;
  constructor(comparer: RowComparer) { this.comparer = comparer; }

  // `job` is the tab, whose comparison this is about.
  async plan(job: string, into: "here" | "there", now = new Date()): Promise<RowApplyPlan> {
    const was = this.comparer.found(job), { sides, at, tally } = was, n = into === "there" ? 1 : 0, to = sides[n], tables = [at.here, at.there] as const, { product } = to, my = product !== "PostgreSQL", d = my ? mariadb : postgres;
    const [a, b, facts] = await Promise.all([...sides.map((s, i) => s.ask<Structure>({ what: "structure", schema: s.at.schema, table: tables[i] })), to.ask<Facts>({ what: "facts", schema: to.at.schema, table: tables[n] })] as [Promise<Structure>, Promise<Structure>, Promise<Facts>]);
    const names = sides.map((s, i) => { const q = s.product === "PostgreSQL" ? postgres : mariadb; return `${q.quote(s.at.schema)}.${q.quote(tables[i])}`; }) as [string, string], other = sides[1 - n].product, lists: string[] = [], read = reading([sides[0].product, sides[1].product], [a, b], names, at.without, true);
    if (typeof read === "string") throw new Error(read);
    const [model, old] = n ? [a, b] : [b, a], id = ++made, notes: string[] = [];
    const columns = read.columns.map((c): Target => {
      const x = model.columns.find(y => y.name === c.name)!, y = old.columns.find(z => z.name === c.name)!, way = carry(other, x.type, product, y.type);
      if (typeof way === "string") throw new Error(`${c.name} cannot be written: ${way}.`);
      // A list of PostgreSQL is written in its own way, and not as JSON.
      const list = other !== product && classOf(engineOf(product), y.type) === "array";
      if (list) lists.push(c.name);
      return { ...c, type: x.type, into: y.type, write: way.write, fixed: !!y.fixed || list };
    });
    const writer = new Writer(product, names[n], columns, other), has = (c: string) => columns.some(x => x.name === c && !x.fixed);
    const fixed = columns.filter(c => c.fixed && !lists.includes(c.name)).map(c => c.name), needs = old.columns.filter(c => !has(c.name) && !c.nullable && !c.default && !c.auto && !c.fixed).map(c => c.name);
    const mine = model.columns.filter(c => !old.columns.some(o => o.name === c.name)).map(c => c.name), odd = model.columns.filter(c => old.columns.some(o => o.name === c.name) && !columns.some(x => x.name === c.name)).map(c => c.name);
    if (fixed.length) notes.push(`${fixed.join(", ")}: worked out by the database, so not written.`);
    if (lists.length) notes.push(`${lists.join(", ")}: a list in PostgreSQL, which is not made out of what ${other} has. It stays as it is, and is empty in new rows.`);
    if (other !== product) notes.push(`Values are written as a copy from ${other} to ${product} would. One that has no exact form there can still differ afterwards.`);
    if (mine.length) notes.push(`${mine.join(", ")}: not in the table that is changed, so left out. Apply the structure first to have ${mine.length === 1 ? "it" : "them"} too.`);
    if (odd.length) notes.push(`${odd.join(", ")}: of a type that cannot be written there, so left out.`);
    if (at.without.length && tally[kindOf("add", into)]) notes.push(`${at.without.join(", ")}: not compared, so left as ${at.without.length === 1 ? "it is" : "they are"} in rows that are there. New rows get ${at.without.length === 1 ? "its value" : "their values"} too.`);
    if (tally[kindOf("remove", into)] && facts.refer.length) notes.push(`${facts.refer.join(", ")} ${facts.refer.length === 1 ? "refers" : "refer"} to this table. Rows there can keep one from being deleted, or go with it, as their foreign key says.`);
    const ddl = my ? mariadbDdl : postgresDdl, as = backupName(tables[n], now), backup: Backup = { table: tables[n], as, sql: ddl.backup({ schema: to.at.schema }, tables[n], as), bytes: facts.bytes };
    const ops = Object.fromEntries(ORDER.map(op => [op, { rows: tally[kindOf(op, into)], sql: this.#sample(job, writer, op, into, at.without) }])) as RowApplyPlan["ops"];
    if (needs.length && ops.add.rows) ops.add.no = `${needs.join(", ")} needs a value, and the other table has none. Apply the structure first.`;
    const shown: RowApplyPlan = { id, into, ops, notes, backup,
      ...(to.readOnly ? { no: "That group is read-only, so nothing can be applied here. The SQL can still be saved." } : !facts.atomic ? { no: "The server cannot take rows back out of this table when something fails, because of its storage engine. The SQL can still be saved." } : {}) };
    const numbers = my ? [] : old.columns.filter(c => (c.auto || /^nextval\(/i.test(c.default)) && has(c.name)).map(c => passNumbers(to.at.schema, tables[n], c.name));
    this.plans.set(job, { shown, to, into, sides: [sides[0], sides[1]], read, writer, digest: was.digest, names, backup, numbers, atomic: facts.atomic,
      // Nobody else changes a row from here on, and all can still read.
      lock: my ? `SELECT COUNT(*) FROM ${names[n]} FORCE INDEX (PRIMARY) FOR UPDATE` : `LOCK TABLE ${names[n]} IN SHARE ROW EXCLUSIVE MODE` });
    return shown;
  }
  // The first of each, out of what was kept to be looked at.
  #sample(job: string, w: Writer, op: RowOp, into: "here" | "there", without: string[]): string {
    const { columns, rows } = this.comparer.kept(job, kindOf(op, into), 3), put = w.told(v => (v !== null && [...v].length > 120 ? `${[...v].slice(0, 120).join("")}\u2026` : v));
    const own = (c: Target) => columns.findIndex(x => x.name === c.name), model = (r: { here: Row | null; there: Row | null }) => { const l = (op === "remove" ? (into === "there" ? r.there : r.here) : into === "there" ? r.here : r.there)!; return w.columns.map(c => (own(c) < 0 ? null : l[own(c)])); };
    // One that was not compared is not known yet.
    const say: Put = (v, c, key) => (without.includes(c.name) && !c.key ? `/* ${c.name.replace(/\*\//g, "")} */` : put(v, c, key));
    if (!rows.length) return "";
    if (op === "remove") return `${w.remove(rows.map(model), say)};`;
    if (op === "add") return `${w.add(rows.map(model), say)};`;
    return rows.flatMap(r => { const f: Found = { here: null, there: null, off: r.off.map(i => w.columns.findIndex(c => c.name === columns[i].name)) }; return w.sets(f).length ? [`${w.update(model(r), f, say)};`] : []; }).join("\n");
  }

  #begin(job: string, wish: RowApplyWish): { plan: Plan; me: Job; ops: RowOp[] } {
    const plan = this.plans.get(job), ops = ORDER.filter(o => wish.ops.includes(o) && plan?.shown.ops[o].rows);
    if (!plan || plan.shown.id !== wish.id) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    if (!ops.length || ops.some(o => plan.shown.ops[o].no)) throw new Error("There is nothing to do with these choices.");
    const me: Job = { stopped: false, ending: false, halt: () => {} };
    this.jobs.set(job, me);
    return { plan, me, ops };
  }
  // All that differs, in the order it is written. Little enough waits here while the rest
  // is read; more than that is read once for each kind, all as of the same moment.
  async *#items(run: string, plan: Plan, ops: RowOp[], me: Job, tell: (s: RowApplyStep) => void, sure: (digest: string) => void): AsyncGenerator<Item[]> {
    const ends = [`${run} a`, `${run} b`], go = <T>(n: number, a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return plan.sides[n].ask<T>(a); };
    const modelOf = (op: RowOp, f: Found): Row => (op === "remove" ? (plan.into === "there" ? f.there : f.here) : plan.into === "there" ? f.here : f.there)!;
    const opOf = new Map(ORDER.map(o => [kindOf(o, plan.into), o]));
    let last = 0;
    const read = async (found: (i: Item, kind: RowKind) => void | Promise<void>) => {
      const began = await Promise.allSettled([0, 1].map(async n => go(n, { what: "give", job: ends[n], sql: plan.read.sql[n] })));
      for (const b of began) if (b.status === "rejected") throw b.reason;
      await walk(plan.read, [() => go(0, { what: "more", job: ends[0] }), () => go(1, { what: "more", job: ends[1] })], (kind, f) => { const op = opOf.get(kind)!; return found({ op, model: modelOf(op, f), f }, kind); }, (_t, n) => {
        if (me.stopped) throw new Error(STOPPED);
        if (Date.now() - last > TELL_MS) { last = Date.now(); tell({ doing: "read", rows: Math.max(...n) }); }
      });
    };
    const digest = new Digest(plan.read.columns), all: Record<RowOp, Item[]> = { remove: [], update: [], add: [] };
    let size = 0;
    await read((i, kind) => {
      digest.add(kind, i.f);
      if (size > this.held || !ops.includes(i.op)) return;
      size += i.model.reduce((s, v) => s + (v?.length || 0) + 16, 0);
      if (size > this.held) for (const o of ORDER) all[o] = []; else all[i.op].push(i);
    });
    sure(digest.end());
    if (size <= this.held) { for (const o of ops) for (let i = 0; i < all[o].length; i += ROWS) yield all[o].slice(i, i + ROWS); return; }
    for (const o of ops) {
      // The walk gives them, and this is asked for them: a part waits until it was taken.
      let part: Item[] = [], chars = 0, ready: ((l: Item[] | null) => void) | null = null, taken = () => {};
      const give = (l: Item[] | null) => new Promise<void>(ok => { taken = ok; ready!(l); });
      let next = new Promise<Item[] | null>(ok => { ready = ok; }), left = false;
      const walking = read(i => {
        if (left) throw new Error(STOPPED);
        if (i.op !== o) return;
        part.push(i);
        chars += i.model.reduce((s, v) => s + (v?.length || 0), 0);
        if (part.length < ROWS && chars < CHARS) return;
        const l = part; part = []; chars = 0;
        return give(l);
      }).then(async () => { if (part.length) await give(part); ready!(null); });
      walking.catch(() => {});                   // heard below
      try {
        for (;;) {
          const l = await Promise.race([next, walking.then(() => next)]);
          if (!l) break;
          yield l;
          next = new Promise(ok => { ready = ok; });
          taken();
        }
        await walking;
      } finally { left = true; taken(); }
    }
  }
  #done(run: string, plan: Plan): void { plan.sides.forEach((s, n) => { s.ask({ what: "given", job: `${run} ${"ab"[n]}` }).catch(() => { /* gone with the connection */ }); }); }

  async run(job: string, wish: RowApplyWish, tell: (s: RowApplyStep) => void): Promise<RowApplyAnswer> {
    const { plan, me, ops } = this.#begin(job, wish), { to, writer: w } = plan, my = w.my, run = `${job} apply${++made}`, write = `${run} w`, ddl = my ? mariadbDdl : postgresDdl;
    const go = <T>(a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return to.ask<T>(a); };
    const backup = wish.backup ? plan.backup : null, count: Record<RowOp, number> = { remove: 0, update: 0, add: 0 };
    me.halt = () => { to.ask({ what: "halt", job: write }).catch(() => { /* gone with the connection */ }); this.#done(run, plan); };
    const undo = backup ? ddl.dropTable({ schema: to.at.schema }, backup.as)[0] : "";
    let sure = true, last = 0;
    try {
      if (plan.shown.no) throw new Error(plan.shown.no);
      const steps: Step[] = [...(my ? [] : [{ sql: plan.lock }]), ...(backup?.sql || []).map(sql => ({ sql, ...(/^CREATE/.test(sql) ? { undo } : {}) }))];
      await go({ what: "take", job: write, steps });
      if (my) await go({ what: "look", job: write, sql: plan.lock });
      const put = async (rows: number, a: Ask, op: RowOp) => {
        const n = await go<number>(a);
        if (n !== rows) throw new Error(`${to.product} changed ${n} of ${rows} rows, so all of it was taken back.`);
        count[op] += n;
        if (Date.now() - last > TELL_MS) { last = Date.now(); tell({ doing: "write", rows: count.remove + count.update + count.add }); }
      };
      for await (const items of this.#items(run, plan, ops, me, tell, digest => { if (digest !== plan.digest) throw new Error("The rows have changed since they were compared, so nothing was written. Compare again to see what differs now."); })) {
        const { op } = items[0];
        if (op === "remove") await put(items.length, { what: "edits", job: write, list: [w.asked(p => w.remove(items.map(i => i.model), p))] }, op);
        else if (op === "add") await put(items.length, { what: "put", job: write, into: w.into, each: w.columns.filter(c => !c.fixed).map(c => c.write), rows: items.map(i => w.values(i.model)), free: false }, op);
        else for (let i = 0; i < items.length; i += UPDATES) {
          const list = items.slice(i, i + UPDATES).filter(x => w.sets(x.f).length).map(x => w.asked(p => w.update(x.model, x.f, p)));
          if (list.length) await put(list.length, { what: "edits", job: write, list }, op);
        }
      }
      if (count.add && plan.numbers.length) await go({ what: "also", job: write, sql: plan.numbers });
      if (me.stopped) throw new Error(STOPPED);
      me.ending = true;
      sure = false;
      const kept = await to.ask<{ unsure: string } | null>({ what: "keep", job: write }).catch(err => { if (!(err instanceof Refusal && err.said === GONE)) sure = true; throw err; });
      this.plans.delete(job);
      return kept ? { unsure: kept.unsure } : { done: { ...count, backup: backup?.as || null } };
    } catch (err) {
      const said = err instanceof Refusal ? err.said : { error: err instanceof Error ? err.message : String(err) };
      if (!sure) return { unsure: said.error };
      const left = await to.ask<string[]>({ what: "undo", job: write }).catch(() => (my && undo ? [undo] : []));
      if (me.stopped) return { failed: { error: STOPPED }, left };
      if (/\b(55P03|ER_LOCK_WAIT_TIMEOUT)\b/.test(said.detail || "")) return { failed: { error: "Somebody else is changing this table. Try again in a moment.", detail: said.error }, left };
      return { failed: said, left };
    } finally {
      this.#done(run, plan);
      this.jobs.delete(job);
    }
  }

  // The same into a file, as the rows are now.
  async save(job: string, wish: RowApplyWish, target: string, tell: (s: RowApplyStep) => void): Promise<SqlFileAnswer> {
    const { plan, me, ops } = this.#begin(job, wish), { writer: w, to } = plan, run = `${job} save${++made}`, put = w.told(), my = w.my, other = plan.names[plan.into === "there" ? 0 : 1];
    me.halt = () => this.#done(run, plan);
    const { head, foot } = around(to.product, [`Makes the rows of ${w.table} in ${to.at.database} like those of ${other} in ${plan.sides[plan.into === "there" ? 0 : 1].at.database}`, "Rows are found by their primary key, and written over whatever they are when this runs"], true);
    const backup = wish.backup && plan.backup ? plan.backup.sql : [];
    const items = () => this.#items(run, plan, ops, me, tell, () => {});
    async function* text(): AsyncGenerator<string> {
      yield head + backup.map(s => `${s};\n`).join("") + (my ? "START TRANSACTION;\n" : "");
      let at: RowOp | null = null;
      for await (const l of items()) {
        const { op } = l[0];
        if (op !== at) { at = op; yield `\n-- ${{ remove: "Rows that go", update: "Rows that change", add: "Rows that are new" }[op]}\n`; }
        if (op === "update") { yield l.filter(i => w.sets(i.f).length).map(i => `${w.update(i.model, i.f, put)};\n`).join(""); continue; }
        // A server takes one statement only up to a size.
        let rows: Row[] = [], chars = 0;
        const end = () => `${op === "remove" ? w.remove(rows, put) : w.add(rows, put)};\n`;
        for (const i of l) {
          const n = i.model.reduce((s, v) => s + (v?.length || 0), 0);
          if (rows.length && chars + n > CHARS) { yield end(); rows = []; chars = 0; }
          rows.push(i.model);
          chars += n;
        }
        yield end();
      }
      if (me.stopped) throw new Error(STOPPED);
      yield (ops.includes("add") ? plan.numbers.map(x => `${x};\n`).join("") : "") + foot;
    }
    try { const r = await writeSql(target, text()); return me.stopped && "failed" in r ? { failed: { error: STOPPED } } : r; }
    finally { this.#done(run, plan); this.jobs.delete(job); }
  }
  nameOf(job: string): string { return this.plans.get(job)?.backup?.table || "changes"; }
  // Too late once it is being kept.
  stop(job: string): void { const j = this.jobs.get(job); if (j && !j.stopped && !j.ending) { j.stopped = true; j.halt(); } }
  // One that was stopped can be tried again as it was shown.
  leave(job: string): void { if (this.jobs.has(job)) this.stop(job); else this.forget(job); }
  forget(job: string): void { this.stop(job); this.plans.delete(job); }
  clear(): void { for (const j of new Set([...this.plans.keys(), ...this.jobs.keys()])) this.forget(j); }
}
