// Copying tables to another place. One at a time, in a dialog that stays until
// it is done: its rows pass through here, so it ends with the window.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { unsavedIn } from "./edits.ts";
import { groupAt, tabsAt } from "./compare.ts";
import { loadObjects, reload, showDatabase } from "./tables.ts";
import { copiedAtFirst } from "../dbcompare.ts";
import type { CopyAnswer, CopyPlan, CopyWish } from "../../../../../types/db.ts";
import type { LocalGroup } from "../../../../../types/state.ts";

export interface Copying {
  group: LocalGroup;
  database: string;
  schema: string;
  table: string | null;             // or null to choose from all of them
  tables: { name: string; rows: number | null }[];
  wish: CopyWish | null;            // what the plan is for
  plan: CopyPlan | null;
  backups: string[];
  planning: boolean;
  running: { table: string; nth: number; of: number; rows: number; about: number | null; stopping: boolean } | null;
  answer: CopyAnswer | null;
  bad: { error: string; detail?: string } | null;
}
const JOB = "copy";
export function openCopy(group: LocalGroup, database: string, schema: string, table: string | null, tables: Copying["tables"]): void {
  if (ui.copying?.running) return;
  ui.copying = reactive({ group, database, schema, table, tables, wish: null, plan: null, backups: [], planning: false, running: null, answer: null, bad: null });
}
let turn = 0;
export async function planCopy(wish: CopyWish | null): Promise<void> {
  const c = ui.copying, mine = ++turn;
  if (!c || c.running || c.answer) return;
  Object.assign(c, { bad: null, wish, planning: !!wish, ...(wish ? {} : { plan: null }) });
  if (!wish) return;
  const was = new Set(c.plan?.tables.flatMap(t => (t.backup ? [t.to] : [])) || []), r = await window.owl.databases.copyPlan(JOB, plain(wish));
  if (mine !== turn || ui.copying !== c) return;
  c.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { c.plan = null; c.bad = r; return; }
  // Choosing one more table does not undo what was chosen for the others.
  const all = r.tables.flatMap(t => (t.backup ? [t.backup] : [])), first = copiedAtFirst(all);
  c.backups = all.filter(b => (was.has(b.table) ? c.backups.includes(b.table) : first.includes(b.table))).map(b => b.table);
  c.plan = r;
}
export async function runCopy(): Promise<void> {
  const c = ui.copying, to = c?.wish?.to, g = to && groupAt(to);
  if (!c?.plan || c.plan.no || !to || !g || c.running || c.planning) return;
  const work = c.plan.tables.filter(t => t.as !== "skip"), names = work.map(t => t.to);
  if (unsavedIn(tabsAt(to, names))) { c.bad = { error: "You have changed rows of these tables and not saved them. Save or revert those first." }; return; }
  Object.assign(c, { bad: null, running: { table: "", nth: 0, of: work.length, rows: 0, about: null, stopping: false } });
  const r = await window.owl.databases.copy(JOB, c.plan.id, [...c.backups]);
  c.running = null;
  if ("locked" in r) { c.bad = { error: "OwlShell was locked, which ended the copy." }; return; }
  if (r.error !== undefined) { c.bad = r; return; }
  c.answer = r;
  if (!databaseOf(g)?.link?.open) return;
  if ("done" in r && r.done.database) { showDatabase(g, r.done.database, to.schema); return; }
  if (c.wish?.fresh) return;
  loadObjects(g, to.database, to.schema);
  for (const t of tabsAt(to, names)) reload(g, t);
}
export function copyCame(job: string, table: string, nth: number, rows: number): void {
  const c = ui.copying;
  if (job !== JOB || !c?.running) return;
  Object.assign(c.running, { table, nth, rows, about: c.plan?.tables.find(t => t.to === table)?.rows ?? null });
}
export function stopCopy(): void { const r = ui.copying?.running; if (r) { r.stopping = true; window.owl.databases.stopCopy(JOB); } }
export function closeCopy(): void { if (ui.copying && !ui.copying.running) { ui.copying = null; turn++; window.owl.databases.stopCopy(JOB); } }
