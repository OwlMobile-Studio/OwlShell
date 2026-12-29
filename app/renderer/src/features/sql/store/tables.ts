// Looking through a database: the list of what is in it, and the rows of the
// tables that have a tab. All of it is only held here, never written down, and
// goes with the connection. A connection that is lost leaves it on screen.
import { state, ui, type DbIn, type DbList, type TableView } from "../../../shared/store/state.ts";
import { tabOn } from "../../groups/store/sides.ts";
import { persist, savePrefs } from "../../../shared/store/saving.ts";
import { select } from "../../groups/store/tabs.ts";
import { forgetColumns } from "../../database/store/suggesting.ts";
import { databaseOf, firstOf, isShown, schemasShown } from "../../database/store/databases.ts";
import { openSchemas } from "../../database/databases.ts";
import { forgetRows } from "./rowcompare.ts";
import { asCell, isFile, type Put, count, idOf, rebase } from "../dbedits.ts";
import type { Widths } from "../dbwidths.ts";
import type { DbFile, Looked, DbCell, DbColumn, DbSchema, Filter, TableQuery } from "../../../../../types/db.ts";
import type { ValueAt } from "../../../../../types/ipc.ts";
import type { Group, LocalGroup, QueryTab, TableTab } from "../../../../../types/state.ts";

const sinceOf = (g: Group): number | null => {
  const l = databaseOf(g)?.link;
  return l?.open ? l.since : null;
};

// Main says which connections there are. Closed by you or by the lock, nothing
// of it stays.
export function syncLinks(): void {
  for (const g of state.groups) {
    if (g.device !== undefined) continue;
    for (const t of g.tabs) if (t.kind === "compare" && !databaseOf(state.groups.find(x => x.device === undefined && x.id === t.there.group))?.link) { delete ui.compares[t.id]; forgetRows(t.id); }
    if (databaseOf(g)?.link) continue;
    delete ui.lists[g.id];
    delete ui.docLists[g.id];
    delete ui.roles[g.id];
    for (const k of Object.keys(ui.docPeople)) if (k.startsWith(`${g.id} `)) delete ui.docPeople[k];
    for (const t of g.tabs) { delete ui.tables[t.id]; delete ui.docViews[t.id]; delete ui.docFields[t.id]; delete ui.structures[t.id]; delete ui.results[t.id]; delete ui.compares[t.id]; forgetRows(t.id); delete ui.roleViews[t.id]; if (t.kind === "query") t.state = "idle"; }
  }
}

// ---- the list ------------------------------------------------------------
export const listOf = (g: LocalGroup): DbList | null => ui.lists[g.id] || null;
export const inOf = (g: LocalGroup, database: string): DbIn | null => ui.lists[g.id]?.in[database] || null;
// The schemas of it that the list has: the ones you chose, or all.
export function schemasIn(g: LocalGroup, database: string): DbSchema[] {
  const all = inOf(g, database)?.schemas || [], only = schemasShown(g, database);
  return only ? all.filter(s => only.includes(s.name)) : all;
}

// Hidden, to leave the width to the rows.
export function toggleList(g: LocalGroup): void {
  if (g.noList) delete g.noList; else g.noList = true;
  persist();
}

// The one to open first, and the ones that were open before. The others wait
// until you open them.
export async function loadList(g: LocalGroup): Promise<void> {
  const since = sinceOf(g), was = ui.lists[g.id];
  if (since === null) return;
  if (was) was.since = since;
  else {
    const t = tabOn(g), on = t?.kind === "table" || t?.kind === "query" ? [t.database] : [];
    ui.lists[g.id] = { since, search: "", open: [...new Set([firstOf(g), ...on])].filter(n => isShown(g, n)), in: {} };
  }
  const l = ui.lists[g.id]!;
  await Promise.all([...new Set([...l.open, ...Object.keys(l.in)])].filter(n => isShown(g, n)).map(n => loadDatabase(g, n)));
}

// What is in one of them. It is connected to if it was not.
export async function loadDatabase(g: LocalGroup, database: string): Promise<void> {
  const list = ui.lists[g.id], since = sinceOf(g);
  if (!list || since === null) return;
  forgetColumns(g, database);
  const was = list.in[database];
  if (was) { was.since = since; was.error = ""; }
  else list.in[database] = { since, schemas: null, objects: {}, open: [], shut: [], error: "" };
  const l = list.in[database]!;
  const r = await window.owl.databases.schemas(g.id, database);
  if (inOf(g, database) !== l || l.since !== since) return;
  if (r.error !== undefined) { l.error = `${r.error}${"detail" in r && r.detail ? ` (${r.detail})` : ""}`; return; }
  l.schemas = r.schemas;
  l.open = openSchemas(schemasIn(g, database), was?.open || []);
  // Read again what was read, and what is on show.
  const want = new Set([...l.open, ...Object.keys(l.objects)].filter(n => r.schemas.some(s => s.name === n)));
  if (list.search) for (const s of schemasIn(g, database)) want.add(s.name);
  await Promise.all([...want].map(n => loadObjects(g, database, n)));
}

export async function loadObjects(g: LocalGroup, database: string, schema: string): Promise<void> {
  const l = inOf(g, database);
  if (!l) return;
  const r = await window.owl.databases.objects(g.id, database, schema);
  if (inOf(g, database) !== l) return;
  if (r.error !== undefined) l.error = r.error;
  else {
    if (l.objects[schema]) forgetColumns(g, database);      // read again, so something may have changed
    l.objects[schema] = r.objects;
  }
}

// One that was just made, opened in the list, and in it the schema that has something.
export async function showDatabase(g: LocalGroup, database: string, schema?: string): Promise<void> {
  const l = ui.lists[g.id];
  if (!l) return;
  if (!l.open.includes(database)) l.open.push(database);
  await loadDatabase(g, database);
  const d = inOf(g, database);
  if (schema && d?.schemas?.some(s => s.name === schema) && !d.open.includes(schema)) toggleSchema(g, database, schema);
}

const flip = (list: string[], x: string) => { const at = list.indexOf(x); if (at < 0) list.push(x); else list.splice(at, 1); };
export function toggleDatabase(g: LocalGroup, database: string): void {
  const l = ui.lists[g.id];
  if (!l) return;
  flip(l.open, database);
  if (l.open.includes(database) && !l.in[database]?.schemas) loadDatabase(g, database);
}
export function toggleSchema(g: LocalGroup, database: string, schema: string): void {
  const l = inOf(g, database);
  if (!l) return;
  flip(l.open, schema);
  if (l.open.includes(schema) && !l.objects[schema]) loadObjects(g, database, schema);
}
export function toggleSection(g: LocalGroup, database: string, section: string): void {
  const l = inOf(g, database);
  if (l) flip(l.shut, section);
}
// It looks in all schemas of the databases that were opened, so the first letter
// reads the ones that were not.
export function searchList(g: LocalGroup, text: string): void {
  const l = ui.lists[g.id];
  if (!l) return;
  if (text && !l.search) for (const [name, d] of Object.entries(l.in)) for (const s of schemasIn(g, name)) if (!d!.objects[s.name]) loadObjects(g, name, s.name);
  l.search = text;
}

// ---- a table's tab ---------------------------------------------------------
let next = 0;
export function openTable(g: LocalGroup, database: string, schema: string, table: string, opts: { name?: string; select?: boolean; filters?: Filter[] } = {}): TableTab {
  const have = g.tabs.find((t): t is TableTab => t.kind === "table" && t.database === database && t.schema === schema && t.table === table);
  if (have) {
    if (opts.filters) { have.filters = opts.filters; have.any = false; have.page = 0; loadTable(g, have); }
    if (opts.select !== false) select(have);
    return have;
  }
  // Said only where the name alone would not find it.
  const plain = inOf(g, database)?.schemas?.find(s => s.name === schema)?.shown || (databaseOf(g)?.engine === "mariadb" && schema === database);
  g.tabs.push({ id: `T${++next}`, kind: "table", database, schema, table, name: opts.name || (plain ? table : `${schema}.${table}`),
                cwd: `${schema}.${table}`, state: "idle", filters: opts.filters || [], any: false, sort: null, page: 0, size: state.prefs.tableRows });
  const t = g.tabs[g.tabs.length - 1] as TableTab;
  if (opts.select !== false) select(t);
  persist();
  return t;
}
// Follows a foreign key. In MariaDB and MySQL that can lead to another database,
// which is what a schema is there. One that is not shown is looked at from here.
export function followKey(g: LocalGroup, t: TableTab, fk: NonNullable<DbColumn["fk"]>, value: string): void {
  const there = databaseOf(g)?.engine === "mariadb" && isShown(g, fk.schema) ? fk.schema : t.database;
  openTable(g, there, fk.schema, fk.table, { filters: [{ column: fk.column, op: "=", value }] });
}
export function forgetTable(g: Group, t: TableTab): void {
  delete ui.tables[t.id];
  delete ui.structures[t.id];
  delete ui.results[t.id];
  delete ui.widths[t.id];
  delete ui.edits[t.id];
  if (g.device === undefined && sinceOf(g) !== null) window.owl.databases.forgetTab(g.id, t.database, t.id);
}

export const viewOf = (t: TableTab): TableView | null => ui.tables[t.id] || null;
const queryOf = (t: TableTab): TableQuery => JSON.parse(JSON.stringify({ schema: t.schema, table: t.table, filters: t.filters, any: t.any, sort: t.sort, page: t.page, size: t.size }));

const turns = new Map<string, number>();
export async function loadTable(g: LocalGroup, t: TableTab): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  const turn = (turns.get(t.id) || 0) + 1;
  turns.set(t.id, turn);
  const v = ui.tables[t.id] ||= { since, page: null, busy: false, error: null, count: null, at: null, open: false, value: null };
  const now = ui.tables[t.id]!;
  Object.assign(v, { since, busy: true, error: null, at: null, value: null, saved: undefined });
  const r = await window.owl.databases.page(g.id, t.database, t.id, queryOf(t));
  if (ui.tables[t.id] !== now || turns.get(t.id) !== turn) return;      // asked for something else since
  now.busy = false;
  if ("locked" in r) return;
  // The rows of the last question must not stand under this one.
  if (r.error !== undefined) { now.error = r; now.page = null; return; }
  now.page = r;
  const mine = ui.edits[t.id];
  if (mine) { rebase(mine, r); if (!count(mine)) delete ui.edits[t.id]; }
  if (now.open && r.rows.length) goTo(g, t, 0, 0);
}
// Shown after a connection of its own, or never.
export const isFresh = (g: LocalGroup, t: TableTab): boolean => ui.tables[t.id]?.since === sinceOf(g);
export const reload = (g: LocalGroup, t: TableTab): Promise<void> => { const v = ui.tables[t.id]; if (v) v.count = null; return loadTable(g, t); };

export function setFilters(g: LocalGroup, t: TableTab, filters: Filter[], any = t.any): void {
  Object.assign(t, { filters, any: filters.length > 1 && any, page: 0 });
  reload(g, t);
}
// Up, then down, then as it came.
export function setSort(g: LocalGroup, t: TableTab, column: string): void {
  t.sort = t.sort?.column !== column ? { column, desc: false } : t.sort.desc ? null : { column, desc: true };
  t.page = 0;
  loadTable(g, t);
}
export function setPage(g: LocalGroup, t: TableTab, page: number): void {
  t.page = Math.max(0, page);
  loadTable(g, t);
}
// For this table, and for the ones opened from now on. The first row on screen
// stays on it.
export function setSize(g: LocalGroup, t: TableTab, size: number): void {
  if (size === t.size) return;
  t.page = Math.floor(t.page * t.size / size);
  t.size = size;
  savePrefs({ tableRows: size });
  loadTable(g, t);
}
// Reads every row, so only when it is asked for.
export async function countRows(g: LocalGroup, t: TableTab): Promise<void> {
  const v = ui.tables[t.id], turn = turns.get(t.id);
  if (!v) return;
  const r = await window.owl.databases.count(g.id, t.database, t.id, queryOf(t));
  if (ui.tables[t.id] !== v || turns.get(t.id) !== turn) return;
  if (r.error !== undefined) alert(r.error); else v.count = r.count;
}

// ---- one value -------------------------------------------------------------
// The rows on screen in a tab, whoever asked for them; and a cell of them as
// the process of the connection counts.
type Rows = TableTab | QueryTab;

// ---- how wide the columns are ----------------------------------------------
// Dragged by the grid, kept by the tab so that leaving it and coming back
// keeps the layout. A connection that closes leaves it: it is layout, not
// data, and nothing of it is written down.
export const widthsOf = (t: Rows): Widths | null => ui.widths[t.id] || null;
export const setWidths = (t: Rows, widths: Widths): void => { ui.widths[t.id] = widths; };

const seenIn = (t: Rows): TableView | undefined => ui.results[t.id] || ui.tables[t.id];
function whereIn(t: Rows, v: TableView): ValueAt {
  const at = v.at!, r = ui.results[t.id], column = v.page!.columns[at.column].name;
  return r ? { tab: t.id, row: r.shown.page * r.shown.size + at.row, column, nth: at.column } : { tab: t.id, row: at.row, column };
}
// What you typed there and did not save, or undefined.
function typedAt(t: Rows, v: TableView, { row, column }: { row: number; column: number }): Put | undefined {
  const e = ui.edits[t.id], name = v.page?.columns[column]?.name, key = v.page?.keys?.[row];
  if (!e || ui.results[t.id] || name === undefined) return undefined;
  return (row < 0 ? e.added[e.added.length + row] : key && e.rows[idOf(key)])?.set[name];
}
export function goTo(g: LocalGroup, t: Rows, row: number, column: number): void {
  const v = seenIn(t), p = v?.page;
  if (!v || !p || !p.columns[column] || (row < 0 ? !ui.edits[t.id]?.added[ui.edits[t.id]!.added.length + row] : !p.rows[row])) return;
  v.at = { row, column };
  if (v.open) fetchValue(g, t);
}
async function fetchValue(g: LocalGroup, t: Rows): Promise<void> {
  const v = seenIn(t), at = v?.at;
  if (!v?.page || !at) return;
  const typed = typedAt(t, v, at);
  if (isFile(typed)) { v.value = { bytes: typed.bytes, head: typed.head, typed: true, from: { ...typed } }; return; }
  if (typed !== undefined) { v.value = typed === null ? { none: true, typed: true } : { text: typed, size: [...typed].length, cut: false, typed: true }; return; }
  if (at.row < 0) { v.value = null; return; }                      // its default, which only the database knows
  const cell = v.page.rows[at.row][at.column];
  if (cell === null || typeof cell === "string") {               // all of it is here
    v.value = cell === null ? { none: true } : { text: cell, size: [...cell].length, cut: false };
    return;
  }
  if ("bytes" in cell) { v.value = cell; return; }
  v.value = { busy: true };
  const page = v.page;
  const r = await window.owl.databases.value(g.id, t.database, whereIn(t, v));
  if (seenIn(t) !== v || v.page !== page || v.at?.row !== at.row || v.at.column !== at.column) return;
  v.value = r;
}
// The panel again, after something was typed where it looks.
export function refreshValue(g: LocalGroup, t: Rows): void { if (seenIn(t)?.open) fetchValue(g, t); }
// What to begin with when a cell is edited. `full` is the whole of a value that
// the page only has the beginning of.
export async function textToEdit(g: LocalGroup, t: TableTab, row: number, column: number): Promise<{ text: string | null; full?: string; unset?: true } | null> {
  const v = ui.tables[t.id];
  if (!v?.page) return null;
  const typed = typedAt(t, v, { row, column });
  if (isFile(typed) || v.page.columns[column]?.kind === "binary") return null;      // that is changed in the panel
  if (typed !== undefined) return { text: typed };
  if (row < 0) return { text: null, unset: true };
  const cell = v.page.rows[row]?.[column];
  if (cell === undefined) return null;
  if (cell === null || typeof cell === "string") return { text: cell };
  if ("bytes" in cell) return null;
  const r = await window.owl.databases.value(g.id, t.database, { tab: t.id, row, column: v.page.columns[column].name });
  if ("error" in r && r.error !== undefined) { alert(r.error); return null; }
  if (!("text" in r)) return null;
  if (r.cut) { alert("That is too long to edit here. Use SQL for it."); return null; }
  return { text: r.text, full: r.text };
}
export function openValue(g: LocalGroup, t: Rows): void {
  const v = seenIn(t);
  if (!v?.at) return;
  v.open = true;
  fetchValue(g, t);
}
export function closeValue(t: Rows): void {
  const v = seenIn(t);
  if (v) { v.open = false; v.value = null; }
}
const whole = (c: DbCell): string | null => (typeof c === "string" ? c : null);
export async function copyCell(g: LocalGroup, t: Rows): Promise<void> {
  const v = seenIn(t), at = v?.at;
  if (!v?.page || !at) return;
  const typed = typedAt(t, v, at);
  if ((typed === undefined && at.row < 0) || isFile(typed)) return;
  let text = typed !== undefined ? typed : whole(v.page.rows[at.row][at.column]);
  if (typed === undefined && text === null && v.page.rows[at.row][at.column] !== null) {
    const r = await window.owl.databases.value(g.id, t.database, whereIn(t, v));
    if (!("text" in r)) return;
    if (r.cut) alert("Only the beginning of it was copied. Save it as a file to have all of it.");
    ({ text } = r);
  }
  if (text !== null) await navigator.clipboard.writeText(text).catch(() => alert("That could not be copied."));
}
// The whole of a row, with what you typed in it. Binary values are named and left out.
export async function rowTexts(g: LocalGroup, t: Rows, row: number): Promise<{ row: Record<string, string | null>; without: string[] } | null> {
  const v = seenIn(t), page = v?.page;
  if (!v || !page) return null;
  const out: Record<string, string | null> = {}, without: string[] = [];
  for (const [column, c] of page.columns.entries()) {
    const typed = typedAt(t, v, { row, column }), cell = typed !== undefined ? asCell(typed) : row < 0 ? undefined : page.rows[row]?.[column];
    if (cell === undefined) continue;                            // a default, which only the database knows
    if (typeof typed === "string") { out[c.name] = typed; continue; }           // all of it, and not only what a cell shows
    if (cell === null || typeof cell === "string") { out[c.name] = cell; continue; }
    if ("bytes" in cell) { without.push(c.name); continue; }
    const r = await window.owl.databases.value(g.id, t.database, whereIn(t, { ...v, at: { row, column } }));
    if (seenIn(t)?.page !== page) return null;
    if ("text" in r && !r.cut) out[c.name] = r.text; else if ("none" in r) out[c.name] = null; else without.push(c.name);
  }
  return { row: out, without };
}
// Rows of the table that a column links to, for what is typed so far.
export async function lookUp(g: LocalGroup, t: TableTab, column: DbColumn, text: string | null, typed: boolean): Promise<Looked | { error: string }> {
  return column.fk ? window.owl.databases.look(g.id, t.database, t.id, { ...column.fk }, text, typed) : { error: "It links to no table." };
}
// The bytes of the value you are on, or of the file that is to take its place.
export async function bytesIn(g: LocalGroup, t: Rows, from: DbFile | undefined, whole: boolean): Promise<{ data: string } | { error: string }> {
  const v = seenIn(t);
  if (from) return window.owl.databases.fileBytes(from.file, whole);
  if (!v?.page || !v.at) return { error: "That value is not on screen any more." };
  return window.owl.databases.bytes(g.id, t.database, whereIn(t, v), whole);
}
export async function saveValue(g: LocalGroup, t: Rows, name: string): Promise<void> {
  const v = seenIn(t), at = v?.at;
  if (!v?.page || !at) return;
  const r = await window.owl.databases.saveValue(g.id, t.database, whereIn(t, v), name);
  if (r.error !== undefined) alert(r.error);
}
