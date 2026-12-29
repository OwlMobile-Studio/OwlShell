// Copying collections to another place. One at a time, in a dialog that stays until it
// is done: the documents pass through the app, so it ends with the window.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { countDocEdits } from "./docedits.ts";
import { docsOf, loadCollections } from "./collections.ts";
import { reloadDocs } from "./docs.ts";
import { groupAt } from "../../sql/store/compare.ts";
import type { DocCopyAnswer, DocCopyPlan, DocCopyStep, DocCopyWish, DocObject } from "../../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../../types/state.ts";

export interface DocCopying {
  group: LocalGroup; database: string;
  collection: string | null;        // null to choose from all of them
  list: DocObject[];
  wish: DocCopyWish | null;         // what the plan is for
  plan: DocCopyPlan | null;
  planning: boolean;
  running: (DocCopyStep & { stopping: boolean }) | null;
  answer: DocCopyAnswer | null;
  bad: { error: string; detail?: string } | null;
}
const JOB = "doccopy";
const tabsIn = (g: LocalGroup, database: string, names: string[]): DocTab[] => g.tabs.filter((t): t is DocTab => t.kind === "docs" && t.database === database && names.includes(t.collection));
export const unsavedDocs = (g: LocalGroup, database: string, names: string[]): boolean => tabsIn(g, database, names).some(t => countDocEdits(t.id) > 0);
const ORDER = { collection: 0, timeseries: 1, view: 2 };

export function openDocCopy(group: LocalGroup, database: string, collection: string | null): void {
  const all = docsOf(group)?.in[database]?.list || [], list = all.filter(o => collection === null || o.name === collection).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  if (ui.docCopying?.running || !databaseOf(group)?.link?.open || !list.length) return;
  const x: DocCopying = { group, database, collection, list, wish: null, plan: null, planning: false, running: null, answer: null, bad: null };
  ui.docCopying = reactive(x) as DocCopying;
}
let turn = 0;
export async function planDocCopy(wish: DocCopyWish | null): Promise<void> {
  const x = ui.docCopying, mine = ++turn;
  if (!x || x.running || x.answer) return;
  Object.assign(x, { bad: null, wish, planning: !!wish, ...(wish ? {} : { plan: null }) });
  if (!wish) return;
  const r = await window.owl.databases.docCopyPlan(JOB, plain(wish));
  if (mine !== turn || ui.docCopying !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.plan = null; x.bad = r; } else x.plan = r;
}
export async function runDocCopy(): Promise<void> {
  const x = ui.docCopying, to = x?.wish?.to, g = to && groupAt({ ...to, schema: "" });
  if (!x?.plan || x.plan.no || !x.wish || !to || !g || x.running || x.planning) return;
  const names = x.plan.items.filter(i => i.as === "add").map(i => i.to), { fresh } = x.wish;
  if (unsavedDocs(g, to.database, names)) { x.bad = { error: "You have changed documents of these collections there and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, running: { name: "", nth: 0, of: 1, docs: 0, about: null, doing: "docs", stopping: false } });
  const r = await window.owl.databases.docCopy(JOB, x.plan.id);
  x.running = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended the copy. A part of it may be at the destination, so look there." }; x.plan = null; return; }
  if ("error" in r && r.error !== undefined) { x.bad = r; x.plan = null; return; }
  x.answer = r;
  if (!databaseOf(g)?.link?.open) return;
  const l = docsOf(g);
  if (fresh) { if ("done" in r && l && !l.open.includes(to.database)) l.open.push(to.database); else if (!("done" in r)) return; }
  loadCollections(g, to.database);
  for (const t of tabsIn(g, to.database, names)) reloadDocs(g, t);
}
export function docCopyCame(job: string, s: DocCopyStep): void { const r = ui.docCopying?.running; if (job === JOB && r) Object.assign(r, s); }
export function stopDocCopy(): void { const r = ui.docCopying?.running; if (r) { r.stopping = true; window.owl.databases.docCopyStop(JOB); } }
export function closeDocCopy(): void { if (ui.docCopying && !ui.docCopying.running) { ui.docCopying = null; turn++; window.owl.databases.docCopyStop(JOB); } }
// Back to the choices.
export function againDocCopy(): void { if (ui.docCopying) Object.assign(ui.docCopying, { answer: null, bad: null, plan: null }); }
