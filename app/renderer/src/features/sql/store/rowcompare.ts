// Comparing the rows of two tables. Main reads them and keeps what differs, and a
// page of it is asked for here. Nothing is changed on either side.
import { ROW_PAGE } from "../../../../../db/rules.ts";
import { plain, state, ui, type RowCompareView } from "../../../shared/store/state.ts";
import { sqlOf } from "../../database/store/databases.ts";
import { groupAt, isLive } from "./compare.ts";
import { forgetRowList, noteRows, rowListCame } from "./rowlist.ts";
import type { RowCompareStep, RowKind, SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, LocalGroup } from "../../../../../types/state.ts";

const KINDS: RowKind[] = ["changed", "here", "there"];
export const rowsOf = (t: CompareTab): RowCompareView | null => ui.rowCompares[t.id] || null;
const hereOf = (g: LocalGroup, t: CompareTab): SchemaAt => ({ group: g.id, database: t.database, schema: t.schema });

// Why rows of the one cannot be compared with those of the other, or nothing when they can.
export function whyNoRows(here: SchemaAt, there: SchemaAt): string {
  const [a, b] = [here, there].map(s => sqlOf(groupAt(s))?.link);
  if (!a?.open || !b?.open) return "Connect to both first.";
  return "";
}

export async function compareRows(g: LocalGroup, t: CompareTab): Promise<void> {
  const here = hereOf(g, t);
  if (!t.one || whyNoRows(here, t.there)) return;
  // A new one each time, so that an older run finds itself out.
  ui.rowCompares[t.id] = { busy: true, stopped: false, error: null, no: "", without: plain(t.without), step: { changed: 0, here: 0, there: 0, same: 0, read: [0, 0] }, done: null, page: 0, shown: null, at: null, value: null };
  const v = ui.rowCompares[t.id]!;
  const r = await window.owl.databases.rowCompare(t.id, here, plain(t.there), { ...plain(t.one), without: plain(t.without) });
  if (ui.rowCompares[t.id] !== v) return;
  v.busy = false;
  if ("locked" in r) { delete ui.rowCompares[t.id]; return; }
  if (r.error !== undefined) { if (!v.stopped) v.error = r; return showRows(t, t.show, v.page); }
  if (r.no !== undefined) { v.no = r.no; return; }
  v.done = r;
  v.step = r;
  noteRows(g, t, r);
  // Where there is something to see, unless that was looked at already.
  showRows(t, r[t.show] ? t.show : KINDS.find(k => r[k]) || t.show, r[t.show] ? v.page : 0);
}
export async function showRows(t: CompareTab, kind: RowKind, page = 0): Promise<void> {
  const v = rowsOf(t);
  if (!v) return;
  if (t.show !== kind || v.page !== page) Object.assign(v, { at: null, value: null });
  t.show = kind;
  v.page = page;
  const r = await window.owl.databases.rowComparePage(t.id, kind, page);
  // Another one was asked for meanwhile.
  if (rowsOf(t) !== v || t.show !== kind || v.page !== page || "locked" in r) return;
  if (r.error !== undefined) { if (!v.busy) v.error ||= r; return; }
  v.shown = { kind, page: r };
}
export function rowsCame(id: string, step: RowCompareStep): void {
  if (rowListCame(id, step)) return;
  const v = ui.rowCompares[id];
  if (!v?.busy) return;
  v.step = step;
  const s = state.groups.flatMap(g => g.tabs).find((x): x is CompareTab => x.kind === "compare" && x.id === id);
  // A page that is not full yet gets what was found since.
  if (s && (v.shown?.kind !== s.show || (v.shown.page.rows.length < ROW_PAGE && v.shown.page.kept < step[s.show]))) showRows(s, s.show, v.page);
}
export function stopRows(t: CompareTab): void { const v = rowsOf(t); if (v?.busy) { v.stopped = true; window.owl.databases.stopRowCompare(t.id, false); } }
export function forgetRows(id: string): void { forgetRowList(id); if (ui.rowCompares[id]) { delete ui.rowCompares[id]; window.owl.databases.stopRowCompare(id, true); } }

// Both values of one cell, as much of them as was kept.
export async function seeRow(t: CompareTab, at: RowCompareView["at"]): Promise<void> {
  const v = rowsOf(t);
  if (!v) return;
  v.at = at;
  if (!at) { v.value = null; return; }
  const r = await window.owl.databases.rowCompareValue(t.id, t.show, v.page * ROW_PAGE + at.row, at.column);
  if (rowsOf(t) !== v || v.at?.row !== at.row || v.at.column !== at.column || "locked" in r) return;
  v.value = r.error !== undefined ? null : r;
}
