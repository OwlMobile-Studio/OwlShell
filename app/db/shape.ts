// Changing how a table is made, in the process of the connection. As with rows
// (save.ts), what is shown is made once and kept, and that is what runs, on a
// connection to itself.
import type { Backup, Change, DropShape, MatchPlan, SequenceShape, Shape, ShapeAnswer, ShapePlan, TableShape, ViewShape } from "../types/db.ts";
import { codeOf } from "../errors.ts";
import type { At } from "./ddl.ts";
import type { Link } from "./link.ts";
import { inWords, isStopped } from "./plain.ts";
import { WAITED, fromServer } from "./save.ts";

// Beside the table, by the second. A name has 63 bytes on PostgreSQL, and 64 letters on the others.
export function backupName(table: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0"), end = `_backup_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const letters = [...table];
  while (Buffer.byteLength(letters.join("") + end) > 63) letters.pop();
  return letters.join("") + end;
}
const those = (names: string[]) => `${names.length === 1 ? "index" : "indexes"} ${names.join(", ")}`;
const named = (one: string, names: string[]) => `The ${one}${names.length === 1 ? "" : "s"} ${names.join(", ")}`;
const FILLS = /\b(serial|bigserial|smallserial|generated|auto_increment)\b/i;      // a type that brings its own values

export class Shaper {
  open: () => Promise<Link>;
  running: Map<string, Link>;        // by `shape` and the tab, so that Cancel finds it
  plans = new Map<string, { id: number; sql: string[] }>();
  matches = new Map<string, { id: number; plan: MatchPlan }>();
  busy = new Set<string>();
  made = 0;
  constructor(open: () => Promise<Link>, running: Map<string, Link>) { this.open = open; this.running = running; }

  // Asked for with every letter, so the newest one counts, whichever comes last.
  async review(link: Link, tab: string, at: At, to: Shape): Promise<ShapePlan> {
    const id = ++this.made;
    const plan = { id, ...await this.#plan(link, at, to) };
    if ((this.plans.get(tab)?.id || 0) < id) this.plans.set(tab, { id, sql: plan.no ? [] : plan.sql });
    return plan;
  }

  // The whole of a table, or all that is in it. What is still tied to it is said
  // before, as nothing here takes along what was not shown.
  async #whole(link: Link, at: At, to: { name: string }, drop: boolean): Promise<Omit<ShapePlan, "id">> {
    const t = await link.ties(at.schema, to.name), notes: string[] = [], not: string[] = [];
    if (!t) throw new Error(`There is no table called "${to.name}" any more.`);
    if (t.refer.length) not.push(`${named("table", t.refer)} ${t.refer.length === 1 ? "has" : "have"} a foreign key to it, so the database will not ${drop ? "drop" : "truncate"} it.`);
    if (drop && t.views.length) (link.finalEach ? notes : not).push(`${named("view", t.views)} ${t.views.length === 1 ? "reads" : "read"} from it${link.finalEach ? ", and will stop working." : ", so the database will not drop it."}`);
    if (t.under.length && (!drop || t.parts)) notes.push(`Also ${drop ? "drops" : "empties"} the ${t.parts ? "partition" : "table"}${t.under.length === 1 ? "" : "s"} ${t.under.join(", ")}.`);
    const own = `the sequence${t.owns.length === 1 ? "" : "s"} ${t.owns.join(", ")}`;
    if (drop && t.owns.length) notes.push(`Also removes ${own}.`);
    if (!drop && t.owns.length) notes.push(`New rows carry on from the next number of ${own}.`);
    if (!drop && t.restarts) notes.push("New rows are numbered from 1 again.");
    return { sql: drop ? link.ddl.dropTable(at, to.name) : link.ddl.truncate(at, to.name), ...(not.length ? { notes: [], no: not.join(" ") } : { notes }) };
  }

  // What is beside the tables, and a new table.
  async #object(link: Link, at: At, to: ViewShape | SequenceShape | TableShape | DropShape): Promise<Omit<ShapePlan, "id">> {
    if (to.what === "table") {
      const bare = to.columns.length && !to.columns.some(c => c.key);
      return { sql: link.ddl.table(at, to), notes: bare ? ["Without a primary key the rows cannot be told apart, so you will not be able to edit them here."] : [] };
    }
    const kind = to.what === "drop" ? to.kind : to.what, name = to.what === "drop" ? to.name : to.was, notes: string[] = [];
    const view = kind === "view" && name !== null ? await link.view(at.schema, name) : null, sequence = kind === "sequence" && name !== null ? await link.sequence(at.schema, name) : null;
    if (name !== null && !view && !sequence) throw new Error(`There is no ${kind} called "${name}" any more.`);
    if (name !== null && (to.what === "drop" || to.name !== name)) {
      const all = await link.usedBy(at.schema, name);
      if (all.length) notes.push(`Used by ${all.join(", ")}, which will stop working.`);
    }
    if (to.what === "drop") return { sql: view ? link.ddl.dropView(at, to.name, view) : link.ddl.dropSequence(at, to.name), notes };
    const sql = to.what === "view" ? link.ddl.view(at, view, to) : link.ddl.sequence(at, sequence, to);
    if (link.finalEach && sql.length > 1) notes.push(`${link.product} keeps each step as it runs, so if the second fails the first stays.`);
    if (to.what === "sequence" && sequence && to.next !== null) notes.push("Numbers that were given before can be given again, if the next value is one of them.");
    return { sql, notes };
  }

  async #plan(link: Link, at: At, to: Shape): Promise<Omit<ShapePlan, "id">> {
    if (to.what === "truncate" || (to.what === "drop" && to.kind === "table")) return this.#whole(link, at, to, to.what === "drop");
    if (to.what === "view" || to.what === "sequence" || to.what === "table" || (to.what === "drop" && (to.kind === "view" || to.kind === "sequence"))) return this.#object(link, at, to);
    const s = await link.structure(at.schema, at.table), notes: string[] = [];
    // First: a view that is broken has no columns either.
    if (s.view) throw new Error("This is a view. Its columns are those of its query.");
    if (!s.columns.length) throw new Error(`There is no table called "${at.table}" that you may read.`);
    const kind = to.what === "drop" && to.kind === "index" ? "index" : to.what === "drop" ? "column" : to.what, name = to.what === "drop" ? to.name : to.was;
    const column = kind === "column" ? s.columns.find(c => c.name === name) : undefined, index = kind === "index" ? s.indexes.find(i => i.name === name) : undefined;
    if (name !== null && !column && !index) throw new Error(`There is no ${kind} called "${name}" any more.`);
    // The engines that do not look after views themselves are asked for them.
    const views = async (c: string) => {
      const all = await link.viewsOn(at.schema, at.table, c);
      if (all.length) notes.push(`${all.length === 1 ? `The view ${all[0]} uses` : `The views ${all.join(", ")} use`} this column, and will stop working.`);
    };

    if (to.what === "drop") {
      if (column) {
        if (column.key) throw new Error("This column is part of the primary key, which cannot be changed here.");
        const on = s.indexes.filter(i => i.uses.includes(column.name)), gone = on.filter(i => link.dropsIndex(i)), less = on.filter(i => !link.dropsIndex(i));
        if (gone.length) notes.push(`Also removes the ${those(gone.map(i => i.name))}.`);
        if (less.length) notes.push(`Takes the column out of the ${those(less.map(i => i.name))}.`);
        await views(column.name);
      } else if (index!.key) throw new Error("The primary key cannot be changed here.");
      return { sql: link.ddl.drop(at, kind, (column || index)!), notes };
    }
    if (to.what === "index") {
      const sql = link.ddl.index(at, index || null, to);
      if (sql.length && !/ RENAME /.test(sql[0])) notes.push("Saving to this table may wait while the index is built.");
      return { sql, notes };
    }
    if (column?.fixed) throw new Error(column.fixed);
    if (column?.auto && to.default) throw new Error("The database numbers this column, so it has no default.");
    if (column?.key && to.nullable) throw new Error("A column of the primary key is never empty.");
    const sql = link.ddl.column(at, column || null, to);
    if (!column) {
      const empty = to.nullable || to.default.trim() || FILLS.test(to.type) || !(await link.rows(`SELECT '1' FROM ${link.dialect.quote(at.schema)}.${link.dialect.quote(at.table)} LIMIT 1`, [])).length;
      return { sql, notes, ...(empty ? {} : { no: "This table has rows, so a column that is not nullable needs a default." }) };
    }
    if (to.type.trim() !== column.type) notes.push("Changing the type can rewrite the table, which takes a while when it is big. It fails if a value does not fit, but digits after the point can be rounded.");
    if (to.name !== column.name) await views(column.name);
    return { sql, notes };
  }

  // Many changes to a schema. Each is worked out by itself, so one that is not
  // possible is told beside it, and which of them are to run is chosen later.
  async match(link: Link, tab: string, schema: string, changes: Change[]): Promise<MatchPlan> {
    const id = ++this.made, steps: MatchPlan["steps"] = [], backups: Backup[] = [];
    for (const { table, to, also } of changes) {
      try {
        const p = await this.#plan(link, { schema, table }, to);
        for (const i of also || []) p.sql.push(...link.ddl.index({ schema, table }, null, i));
        steps.push(p);
      } catch (err) { steps.push({ sql: [], notes: [], no: inWords(err).error }); }
      if (to.what === "table" || backups.some(b => b.table === table)) continue;
      const as = backupName(table);
      backups.push({ table, as, sql: link.ddl.backup({ schema }, table, as), bytes: await link.size(schema, table) });
    }
    const plan = { id, steps, backups };
    if ((this.matches.get(tab)?.id || 0) < id) this.matches.set(tab, { id, plan });
    return plan;
  }
  // The backups come first. What runs is what was shown, less what was not chosen.
  async applyMatch(tab: string, id: number, steps: number[], backups: string[]): Promise<ShapeAnswer> {
    const plan = this.matches.get(tab)?.plan;
    if (!plan || plan.id !== id) throw new Error("That is not what was shown. Look at it again.");
    const chosen = [...new Set(steps)].sort((a, b) => a - b).map(i => plan.steps[i]);
    if (!chosen.length || chosen.some(s => !s || s.no)) throw new Error("That cannot be run. Look at it again.");
    const copies = backups.map(t => plan.backups.find(b => b.table === t));
    if (copies.some(b => !b)) throw new Error("There is no such table to back up.");
    this.plans.set(tab, { id, sql: [...copies.flatMap(b => b!.sql), ...chosen.flatMap(s => s.sql)] });
    return this.apply(tab, id);
  }

  async apply(tab: string, id: number): Promise<ShapeAnswer> {
    const plan = this.plans.get(tab), key = `shape ${tab}`;
    if (!plan || plan.id !== id || !plan.sql.length) throw new Error("That is not what was shown. Look at it again.");
    if (this.busy.has(tab)) throw new Error("It is still running.");
    this.busy.add(tab);
    let link: Link | null = null, ending = false, done = 0;
    try {
      link = await this.open();
      this.running.set(key, link);
      await link.begin();
      for (const sql of plan.sql) { await link.change(sql, []); done++; }
      this.plans.delete(tab);
      ending = true;
      await link.commit();
      return { done: true };
    } catch (err) {
      if (!link) throw err;
      const e = err as { detail?: unknown }, said = inWords(err);
      // Cut off while nothing more could take it back: nobody here can tell. A
      // stop is the server's own word, though one driver has it as the end of the line.
      if (!isStopped(err) && !fromServer(err) && (ending || link.finalEach)) return { unsure: said.error };
      await link.rollback().catch(() => {});
      // The steps before it stay, where nothing can be taken back.
      if (link.finalEach && done) {
        this.plans.delete(tab);
        return { failed: { error: `${done} of ${plan.sql.length} steps ran and stay. ${isStopped(err) ? "Then it was stopped." : said.error}`, partly: done, ...(said.detail ? { detail: said.detail } : {}) } };
      }
      if (isStopped(err)) return { failed: { error: "Stopped. Nothing was changed." } };
      if (WAITED.has(String(codeOf(err)))) return { failed: { error: "This table is in use, so it was not changed. A query tab with a transaction that is not finished does that too. Try again in a moment.", detail: said.error } };
      const detail = [typeof e?.detail === "string" ? e.detail : "", said.detail].filter(Boolean).join("\n");
      return { failed: { error: said.error, ...(detail ? { detail } : {}) } };
    } finally {
      this.busy.delete(tab);
      this.running.delete(key);
      link?.close();
    }
  }
  forget(tab: string): void { this.plans.delete(tab); this.matches.delete(tab); }
}
