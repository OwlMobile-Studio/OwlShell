// The tab of an aggregation. It is a query tab whose text is its steps, so they are
// kept, encrypted and forgotten just as SQL is.
import { reactive } from "vue";
import { ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { docsOf, loadCollections } from "./collections.ts";
import { loadDocuments, sqlDocs } from "./docs.ts";
import { openQuery, typeSql } from "../../sql/store/queries.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { bodyText, readBody } from "../steps.ts";
import { keyOf } from "../../../shared/util.ts";
import type { DocSteps, DocStep, DocWrite } from "../../../../../types/db.ts";
import type { LocalGroup, QueryTab } from "../../../../../types/state.ts";

export function openSteps(g: LocalGroup, database: string, collection: string, steps: DocStep[]): QueryTab {
  const names = new Set(g.tabs.map(t => t.name)), base = `${collection} steps`;
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
  return openQuery(g, { name, database, steps: true, sql: bodyText({ collection, steps }) });
}
export const setSteps = (g: LocalGroup, t: QueryTab, b: DocSteps): void => typeSql(g, t, bodyText(b));
export async function runSteps(g: LocalGroup, t: QueryTab): Promise<void> {
  const b = readBody(t.sql), d = sqlDocs(t);
  if (!b.collection || ui.docViews[t.id]?.busy) return;
  Object.assign(d, { collection: b.collection, steps: b.steps, names: undefined, page: 0 });
  delete ui.docViews[t.id];
  await loadDocuments(g, d, true);
}
export const sampleSteps = (g: LocalGroup, t: QueryTab) => window.owl.databases.docSample(g.id, t.database, t.id, readBody(t.sql));
export async function copySteps(g: LocalGroup, t: QueryTab): Promise<void> {
  const r = await window.owl.databases.docStepsText(g.id, t.database, readBody(t.sql));
  if ("locked" in r) return;
  if (r.error !== undefined) alert(r.typed?.step === undefined ? r.error : `Step ${r.typed.step + 1}: ${r.error}`);
  else await navigator.clipboard.writeText(r.text).catch(() => alert("That could not be copied."));
}

// ---- writing it to a collection. Asked first, with what is replaced by its name.
export interface StepsWriting { group: LocalGroup; tab: QueryTab; target: DocWrite | null; busy: boolean; bad: { error: string; detail?: string } | null; over: boolean }
export async function askWrite(g: LocalGroup, t: QueryTab): Promise<void> {
  if (ui.writing?.busy) return;
  const w: StepsWriting = reactive({ group: g, tab: t, target: null, busy: true, bad: null, over: false });
  ui.writing = w;
  const r = await window.owl.databases.docTarget(g.id, t.database, t.id, readBody(t.sql));
  w.busy = false;
  if ("locked" in r) { ui.writing = null; return; }
  if (r.error !== undefined) w.bad = { ...r, error: r.typed?.step === undefined ? r.error : `Step ${r.typed.step + 1}: ${r.error}` }; else w.target = r;
}
export async function writeSteps(): Promise<void> {
  const w = ui.writing;
  if (!w?.target || w.busy || w.over) return;
  Object.assign(w, { busy: true, bad: null });
  const r = await window.owl.databases.docWrite(w.group.id, w.tab.database, w.tab.id, w.target.id);
  Object.assign(w, { busy: false, over: true });
  if ("locked" in r) return;
  if ("error" in r && r.error !== undefined) w.bad = r;
  else if ("unsure" in r) w.bad = { error: "The connection was cut, so OwlShell cannot tell whether it was written. Look at the collection before you run it again.", detail: r.unsure };
  else {
    if (ui.writing === w) ui.writing = null;
    showToast({ key: keyOf(w.tab), title: `Written to ${w.target.collection}`, body: "" });
  }
  if (databaseOf(w.group)?.link?.open && docsOf(w.group)?.in[w.target.database]) loadCollections(w.group, w.target.database);
}
