// Making the rows of one table like those of the other, from a comparison: run on the
// database, or saved to a file. Main has the rows and makes the SQL.
import { reactive } from "vue";
import { ui } from "../../../shared/store/state.ts";
import { unsavedIn } from "./edits.ts";
import { groupAt, isLive, tabsAt } from "./compare.ts";
import { copiedAtFirst } from "../dbcompare.ts";
import { compareRows, rowsOf } from "./rowcompare.ts";
import { loadObjects, reload } from "./tables.ts";
import type { RowApplyAnswer, RowApplyPlan, RowApplyStep, RowOp, SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, LocalGroup } from "../../../../../types/state.ts";

export interface RowApplying {
  group: LocalGroup;
  tab: CompareTab;
  into: "there" | "here";           // the side that is changed
  plan: RowApplyPlan | null;
  ops: RowOp[];
  copy: string[];                   // its table, when it is backed up first
  running: { what: "apply" | "save"; step: RowApplyStep | null; stopping: boolean } | null;
  saved: { path: string; bytes: number } | null;
  over: boolean;                    // nobody can tell how it ended, so it is not run again
  left: string[];
  bad: { error: string; detail?: string } | null;
}
export const rowTarget = (g: LocalGroup, t: CompareTab, into: "there" | "here"): SchemaAt => (into === "there" ? t.there : { group: g.id, database: t.database, schema: t.schema });

export function whyNoRowApply(g: LocalGroup, t: CompareTab): string {
  const v = rowsOf(t);
  if (!isLive(rowTarget(g, t, "here")) || !isLive(t.there)) return "Connect to both first.";
  if (!v?.done || v.busy) return "Compare all of their rows first.";
  if (v.without.join("\0") !== t.without.join("\0")) return "You chose other columns. Compare again first.";
  return v.step.changed + v.step.here + v.step.there ? "" : "Their rows are the same.";
}
export async function openRowApply(g: LocalGroup, t: CompareTab, into: "there" | "here" = "there"): Promise<void> {
  if (whyNoRowApply(g, t) || ui.rowApplying?.running) return;
  const x: RowApplying = reactive({ group: g, tab: t, into, plan: null, ops: [], copy: [], running: null, saved: null, over: false, left: [], bad: null }) as RowApplying;
  ui.rowApplying = x;
  const r = await window.owl.databases.rowApplyPlan(t.id, into);
  if (ui.rowApplying !== x || "locked" in r) return;
  if (r.error !== undefined) { x.bad = r; return; }
  x.plan = r;
  // What deletes is never chosen for you.
  x.ops = (["update", "add"] as const).filter(o => r.ops[o].rows && !r.ops[o].no);
  x.copy = copiedAtFirst([r.backup]);
}
const wishOf = (x: RowApplying) => ({ id: x.plan!.id, ops: [...x.ops], backup: x.copy.length > 0 });

export async function runRowApply(): Promise<void> {
  const x = ui.rowApplying;
  if (!x?.plan || x.plan.no || x.running || x.over || !x.ops.length) return;
  const at = rowTarget(x.group, x.tab, x.into), g = groupAt(at), table = x.plan.backup.table;
  if (!g) return;
  if (unsavedIn(tabsAt(at, [table]))) { x.bad = { error: "You have changed rows of this table and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, saved: null, left: [], running: { what: "apply", step: null, stopping: false } });
  const r = await window.owl.databases.rowApply(x.tab.id, wishOf(x));
  x.running = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended it." }; return; }
  if (!("done" in r)) {
    const a: Exclude<RowApplyAnswer, { done: unknown }> | { error: string; detail?: string } = r;
    if ("unsure" in a) { x.over = true; x.bad = { error: "The connection was cut while the rows were being kept, so OwlShell cannot tell whether they were. Look before you try again.", detail: a.unsure }; }
    else if ("failed" in a) { x.bad = a.failed; x.left = a.left; }
    else x.bad = a;
    return;
  }
  const n = (k: number, what: string) => (k ? [`${k.toLocaleString("en")} ${what}`] : []);
  x.tab.said = `${[...n(r.done.update, "updated"), ...n(r.done.add, "added"), ...n(r.done.remove, "deleted")].join(", ")} in ${g.name}.${r.done.backup ? ` Backed up as ${r.done.backup}.` : ""}`;
  if (ui.rowApplying === x) ui.rowApplying = null;
  if (!isLive(at)) return;
  loadObjects(g, at.database, at.schema);
  for (const t of tabsAt(at, [table])) reload(g, t);
  if (x.group.tabs.includes(x.tab)) compareRows(x.group, x.tab);
}
export async function saveRowApply(): Promise<void> {
  const x = ui.rowApplying;
  if (!x?.plan || x.running || !x.ops.length) return;
  Object.assign(x, { bad: null, saved: null, running: { what: "save", step: null, stopping: false } });
  const r = await window.owl.databases.saveRowApply(x.tab.id, wishOf(x));
  x.running = null;
  if ("locked" in r || "canceled" in r) return;
  if ("done" in r) x.saved = r.done; else x.bad = "failed" in r ? r.failed : r;
}
export function rowApplyCame(id: string, step: RowApplyStep): void { const x = ui.rowApplying; if (x?.tab.id === id && x.running) x.running.step = step; }
export function stopRowApply(): void { const x = ui.rowApplying; if (x?.running) { x.running.stopping = true; window.owl.databases.stopRowApply(x.tab.id); } }
export function closeRowApply(): void { const x = ui.rowApplying; if (x && !x.running) { ui.rowApplying = null; window.owl.databases.stopRowApply(x.tab.id); } }
