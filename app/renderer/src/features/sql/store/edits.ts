// Changing the rows of a table. What was changed waits in here until you save
// it, through a lost connection and the lock, and is never written down.
import { docWhoCount } from "../../mongodb/store/docwho.ts";
import { ruleOpen } from "../../mongodb/store/docmade.ts";
import { reactive, watch } from "vue";
import { allTabs, state, ui } from "../../../shared/store/state.ts";
import { databaseOf, disconnectDatabase } from "../../database/store/databases.ts";
import { inOf, refreshValue, reload, viewOf } from "./tables.ts";
import { countDocEdits } from "../../mongodb/store/docedits.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { keyOf } from "../../../shared/util.ts";
import { blank, changesOf, clashed, count, dropDone, dropLost, idOf, revertCell, savedRows, setCell, summary, toggleGone, type Edits, type Put } from "../dbedits.ts";
import type { Review } from "../../../../../types/db.ts";
import type { LocalGroup, Tab, TableTab } from "../../../../../types/state.ts";

export const editsOf = (t: TableTab): Edits | null => ui.edits[t.id] || null;
// Rules of a collection that were changed count as one, on closing.
export const unsavedIn = (tabs: Tab[]): number => tabs.reduce((n, t) => n + (t.kind === "table" ? count(ui.edits[t.id]) : t.kind === "docs" ? countDocEdits(t.id) : 0), 0);
// Rights and groups of somebody, that were changed and not saved.
export const rightsIn = (tabs: Tab[]): number => tabs.reduce((n, t) => { const e = t.kind === "role" ? ui.roleEdits[t.id] : undefined; return n + (e ? Object.keys(e.rights).length + Object.keys(e.groups).length : 0) + (t.kind === "role" ? docWhoCount(t.id) : 0); }, 0);
export const forgetEdits = (tabs: Tab[]): void => { for (const t of tabs) { delete ui.edits[t.id]; delete ui.docEdits[t.id]; delete ui.roleEdits[t.id]; delete ui.docWho[t.id]; } };
const mine = (t: TableTab): Edits => ui.edits[t.id] ||= blank();
const settle = (t: TableTab): void => { if (!count(ui.edits[t.id])) delete ui.edits[t.id]; };

// Why the rows on screen cannot be changed, or nothing when they can.
export function whyNot(g: LocalGroup, t: TableTab): string {
  const page = viewOf(t)?.page;
  if (!page) return "";
  if (inOf(g, t.database)?.objects[t.schema]?.find(o => o.name === t.table)?.kind === "view") return "A view cannot be edited";
  if (!page.keys) return "No primary key, so rows cannot be edited";
  return databaseOf(g)?.readOnly ? "This group is read-only" : "";
}

// A row above the page is a new one: -1 is the last of them.
export const addedAt = (t: TableTab, row: number): Edits["added"][number] | undefined => { const a = editsOf(t)?.added; return a && row < 0 ? a[a.length + row] : undefined; };

export function typeCell(t: TableTab, row: number, column: string, value: Put, full?: string): void {
  const page = viewOf(t)?.page, add = addedAt(t, row);
  if (add) add.set[column] = value;
  else if (page?.keys?.[row]) { setCell(mine(t), page, row, column, value, full); settle(t); }
}
// In a new row that is its default.
export function revertValue(t: TableTab, row: number, column: string): void {
  const e = editsOf(t), key = viewOf(t)?.page?.keys?.[row], add = addedAt(t, row);
  if (add) delete add.set[column];
  else if (e && key) { revertCell(e, key, column); settle(t); }
}
// A binary value from a file. Main asks which, and keeps where it is to itself.
export async function putFile(g: LocalGroup, t: TableTab, row: number, column: string): Promise<void> {
  const page = viewOf(t)?.page, r = await window.owl.databases.pickFile(column);
  if (r.error !== undefined) return alert(r.error);
  if (!r.file || !page) return;
  if (viewOf(t)?.page !== page || (row < 0 ? !addedAt(t, row) : isGone(t, row))) return alert("The rows were loaded again while you chose, so the file was not put in. Choose it once more.");
  typeCell(t, row, column, r.file);
  refreshValue(g, t);
}
// NULL without typing it. What a cell only has the beginning of is read first,
// so that saving can tell whether somebody else changed the rest of it.
export async function setNull(g: LocalGroup, t: TableTab, row: number, column: string): Promise<void> {
  const page = viewOf(t)?.page, nth = page?.columns.findIndex(c => c.name === column) ?? -1;
  if (!page || nth < 0 || !page.columns[nth].nullable) return;
  const cell = row < 0 ? undefined : page.rows[row]?.[nth], mine = page.keys?.[row], had = mine && editsOf(t)?.rows[idOf(mine)]?.full;
  const long = !!cell && typeof cell === "object" && !("bytes" in cell) && !(had && Object.hasOwn(had, column));
  const r = long ? await window.owl.databases.value(g.id, t.database, { tab: t.id, row, column }) : null;
  if (viewOf(t)?.page !== page) return;
  if (r && "error" in r && r.error !== undefined) return alert(r.error);
  typeCell(t, row, column, null, r && "text" in r && !r.cut ? r.text : undefined);
  refreshValue(g, t);
}
export const isTyped = (t: TableTab, row: number, column: string): boolean => {
  const key = viewOf(t)?.page?.keys?.[row], set = addedAt(t, row)?.set || (key && editsOf(t)?.rows[idOf(key)]?.set);
  return !!set && Object.hasOwn(set, column);
};
export const isGone = (t: TableTab, row: number): boolean => { const key = viewOf(t)?.page?.keys?.[row]; return !!key && !!editsOf(t)?.rows[idOf(key)]?.gone; };
export function deleteRow(t: TableTab, row: number): void {
  const page = viewOf(t)?.page;
  if (row < 0) return revertRow(t, row);
  if (page?.keys?.[row]) { toggleGone(mine(t), page, row); settle(t); }
}
export function revertRow(t: TableTab, row: number): void {
  const e = editsOf(t), v = viewOf(t);
  if (!e || !v) return;
  if (row < 0) { e.added.splice(e.added.length + row, 1); v.at = null; v.value = null; }
  else if (v.page?.keys?.[row]) delete e.rows[idOf(v.page.keys[row])];
  settle(t);
}
let next = 0;
export function addRow(t: TableTab): void {
  const e = mine(t), v = viewOf(t);
  e.added.unshift({ id: ++next, set: {} });
  if (v) { v.at = { row: -e.added.length, column: 0 }; v.open = false; }
}
export function revertAll(t: TableTab): void {
  const n = count(ui.edits[t.id]), v = viewOf(t);
  if (n > 1 && !confirm(`Revert ${n} rows?\n\nThey go back to what is in the database. What you typed is lost.`)) return;
  delete ui.edits[t.id];
  if (v?.at && v.at.row < 0) v.at = null;
}

// ---- saving ----------------------------------------------------------------
export interface Saving {
  group: LocalGroup;
  tab: TableTab;
  review: Review | null;            // the SQL, once it is there
  busy: boolean;
  bad: { error: string; detail?: string; sql?: string } | null;
  again: boolean;                   // the SQL is not what there is to save any more
  changed: number;                  // rows that somebody else changed
  lost: number;                     // rows that are not in the table any more
}
export async function reviewRows(g: LocalGroup, t: TableTab): Promise<void> {
  const e = editsOf(t);
  if (!e || !databaseOf(g)?.link?.open || whyNot(g, t) || ui.saving?.busy) return;
  const s: Saving = reactive({ group: g, tab: t, review: null, busy: true, bad: null, again: false, changed: 0, lost: 0 });
  ui.saving = s;
  const r = await window.owl.databases.review(g.id, t.database, t.id, changesOf(e, t.schema, t.table));
  s.busy = false;
  if (r.error !== undefined) s.bad = r; else s.review = r;
}
export function dropLostRows(): void {
  const s = ui.saving, e = s && editsOf(s.tab);
  if (!s || !e) return;
  dropLost(e);
  settle(s.tab);
  ui.saving = null;
  if (editsOf(s.tab)) reviewRows(s.group, s.tab);
}
export async function saveRows(): Promise<void> {
  const s = ui.saving, e = s && editsOf(s.tab);
  if (!s?.review || !e || s.busy || s.again) return;
  Object.assign(s, { busy: true, bad: null });
  const r = await window.owl.databases.apply(s.group.id, s.tab.database, s.tab.id, s.review.id);
  s.busy = false;
  if (r.error !== undefined) { s.bad = r; return; }
  let said: string | undefined;
  if ("saved" in r) {
    const what = summary(e);
    said = savedRows(r.saved);             // each was seen to be exactly one row
    delete ui.edits[s.tab.id];
    if (ui.saving === s) ui.saving = null;
    showToast({ key: keyOf(s.tab), title: `${said} in ${s.tab.name}`, body: what });
  } else if ("clashes" in r) {
    clashed(e, r.clashes);
    settle(s.tab);
    s.again = true;
    s.lost = r.clashes.filter(c => !c.now).length;
    s.changed = r.clashes.length - s.lost;
    const n = r.clashes.length, key = (k: string[]) => k.join(", ");
    s.bad = { error: `Nothing was saved. ${n === 1 ? "A row was" : `${n} rows were`} changed or deleted by somebody else since you loaded ${n === 1 ? "it" : "them"}.`,
              detail: [...r.clashes.slice(0, 8).map(c => `${key(c.key)}: ${c.now ? "changed" : "not there any more"}`), ...(n > 8 ? [`and ${n - 8} more`] : [])].join("\n") };
  } else if ("failed" in r) {
    s.bad = { ...r.failed, error: `${r.failed.partly ? `${r.failed.partly} of these are saved, and the rest is not.` : "Nothing was saved."} ${r.failed.error}` };
    if (!r.failed.partly) return;
    dropDone(e, r.failed.partly);
    settle(s.tab);
    s.again = true;
  } else {
    s.again = true;
    s.bad = { error: "The connection was cut while saving, so OwlShell cannot tell whether it was saved. Your changes are still here. Load the table again and look, new rows above all, before you save them once more.", detail: r.unsure };
  }
  if (databaseOf(s.group)?.link?.open) reload(s.group, s.tab);
  const v = viewOf(s.tab);
  if (v && said) v.saved = said;                       // after reload(), which clears the last one
}

// ---- before they are lost --------------------------------------------------
const lose = (n: number, what = "database row"): string => `${n === 1 ? `1 ${what}` : `${n} ${what}s`} you changed ${n === 1 ? "is" : "are"} not saved, and ${n === 1 ? "that change is" : "those changes are"} lost.`;
// A line for a question that is asked anyway, or nothing.
export const losing = (tabs: Tab[]): string => { const n = unsavedIn(tabs.filter(t => t.kind !== "docs")), d = unsavedIn(tabs.filter(t => t.kind === "docs")), r = rightsIn(tabs); return [n ? lose(n) : "", d ? lose(d, "document") : "", r ? `${r === 1 ? "1 change" : `${r} changes`} to what users may do ${r === 1 ? "is" : "are"} not saved, and ${r === 1 ? "is" : "are"} lost.` : ""].filter(Boolean).join("\n"); };
// Ends the connections of these groups, or of the ones among them that have any.
// Asks once when something would be lost, and answers with whether it is done.
export function disconnect(groups: LocalGroup[], what: string): boolean {
  const on = groups.filter(g => databaseOf(g)?.link || ui.links[g.id]), tabs = on.flatMap(g => g.tabs);
  const busy = tabs.filter(t => (t.kind === "query" || t.kind === "table") && t.state === "running").length;
  const said = [losing(tabs), busy ? `${busy === 1 ? "1 query is" : `${busy} queries are`} still running, and ${busy === 1 ? "is" : "are"} stopped.` : ""].filter(Boolean).join("\n");
  if (said && !confirm(`${what}\n\n${said}`)) return false;
  for (const g of on) { forgetEdits(g.tabs); disconnectDatabase(g); }
  return true;
}
// Main asks before the window closes, and only knows what it was told. While
// locked it hears nothing, and nothing changes.
export function watchUnsaved(): void {
  // The main window keeps the SQL of a tab, and a group's own does not.
  const queries = () => (state.own ? allTabs.value.filter(t => t.kind === "query" && !!t.sql.trim() && t.sql !== t.filed).length : 0);
  watch(() => [unsavedIn(allTabs.value) + rightsIn(allTabs.value) + allTabs.value.filter(t => ruleOpen(t.id)).length, queries(), state.lock.locked] as const, ([n, q, locked]) => { if (!locked) window.owl.databases.unsaved(n, q); }, { immediate: true });
}
