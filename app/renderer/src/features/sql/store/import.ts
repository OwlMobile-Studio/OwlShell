// A CSV or JSON file into a table. Like a copy: one at a time, in a dialog that stays until it is done.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { unsavedIn } from "./edits.ts";
import { tabsAt } from "./compare.ts";
import { loadObjects, reload } from "./tables.ts";
import type { ImportAnswer, ImportPlan, ImportWish } from "../../../../../types/db.ts";
import type { LocalGroup } from "../../../../../types/state.ts";

export interface Importing {
  group: LocalGroup;
  database: string;
  schema: string;
  table: string | null;              // null for a new one
  file: string;
  bytes: number;
  plan: ImportPlan | null;
  planning: boolean;
  running: { rows: number; part: number; out: number; stopping: boolean } | null;
  answer: ImportAnswer | null;
  saved: { path: string } | "saving" | null;     // the rows that were left out
  bad: { error: string; detail?: string } | null;
}
const JOB = "import";
let turn = 0, choosing = false;
// The file first: there is nothing to say of it before that.
export async function openImport(group: LocalGroup, database: string, schema: string, table: string | null): Promise<void> {
  if (ui.importing || choosing || !databaseOf(group)?.link?.open) return;
  choosing = true;
  const r = await window.owl.databases.openImport(JOB).finally(() => { choosing = false; });
  if ("locked" in r) return;
  if (r.error !== undefined) { alert(`The file could not be opened.\n\n${r.error}`); return; }
  if (r.canceled) return;
  ui.importing = reactive({ group, database, schema, table, file: r.file, bytes: r.bytes, plan: null, planning: false, running: null, answer: null, saved: null, bad: null });
}
// The old one stays to be looked at while the next is made, but cannot be run.
export async function planImport(wish: ImportWish): Promise<void> {
  const x = ui.importing, mine = ++turn;
  if (!x || x.running || x.answer) return;
  Object.assign(x, { bad: null, planning: true });
  const r = await window.owl.databases.importPlan(JOB, plain(wish));
  if (mine !== turn || ui.importing !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.plan = null; x.bad = r; } else x.plan = r;
}
export async function runImport(): Promise<void> {
  const x = ui.importing;
  if (!x?.plan || x.plan.no || x.planning || x.running) return;
  const tabs = tabsAt({ group: x.group.id, database: x.database, schema: x.schema }, x.table === null ? [] : [x.table]);
  if (unsavedIn(tabs)) { x.bad = { error: "You have changed rows of this table and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, running: { rows: 0, part: 0, out: 0, stopping: false } });
  const r = await window.owl.databases.import(JOB, x.plan.id);
  x.running = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended the import." }; return; }
  if (r.error !== undefined) { x.bad = r; x.plan = null; return; }
  x.answer = r;
  if (!databaseOf(x.group)?.link?.open) return;
  loadObjects(x.group, x.database, x.schema);
  for (const t of tabs) reload(x.group, t);
}
export function importCame(job: string, rows: number, part: number, out: number): void {
  const r = ui.importing?.running;
  if (job === JOB && r) Object.assign(r, { rows, part, out });
}
export function stopImport(): void { const r = ui.importing?.running; if (r) { r.stopping = true; window.owl.databases.stopImport(JOB); } }
export function closeImport(): void { if (ui.importing && !ui.importing.running) { ui.importing = null; turn++; window.owl.databases.stopImport(JOB); } }
export async function saveLeftOut(): Promise<void> {
  const x = ui.importing;
  if (!x || x.saved === "saving") return;
  const was = x.saved;
  Object.assign(x, { bad: null, saved: "saving" });
  const r = await window.owl.databases.saveLeftOut(JOB);
  x.saved = "path" in r && r.path ? { path: r.path } : was;
  if (!("locked" in r) && r.error !== undefined) x.bad = r;
}
// Back to the choices, with the same file.
export function againImport(): void { if (ui.importing) Object.assign(ui.importing, { answer: null, bad: null, plan: null }); }
