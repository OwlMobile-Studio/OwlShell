// A .sql file into a database. It is read first, to show what is in it.
import { reactive } from "vue";
import { ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { unsavedIn } from "./edits.ts";
import { loadDatabase, reload } from "./tables.ts";
import type { ScriptAnswer, ScriptPlan } from "../../../../../types/db.ts";
import type { LocalGroup, TableTab } from "../../../../../types/state.ts";

export interface Scripting {
  group: LocalGroup;
  database: string;
  file: string;
  bytes: number;
  plan: ScriptPlan | null;
  busy: { is: "reading" | "running"; statements: number; part: number; stopping: boolean } | null;
  answer: ScriptAnswer | null;
  bad: { error: string; detail?: string } | null;
}
export const SCRIPT = "script";
const JOB = SCRIPT;
let choosing = false;
export async function openScript(group: LocalGroup, database: string): Promise<void> {
  if (ui.scripting || choosing || !databaseOf(group)?.link?.open) return;
  choosing = true;
  const r = await window.owl.databases.openScript(JOB).finally(() => { choosing = false; });
  if ("locked" in r) return;
  if (r.error !== undefined) { alert(`The file could not be opened.\n\n${r.error}`); return; }
  if (!r.canceled) await readScript(group, database, r);
}
// The file was chosen, and is in main.
export async function readScript(group: LocalGroup, database: string, r: { file: string; bytes: number }): Promise<void> {
  const x: Scripting = reactive({ group, database, file: r.file, bytes: r.bytes, plan: null, busy: { is: "reading", statements: 0, part: 0, stopping: false }, answer: null, bad: null });
  ui.scripting = x;
  const p = await window.owl.databases.scriptPlan(JOB, group.id, database);
  const stopped = x.busy?.stopping;
  x.busy = null;
  if (stopped) { closeScript(); return; }
  if ("locked" in p) { x.bad = { error: "OwlShell was locked while it read the file." }; return; }
  if (p.error !== undefined) x.bad = p; else x.plan = p;
}
export async function runScript(): Promise<void> {
  const x = ui.scripting;
  if (!x?.plan || x.plan.no || x.busy || x.answer) return;
  // Any of them can be changed by it.
  const tabs = x.group.tabs.filter((t): t is TableTab => t.kind === "table" && t.database === x.database);
  if (unsavedIn(tabs)) { x.bad = { error: "You have changed rows in this database and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, busy: { is: "running", statements: 0, part: 0, stopping: false } });
  const r = await window.owl.databases.script(JOB, x.plan.id);
  x.busy = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended it." }; x.plan = null; return; }
  if (r.error !== undefined) { x.bad = r; x.plan = null; return; }
  x.answer = r;
  if (!databaseOf(x.group)?.link?.open) return;
  loadDatabase(x.group, x.database);
  for (const t of tabs) reload(x.group, t);
}
export function scriptCame(job: string, statements: number, part: number): void {
  const b = ui.scripting?.busy;
  if (job === JOB && b) Object.assign(b, { statements, part });
}
export function stopScript(): void { const b = ui.scripting?.busy; if (b) { b.stopping = true; window.owl.databases.stopScript(JOB); } }
export function closeScript(): void { if (ui.scripting && !ui.scripting.busy) { ui.scripting = null; window.owl.databases.stopScript(JOB); } }
