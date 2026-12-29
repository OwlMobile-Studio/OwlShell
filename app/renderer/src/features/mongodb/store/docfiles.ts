// Documents into a file, and a file into a collection. Like those of tables: one at a
// time, in a dialog that stays until it is done.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { countDocEdits } from "./docedits.ts";
import { loadCollections } from "./collections.ts";
import { reloadDocs } from "./docs.ts";
import type { DocExportAnswer, DocExportPlan, DocFormat, DocImportAnswer, DocImportPlan, DocImportStep, DocImportWish, DocSource } from "../../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../../types/state.ts";

type Bad = { error: string; detail?: string };
export interface DocExporting {
  group: LocalGroup; database: string; collection: string;
  what: DocSource;
  part: boolean;                    // only what a tab shows, and not all of it
  unsaved: boolean;
  plan: DocExportPlan | null;
  planning: boolean;
  asking: boolean;                  // where to save it
  running: { docs: number; stopping: boolean } | null;
  done: Extract<DocExportAnswer, { done: unknown }>["done"] | null;
  bad: Bad | null;
}
export interface DocImporting {
  group: LocalGroup; database: string;
  collection: string | null;        // null for a new one
  file: string; bytes: number;
  plan: DocImportPlan | null;
  planning: boolean;
  running: (DocImportStep & { stopping: boolean }) | null;
  answer: DocImportAnswer | null;
  bad: Bad | null;
}
const EXPORT = "docexport", IMPORT = "docimport";
const live = (g: LocalGroup): boolean => !!databaseOf(g)?.link?.open;
const tabsOf = (g: LocalGroup, database: string, collection: string): DocTab[] => g.tabs.filter((t): t is DocTab => t.kind === "docs" && t.database === database && t.collection === collection);
let turn = 0, choosing = false;

// ---- out
function start(group: LocalGroup, database: string, collection: string, what: DocSource, part: boolean, unsaved: boolean): void {
  if (ui.docExport?.running || ui.docExport?.asking || !live(group)) return;
  const x: DocExporting = { group, database, collection, what, part, unsaved, plan: null, planning: true, asking: false, running: null, done: null, bad: null };
  ui.docExport = reactive(x) as DocExporting;
}
export const exportCollection = (g: LocalGroup, database: string, collection: string): void => start(g, database, collection, { query: { collection, filter: "", fields: "", sort: "", page: 0, size: 100 } }, false, tabsOf(g, database, collection).some(t => countDocEdits(t.id) > 0));
// What a tab shows, but every page of it.
export function exportDocs(g: LocalGroup, t: DocTab): void {
  const what: DocSource = t.steps ? { steps: { collection: t.collection, steps: t.steps.map(s => ({ ...s })) } } : { query: { collection: t.collection, filter: t.filter, fields: t.fields, sort: t.sort, page: 0, size: t.size, ...(t.skip ? { skip: t.skip } : {}), ...(t.limit ? { limit: t.limit } : {}) } };
  start(g, t.database, t.collection, what, !!(t.steps || t.filter.trim() || t.fields.trim() || t.sort.trim() || t.skip || t.limit), countDocEdits(t.id) > 0);
}
export async function planDocExport(as: DocFormat, gzip: boolean): Promise<void> {
  const x = ui.docExport, mine = ++turn;
  if (!x || x.running || x.asking || x.done) return;
  Object.assign(x, { bad: null, planning: true });
  const r = await window.owl.databases.docExportPlan(EXPORT, plain({ from: { group: x.group.id, database: x.database }, what: x.what, as, gzip }));
  if (mine !== turn || ui.docExport !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.plan = null; x.bad = r; } else x.plan = r;
}
export async function runDocExport(): Promise<void> {
  const x = ui.docExport;
  if (!x?.plan || x.plan.no || x.planning || x.running || x.asking) return;
  Object.assign(x, { bad: null, asking: true });
  const r = await window.owl.databases.docExport(EXPORT, x.plan.id);
  Object.assign(x, { asking: false, running: null });
  if ("locked" in r) x.bad = { error: "OwlShell was locked, which ended the export." };
  else if (r.error !== undefined) x.bad = r;
  else if ("failed" in r) x.bad = { ...r.failed, error: `${/[.!?]$/.test(r.failed.error) ? r.failed.error : `${r.failed.error}.`} No file was made.` };
  else if ("done" in r) x.done = r.done;
}
export function docExportCame(job: string, docs: number): void {
  const x = ui.docExport;
  if (job === EXPORT && x && (x.asking || x.running)) x.running = { docs, stopping: x.running?.stopping || false };
}
export function stopDocExport(): void { const r = ui.docExport?.running; if (r) { r.stopping = true; window.owl.databases.docExportStop(EXPORT); } }
export function closeDocExport(): void { const x = ui.docExport; if (x && !x.running && !x.asking) { ui.docExport = null; turn++; window.owl.databases.docExportStop(EXPORT); } }

// ---- in. The file first: there is nothing to say of it before that.
export async function openDocImport(group: LocalGroup, database: string, collection: string | null): Promise<void> {
  if (ui.docImport || choosing || !live(group)) return;
  choosing = true;
  const r = await window.owl.databases.docImportOpen(IMPORT, group.id, database).finally(() => { choosing = false; });
  if ("locked" in r) return;
  if (r.error !== undefined) { alert(`The file could not be opened.\n\n${r.error}`); return; }
  if (r.canceled) return;
  const x: DocImporting = { group, database, collection, file: r.file, bytes: r.bytes, plan: null, planning: true, running: null, answer: null, bad: null };
  ui.docImport = reactive(x) as DocImporting;
}
export async function planDocImport(wish: DocImportWish): Promise<void> {
  const x = ui.docImport, mine = ++turn;
  if (!x || x.running || x.answer) return;
  Object.assign(x, { bad: null, planning: true });
  const r = await window.owl.databases.docImportPlan(IMPORT, x.group.id, x.database, plain(wish));
  if (mine !== turn || ui.docImport !== x) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.plan = null; x.bad = r; } else x.plan = r;
}
export async function runDocImport(collection: string): Promise<void> {
  const x = ui.docImport;
  if (!x?.plan || x.plan.no || x.planning || x.running) return;
  const tabs = tabsOf(x.group, x.database, collection);
  if (tabs.some(t => countDocEdits(t.id))) { x.bad = { error: "You have changed documents of this collection and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, running: { docs: 0, part: 0, added: 0, replaced: 0, skipped: 0, out: 0, stopping: false } });
  const r = await window.owl.databases.docImport(IMPORT, x.group.id, x.database, x.plan.id);
  x.running = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended the import. Some of the documents may be in the collection." }; x.plan = null; return; }
  if ("error" in r && r.error !== undefined) { x.bad = r; x.plan = null; return; }
  x.answer = r;
  if (!live(x.group)) return;
  loadCollections(x.group, x.database);
  for (const t of tabs) reloadDocs(x.group, t);
}
export function docImportCame(job: string, s: DocImportStep): void { const r = ui.docImport?.running; if (job === IMPORT && r) Object.assign(r, s); }
export function stopDocImport(): void { const r = ui.docImport?.running; if (r) { r.stopping = true; window.owl.databases.docImportStop(IMPORT); } }
export function closeDocImport(): void { if (ui.docImport && !ui.docImport.running) { ui.docImport = null; turn++; window.owl.databases.docImportStop(IMPORT); } }
// Back to the choices, with the same file.
export function againDocImport(): void { if (ui.docImport) Object.assign(ui.docImport, { answer: null, bad: null, plan: null }); }
