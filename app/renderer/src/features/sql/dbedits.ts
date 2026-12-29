// Rows of a table that were changed and not saved. Only what can be worked out
// without the window is here; features/sql/store/edits.ts keeps them for each tab.
import type { Clash, DbCell, DbColumn, DbFile, RowChange, TableChanges, TablePage } from "../../../../types/db.ts";

export type Put = string | DbFile | null;
export type Typed = Record<string, Put>;
export const isFile = (v: unknown): v is DbFile => typeof v === "object" && v !== null && "file" in v;
export interface EditedRow extends RowChange {
  gone: boolean;                    // to be deleted
  theirs: Record<string, DbCell>;   // what somebody else made of a value that you changed too
  lost?: boolean;                   // it is not in the table any more
}
export interface Edits { rows: Record<string, EditedRow>; added: { id: number; set: Typed }[] }

export const blank = (): Edits => ({ rows: {}, added: [] });
export const idOf = (key: string[]): string => JSON.stringify(key);
export const count = (e: Edits | undefined): number => (e ? Object.keys(e.rows).length + e.added.length : 0);
export const rowsNotSaved = (n: number): string => `${n === 1 ? "1 row" : `${n} rows`} not saved`;

const cellsBy = (columns: DbColumn[], cells: DbCell[]): Record<string, DbCell> => Object.fromEntries(columns.map((c, i) => [c.name, cells[i]]));
const same = (a: DbCell | undefined, b: DbCell | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

// Nothing changed in it is no change.
function tidy(e: Edits, id: string): void {
  const r = e.rows[id];
  if (r && !r.gone && !Object.keys(r.set).length) delete e.rows[id];
}
export function rowOf(e: Edits, page: TablePage, row: number): EditedRow {
  const key = page.keys![row];
  return e.rows[idOf(key)] ||= { key: [...key], was: cellsBy(page.columns, page.rows[row]), full: {}, set: {}, theirs: {}, gone: false };
}
// `full` is the whole of the value there is, when its cell does not have it.
export function setCell(e: Edits, page: TablePage, row: number, column: string, value: Put, full?: string): void {
  const r = rowOf(e, page, row), old = r.was[column];
  if (full !== undefined) r.full[column] = full;
  delete r.theirs[column];                               // you have seen it by now
  if (value === (Object.hasOwn(r.full, column) ? r.full[column] : old)) { delete r.set[column]; delete r.full[column]; }
  else r.set[column] = value;
  tidy(e, idOf(r.key));
}
// One value goes back to what is in the database, and the others stay changed.
export function revertCell(e: Edits, key: string[], column: string): void {
  const id = idOf(key), r = e.rows[id];
  if (!r) return;
  delete r.set[column]; delete r.full[column]; delete r.theirs[column];
  tidy(e, id);
}
export function toggleGone(e: Edits, page: TablePage, row: number): void {
  const r = rowOf(e, page, row);
  r.gone = !r.gone;
  tidy(e, idOf(r.key));
}

// The row as it is now, under what you typed. What was saved after all, by you
// before the line broke or by anybody, is no change any more.
function onto(e: Edits, id: string, now: Record<string, DbCell>): void {
  const r = e.rows[id];
  for (const [n, mine] of Object.entries(r.set)) {
    // A file as long as what is there, beginning the same, can still be another.
    // It is taken for saved only when what was there is not there any more.
    if (isFile(mine) ? !same(now[n], r.was[n]) && same(now[n], asCell(mine)) : same(now[n], mine)) { delete r.set[n]; delete r.full[n]; delete r.theirs[n]; }
    else if (!same(now[n], r.was[n])) r.theirs[n] = now[n];
  }
  r.was = now;
  delete r.lost;
  tidy(e, id);
}
// A page was loaded.
export function rebase(e: Edits, page: TablePage): void {
  page.keys?.forEach((key, i) => { const id = idOf(key); if (e.rows[id]) onto(e, id, cellsBy(page.columns, page.rows[i])); });
}
// Saving was refused for these.
export function clashed(e: Edits, clashes: Clash[]): void {
  for (const c of clashes) {
    const id = idOf(c.key), r = e.rows[id];
    if (!r) continue;
    if (!c.now) { r.lost = true; continue; }
    // One that differs only past what a cell shows.
    for (const [n, v] of Object.entries(c.full)) if (Object.hasOwn(r.full, n) && r.full[n] !== v) {
      r.theirs[n] = c.now[n];
      if (v === null) delete r.full[n]; else r.full[n] = v;
    }
    onto(e, id, c.now);
  }
}
// The first of them were saved, in the order they were sent in: see changesOf().
export function dropDone(e: Edits, n: number): void {
  const all = Object.entries(e.rows), ids = [...all.filter(([, r]) => r.gone), ...all.filter(([, r]) => !r.gone)].map(([id]) => id);
  for (const id of ids.slice(0, n)) delete e.rows[id];
  e.added.splice(0, Math.max(0, n - ids.length));
}
export const dropLost = (e: Edits): void => { for (const [id, r] of Object.entries(e.rows)) if (r.lost) delete e.rows[id]; };

// To be sent, so without anything of Vue's around it.
export function changesOf(e: Edits, schema: string, table: string): TableChanges {
  const rows = Object.values(e.rows), known = ({ key, was, full }: EditedRow) => ({ key, was, full });
  return JSON.parse(JSON.stringify({ schema, table, gone: rows.filter(r => r.gone).map(r => ({ ...known(r), full: {} })),
    changed: rows.filter(r => !r.gone).map(r => ({ ...known(r), set: r.set })), added: e.added.map(a => a.set) }));
}
// How it is said before saving: 2 changed, 1 deleted.
export function summary(e: Edits): string {
  const rows = Object.values(e.rows), gone = rows.filter(r => r.gone).length;
  return ([[rows.length - gone, "changed"], [gone, "deleted"], [e.added.length, "added"]] as const).filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(", ");
}

// And after it.
export const savedRows = (n: number): string => `Saved ${n === 1 ? "1 row" : `${n} rows`}`;

// ---- typing ----------------------------------------------------------------
// The field turns every end of a line into \n. One that came with \r\n gets
// them back, or changing a letter would change every line.
export const likeBefore = (text: string, before: string | null): string => (before?.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text);
// Nothing at all is a text, and for any other type it can only mean NULL.
export const meant = (text: string, column: DbColumn): string | null => (text === "" && column.kind !== "text" && column.nullable ? null : text);
const SHOWN = 200;
export const asCell = (v: Put): DbCell => (isFile(v) ? { bytes: v.bytes, head: v.head } : v !== null && v.length > SHOWN ? { cut: v.slice(0, SHOWN) } : v);
