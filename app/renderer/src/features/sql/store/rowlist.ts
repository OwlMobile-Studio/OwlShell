// Comparing the rows of all tables of two schemas, one table after another. Only how
// many differ is counted. To see which, one table is opened in a tab of its own.
import { ui, type RowListItem, type RowListView } from "../../../shared/store/state.ts";
import { select } from "../../groups/store/tabs.ts";
import { isLive, openCompare } from "./compare.ts";
import { whyNoRows } from "./rowcompare.ts";
import { isBackup, pairUp } from "../dbcompare.ts";
import type { RowCompareStep, SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, LocalGroup } from "../../../../../types/state.ts";

const JOB = " all", hereOf = (g: LocalGroup, t: CompareTab): SchemaAt => ({ group: g.id, database: t.database, schema: t.schema });
export const rowListOf = (t: CompareTab): RowListView | null => ui.rowLists[t.id] || null;

export async function compareAllRows(g: LocalGroup, t: CompareTab): Promise<void> {
  const here = hereOf(g, t), sides = [here, { ...t.there }], job = t.id + JOB;
  if (t.one || whyNoRows(here, t.there)) return;
  // A new one each time, so that an older run finds itself out.
  ui.rowLists[t.id] = { busy: true, stopped: false, error: null, items: [], at: null };
  const v = ui.rowLists[t.id]!, mine = () => ui.rowLists[t.id] === v;
  const lists = await Promise.all(sides.map(s => window.owl.databases.objects(s.group, s.database, s.schema)));
  if (!mine()) return;
  const names: string[][] = [];
  for (const r of lists) {
    if ("locked" in r) { delete ui.rowLists[t.id]; return; }
    if (r.error !== undefined) { Object.assign(v, { busy: false, error: r }); return; }
    names.push(r.objects.filter(o => o.kind === "table" && !isBackup(o.name)).map(o => o.name));
  }
  v.items = pairUp(names[0], names[1]).map(p => ({ ...p, step: null, done: false, no: "" }));
  for (const [i, item] of v.items.entries()) {
    if (item.here === null || item.there === null) continue;
    if (v.stopped) break;
    v.at = i;
    const r = await window.owl.databases.rowCompare(job, here, { ...t.there }, { here: item.here, there: item.there, without: [], count: true });
    if (!mine()) return;
    if ("locked" in r) { delete ui.rowLists[t.id]; return; }
    if (r.error !== undefined) {
      if (v.stopped) break;
      if (!sides.every(isLive)) { Object.assign(v, { busy: false, at: null, error: { error: "The connection was closed." } }); return; }
      Object.assign(item, { no: r.error, bad: true });        // said beside its name, and the others go on
    } else if (r.no !== undefined) item.no = r.no;
    else Object.assign(item, { step: r, done: true });
  }
  Object.assign(v, { busy: false, at: null });
}
export function rowListCame(id: string, step: RowCompareStep): boolean {
  if (!id.endsWith(JOB)) return false;
  const v = ui.rowLists[id.slice(0, -JOB.length)];
  if (v?.busy && v.at !== null) v.items[v.at].step = step;
  return true;
}
export function stopRowList(t: CompareTab): void { const v = rowListOf(t); if (v?.busy) { v.stopped = true; window.owl.databases.stopRowCompare(t.id + JOB, false); } }
export function forgetRowList(id: string): void { if (ui.rowLists[id]) { delete ui.rowLists[id]; window.owl.databases.stopRowCompare(id + JOB, true); } }

// One table that was compared by itself is as new in the lists that have it, such as
// after its rows were applied. Not when columns were left out, which the list never does.
const samePlace = (a: CompareTab, b: CompareTab): boolean => a.database === b.database && a.schema === b.schema && a.there.group === b.there.group && a.there.database === b.there.database && a.there.schema === b.there.schema;
export function noteRows(g: LocalGroup, t: CompareTab, step: RowCompareStep): void {
  if (!t.one || t.without.length) return;
  for (const x of g.tabs) {
    const v = x.kind === "compare" && !x.one && samePlace(x, t) ? rowListOf(x) : null, i = v?.items.findIndex(o => o.here === t.one!.here && o.there === t.one!.there) ?? -1;
    if (v && i >= 0 && v.at !== i) { const { changed, here, there, same, read } = step; Object.assign(v.items[i], { step: { changed, here, there, same, read }, done: true, no: "", bad: undefined }); }
  }
}

// The tab of one of them, which is there already when it was looked at before.
export function openRowsOf(g: LocalGroup, t: CompareTab, i: RowListItem): void {
  if (i.here === null || i.there === null) return;
  const one = { here: i.here, there: i.there }, had = g.tabs.find((x): x is CompareTab => x.kind === "compare" && samePlace(x, t) && x.one?.here === one.here && x.one.there === one.there);
  if (had) { had.side = "rows"; select(had); } else openCompare(g, hereOf(g, t), { ...t.there }, one, "rows");
}
