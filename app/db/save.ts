// Saving rows that were changed, in the process of the connection. What it is
// going to run is made once and kept: that is what you are shown, and what
// runs. It has a connection to itself, so a transaction never holds anything
// else, and ends with it whatever happens.
import type { Clash, DbCell, DbColumn, Review, RowChange, SaveAnswer, TableChanges } from "../types/db.ts";
import { codeOf } from "../errors.ts";
import type { Link } from "./link.ts";
import { withBytes, type Wheres } from "./picked.ts";
import { inWords } from "./plain.ts";
import { deleteSql, heldSql, insertSql, toCell, updateSql, type Change } from "./sql.ts";

interface Step extends Change { row?: Omit<RowChange, "set"> }
interface Plan { id: number; at: TableChanges; columns: DbColumn[]; steps: Step[]; atomic: boolean }

const same = (a: DbCell, b: DbCell): boolean => {
  if (a === null || b === null || typeof a === "string" || typeof b === "string") return a === b;
  if ("cut" in a) return "cut" in b && a.cut === b.cut;
  if ("big" in a) return "big" in b && a.big === b.big;
  return "bytes" in b && a.bytes === b.bytes && a.head === b.head;
};
export const WAITED = new Set(["55P03", "ER_LOCK_WAIT_TIMEOUT"]);
// Whether it was the server that said so, and not the line that broke.
export function fromServer(err: unknown): boolean {
  const e = err as { severity?: unknown; fatal?: unknown; errno?: unknown };
  return e?.severity === "ERROR" || (typeof e?.errno === "number" && e.fatal === false);
}

export class Saver {
  open: () => Promise<Link>;
  plans = new Map<string, Plan>();
  busy = new Set<string>();
  made = 0;
  constructor(open: () => Promise<Link>) { this.open = open; }

  // `link` is only asked about the table. Nothing is changed.
  async review(link: Link, tab: string, at: TableChanges, files: Wheres = {}): Promise<Review> {
    if (this.busy.has(tab)) throw new Error("It is still saving.");
    const d = link.dialect, columns = await link.columns(at.schema, at.table);
    if (!columns.some(c => c.key)) throw new Error("This table has no primary key, so its rows cannot be changed here.");
    const all = withBytes(at, files, Object.keys(files).length ? await link.largest() : null);
    // What is deleted goes first: a new row may have its key.
    const steps: Step[] = [...at.gone.map(row => ({ ...deleteSql(d, at, columns, row.key), row })),
                           ...all.changed.map((row, i) => ({ ...updateSql(d, at, columns, row), row: at.changed[i] })),
                           ...all.added.map(row => insertSql(d, at, columns, row))];
    if (!steps.length) throw new Error("There is nothing to save.");
    const plan: Plan = { id: ++this.made, at, columns, steps, atomic: await link.atomic(at.schema, at.table) };
    this.plans.set(tab, plan);
    return { id: plan.id, sql: steps.map(s => s.shown), atomic: plan.atomic };
  }

  async apply(tab: string, id: number): Promise<SaveAnswer> {
    const plan = this.plans.get(tab);
    if (!plan || plan.id !== id) throw new Error("That is not what was shown. Look at it again.");
    if (this.busy.has(tab)) throw new Error("It is still saving.");
    this.busy.add(tab);
    let link: Link | null = null;
    try {
      link = await this.open();
      return await this.#run(link, plan, () => this.plans.delete(tab));
    } finally {
      this.busy.delete(tab);
      link?.close();                 // and with it whatever was not made final
    }
  }

  async #run(link: Link, plan: Plan, over: () => void): Promise<SaveAnswer> {
    let at: Step | null = null, done = 0;
    try {
      await link.begin();
      const clashes: Clash[] = [];
      for (const s of plan.steps) if (s.row) { at = s; const c = await this.#clash(link, plan, s.row); if (c) clashes.push(c); }
      if (clashes.length) { await link.rollback(); return { clashes }; }
      for (const s of plan.steps) {
        at = s;
        const n = await link.change(s.sql, s.params);
        if (n !== 1) throw new Error(`It would have been ${n} rows and not one, so it was stopped.`);
        done++;
      }
    } catch (err) {
      await link.rollback().catch(() => {});
      const said = WAITED.has(String(codeOf(err))) ? { error: "Somebody else is changing one of these rows. Try again in a moment.", detail: inWords(err).error } : inWords(err);
      return { failed: { ...said, ...(at ? { sql: at.shown } : {}), ...(plan.atomic ? {} : { partly: done }) } };
    }
    over();
    try { await link.commit(); }
    catch (err) {
      const said = inWords(err);
      // Some rules are only looked at now, and then all of it is taken back.
      // Cut off instead, nobody here can tell.
      return fromServer(err) ? { failed: said } : { unsure: said.error };
    }
    return { saved: done };
  }

  // What is different from what was on screen, if anything is.
  async #clash(link: Link, { at, columns }: Plan, row: Omit<RowChange, "set">): Promise<Clash | null> {
    const names = Object.keys(row.full), { sql, params } = heldSql(link.dialect, at, columns, row.key, names);
    const [got] = await link.rows(sql, params);
    if (!got) return { key: row.key, now: null, full: {} };
    const now = columns.map((c, i): [string, DbCell] => [c.name, toCell(got[i], c)]);
    const full = names.map((n, i): [string, string | null] => [n, got[columns.length + i]]);
    const fine = now.every(([n, v]) => !Object.hasOwn(row.was, n) || same(row.was[n], v)) && full.every(([n, v]) => row.full[n] === v);
    return fine ? null : { key: row.key, now: Object.fromEntries(now), full: Object.fromEntries(full) };
  }

  forget(tab: string): void { this.plans.delete(tab); }
}
