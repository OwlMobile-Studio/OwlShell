// Tables, and results, into files. Like a copy: one at a time, in a dialog that stays until it is done.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { sqlOf } from "../../database/store/databases.ts";
import type { BackupWish, NativePlan, ExportAnswer, ExportPlan, ExportWish, ResultQuery } from "../../../../../types/db.ts";
import type { SqlProduct } from "../../../../../types/ipc.ts";
import type { LocalGroup, QueryTab, TableTab } from "../../../../../types/state.ts";

export interface Exporting {
  group: LocalGroup;
  database: string;
  schema: string;
  product: SqlProduct;
  table: string | null;             // or null to choose from all of them
  tables: { name: string; rows: number | null }[];
  result: { tab: string; sort: ResultQuery["sort"] } | null;     // of SQL of your own. `table` is then its tab's name
  query: string | null;             // SQL of your own that was never run here, as the dialog first shows it. Its tab's name as well
  plan: ExportPlan | null;
  tool: NativePlan | null;          // instead, when the program of the database makes the file
  planning: boolean;
  asking: boolean;                  // where to save it
  running: { table: string; nth: number; of: number; rows: number; about: number | null; stopping: boolean } | null;
  answer: Extract<ExportAnswer, { done: unknown }>["done"] | null;
  busy: { lines: string[]; stopping: boolean } | null;     // that program, and what it says
  saved: { path: string; bytes: number } | null;
  bad: { error: string; detail?: string } | null;
}
export const JOB = "export";
export function openExport(group: LocalGroup, database: string, schema: string, table: string | null, tables: Exporting["tables"], result: Exporting["result"] = null, query: string | null = null): void {
  const link = sqlOf(group)?.link;
  if (ui.exporting?.running || ui.exporting?.asking || !link?.open) return;
  ui.exporting = reactive({ group, database, schema, product: link.product, table, tables, result, query, plan: null, tool: null, planning: false, asking: false, running: null, answer: null, busy: null, saved: null, bad: null });
}
// In the order that is on screen.
export function exportResult(g: LocalGroup, t: QueryTab | TableTab): void {
  const v = ui.results[t.id];
  if (v?.page && !v.busy) openExport(g, t.database, "", t.name, [{ name: t.name, rows: v.ran?.total ?? null }], { tab: t.id, sort: plain(v.shown.sort) });
}
// SQL of your own, straight into a file: it is never run here, so a result of any
// size can be written. What is in the editor is filled in, and can be changed in
// the dialog before it runs.
export function exportQuery(g: LocalGroup, t: QueryTab, sql: string): void {
  const text = sql.trim();
  if (text) openExport(g, t.database, "", t.name, [{ name: t.name, rows: null }], null, text);
}
let turn = 0;
// The old one stays to be looked at while the next is made, but cannot be run.
export async function planExport(wish: ExportWish): Promise<void> {
  const x = ui.exporting, mine = ++turn;
  if (!x || x.running || x.asking || x.answer || x.saved) return;
  Object.assign(x, { bad: null, planning: true, tool: null });
  const r = await window.owl.databases.exportPlan(JOB, plain(wish));
  if (mine !== turn || ui.exporting !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.plan = null; x.bad = r; } else x.plan = r;
}
export async function planTool(wish: BackupWish): Promise<void> {
  const x = ui.exporting, mine = ++turn;
  if (!x || x.running || x.asking || x.answer || x.saved) return;
  Object.assign(x, { bad: null, planning: true });
  const r = await window.owl.databases.backupPlan(JOB, plain(wish));
  if (mine !== turn || ui.exporting !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.tool = null; x.bad = r; } else x.tool = r;
}
export async function runTool(): Promise<void> {
  const x = ui.exporting;
  if (!x?.tool || x.tool.no || x.planning || x.asking) return;
  Object.assign(x, { bad: null, asking: true, busy: { lines: [], stopping: false } });
  const r = await window.owl.databases.backup(JOB, x.tool.id);
  Object.assign(x, { asking: false, busy: null });
  if ("locked" in r) x.bad = { error: "OwlShell was locked, which ended the export." };
  else if (r.error !== undefined) x.bad = r;
  else if ("failed" in r) x.bad = { ...r.failed, error: `${/[.!?]$/.test(r.failed.error) ? r.failed.error : `${r.failed.error}.`} No file was made.` };
  else if ("done" in r) x.saved = r.done;
}
export function stopTool(): void { const b = ui.exporting?.busy; if (b) { b.stopping = true; window.owl.databases.stopNative(JOB); } }
export const changingExport = (): void => { const x = ui.exporting; if (x && !x.running && !x.asking && !x.answer && !x.saved) { turn++; x.planning = true; } };
export async function runExport(): Promise<void> {
  const x = ui.exporting;
  if (!x?.plan || x.plan.no || x.planning || x.running || x.asking) return;
  Object.assign(x, { bad: null, asking: true });
  const r = await window.owl.databases.export(JOB, x.plan.id);
  Object.assign(x, { asking: false, running: null });
  if ("locked" in r) x.bad = { error: "OwlShell was locked, which ended the export." };
  else if (r.error !== undefined) x.bad = r;
  else if ("failed" in r) x.bad = r.failed;
  else if ("done" in r) x.answer = r.done;
}
export function exportCame(job: string, table: string, nth: number, rows: number): void {
  const x = ui.exporting;
  if (job !== JOB || !x || !(x.asking || x.running)) return;
  x.running = { table, nth, of: x.plan?.tables.length || 1, rows, about: x.plan?.tables.find(t => t.name === table)?.rows ?? null, stopping: x.running?.stopping || false };
}
export function stopExport(): void { const r = ui.exporting?.running; if (r) { r.stopping = true; window.owl.databases.stopExport(JOB); } }
export const showExport = (): void => window.owl.databases.showExport();
export function closeExport(): void { const x = ui.exporting; if (x && !x.running && !x.asking) { ui.exporting = null; turn++; window.owl.databases.stopExport(JOB); window.owl.databases.stopNative(JOB); } }
