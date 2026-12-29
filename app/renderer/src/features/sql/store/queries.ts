// SQL of your own: the tabs it is typed in, running it, and keeping it. The rows
// stay in the process of the connection; this has the page on screen.
import { danger, shapes } from "../../../../../db/statements.ts";
import { databaseOf, sqlOf, firstOf, isShown } from "../../database/store/databases.ts";
import { state, ui, fullName } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { select } from "../../groups/store/tabs.ts";
import { loadDatabase, loadTable } from "./tables.ts";
import { forgetDocs } from "../../mongodb/store/docs.ts";
import { readBody } from "../../mongodb/steps.ts";
import { endAgent } from "../../database/store/paneagent.ts";
import type { ResultQuery } from "../../../../../types/db.ts";
import type { Group, LocalGroup, QueryTab, TableTab } from "../../../../../types/state.ts";
import { hostName } from "../../database/databases.ts";

let next = 0;
// Where a new one runs: in the database of the tab you are in, or the first.
function hereIn(g: LocalGroup): string {
  const t = state.current, first = firstOf(g);
  if (t && g.tabs.includes(t) && (t.kind === "table" || t.kind === "query" || t.kind === "docs") && isShown(g, t.database)) return t.database;
  return isShown(g, first) ? first : databaseOf(g)?.databases[0] || "";
}
// Its SQL stays. What it had open in the other database ends, a transaction too.
export function moveQuery(g: LocalGroup, t: QueryTab, database: string): void {
  if (t.database === database || ui.results[t.id]?.busy) return;
  if (t.docs) { forgetDocs(g, t.docs); delete t.docs; }
  else window.owl.databases.forgetTab(g.id, t.database, t.id);
  delete ui.results[t.id];
  delete ui.widths[t.id];
  t.database = database;
  if (t.agent) window.owl.databases.agentIn(t.id, database);
  persist();
}
export function openQuery(g: LocalGroup, opts: { name?: string; database?: string; sql?: string; key?: string; steps?: true; select?: boolean } = {}): QueryTab {
  const names = new Set(g.tabs.map(t => t.name)), database = opts.database ?? hereIn(g);
  let n = 1;
  while (names.has(`query ${n}`)) n++;
  g.tabs.push({ id: `Q${++next}`, kind: "query", database, key: opts.key || crypto.randomUUID(), name: opts.name || `query ${n}`, renamed: true,
                cwd: "SQL", state: "idle", version: 0, sql: opts.sql || "", size: state.prefs.tableRows, ...(opts.steps ? { steps: true as const } : {}) });
  const t = g.tabs[g.tabs.length - 1] as QueryTab;
  if (opts.key) bring(g, t); else if (t.sql) keepSoon(g, t);
  if (opts.select !== false) select(t);
  persist();
  return t;
}
// Whether it has SQL that is in no file of yours.
export const unfiled = (t: QueryTab): boolean => (t.steps ? readBody(t.sql).steps.length > 0 : !!t.sql.trim()) && t.sql !== t.filed;
export async function saveSql(t: QueryTab): Promise<void> {
  const r = await window.owl.databases.saveSql(t.name, t.sql);
  if ("locked" in r) return;
  if (r.error !== undefined) return alert(`It could not be saved.\n\n${r.error}`);
  if (r.name === null) return;
  t.filed = r.text;
  t.name = r.name;
  persist();
}
export async function openSql(g: LocalGroup, database: string): Promise<void> {
  const r = await window.owl.databases.openSql();
  if ("locked" in r) return;
  if (r.error !== undefined) return alert(`It could not be opened.\n\n${r.error}`);
  if (r.name !== null) openQuery(g, { name: r.name, database, sql: r.text }).filed = r.text;
}
export function forgetQuery(g: Group, t: QueryTab): void {
  endAgent(t);
  delete ui.results[t.id];
  delete ui.widths[t.id];
  late.delete(t);
  window.owl.databases.dropSql(t.key);
  if (t.docs) forgetDocs(g, t.docs);
  if (g.device === undefined && sqlOf(g)?.link?.open) window.owl.databases.forgetTab(g.id, t.database, t.id);
}

// ---- keeping what was typed ------------------------------------------------
// A moment after the typing stops, and one at a time for each tab.
const late = new Map<QueryTab, LocalGroup>();
let timer: ReturnType<typeof setTimeout> | undefined;
let busy: Promise<void> = Promise.resolve();

// `mine` is typing, which an agent must not write over, and which makes the text yours.
export function typeSql(g: LocalGroup, t: QueryTab, sql: string, mine = true): void {
  if (sql === t.sql) return;
  t.sql = sql;
  if (mine) { t.version++; t.by = null; }
  keepSoon(g, t);
}
function keepSoon(g: LocalGroup, t: QueryTab): void {
  late.set(t, g);
  clearTimeout(timer);
  timer = setTimeout(keepNow, 500);
}
// Before locking, too: after that the key to it is gone until you are back.
export function keepNow(): Promise<void> {
  clearTimeout(timer);
  if (state.lock.locked) return busy;               // tried again on unlocking
  const all = [...late];
  late.clear();
  busy = busy.then(async () => {
    for (const [t, g] of all) {
      if (!g.tabs.includes(t)) continue;            // closed in the meantime
      const r = await window.owl.databases.keepSql(g.id, t.key, t.sql).catch(() => null);
      if (!r || "locked" in r) { if (!late.has(t)) late.set(t, g); continue; }
      t.lost = r.error !== undefined ? r.error : r.kept ? null : r.why;
      if (!g.tabs.includes(t)) window.owl.databases.dropSql(t.key);
    }
  });
  return busy;
}
async function bring(g: LocalGroup, t: QueryTab): Promise<void> {
  const r = await window.owl.databases.readSql(g.id, t.key).catch(() => null);
  if (r && r.error === undefined && r.text && !t.sql) { t.sql = r.text; t.version++; }
}

// ---- running it --------------------------------------------------------------
type Runs = QueryTab | TableTab;
const mayRun = (g: LocalGroup, database: string, sql: string): boolean => {
  const db = sqlOf(g);
  if (!db || db.readOnly) return true;              // the database refuses it itself
  const d = danger(sql, db.engine);
  if (!d) return true;
  return confirm(`${d.what === "all" ? "This has no WHERE, so it is for every row" : "This cannot be undone"}, in the database "${database}" of "${fullName(g)}" on ${hostName(db)}.\n\n` +
    `${d.text.length > 600 ? `${d.text.slice(0, 600)}\u2026` : d.text}\n\nRun it anyway?`);
};

export async function runSql(g: LocalGroup, t: Runs, sql: string): Promise<void> {
  if (!sql.trim() || ui.results[t.id]?.busy || !mayRun(g, t.database, sql)) return;
  const was = ui.results[t.id];
  ui.results[t.id] = { since: 0, page: null, busy: true, error: null, count: null, at: null, open: was?.open || false, value: null,
                       ran: null, began: Date.now(), ended: null, stopping: false, shown: { page: 0, size: t.size, sort: null } };
  const v = ui.results[t.id]!;
  t.state = "running";
  const r = await window.owl.databases.run(g.id, t.database, t.id, sql, t.size);
  // The list, and what the editor suggests, know of a new table or column.
  const db = sqlOf(g);
  if (db?.link?.open && ui.lists[g.id]?.in[t.database] && shapes(sql, db.engine)) loadDatabase(g, t.database);
  if (ui.results[t.id] !== v) return;               // closed, or back to the table
  t.state = "idle";
  Object.assign(v, { busy: false, ended: Date.now() });
  if ("locked" in r) return;
  if (r.error !== undefined) { v.error = r; return; }
  const { page, ...ran } = r;
  Object.assign(v, { page, ran, count: ran.capped ? null : ran.total });
}
export async function cancelRun(g: LocalGroup, t: Runs): Promise<void> {
  const v = ui.results[t.id];
  if (v) v.stopping = true;
  const r = await window.owl.databases.cancel(g.id, t.database, t.id);
  if (v) v.stopping = false;
  if (r.error !== undefined && !("locked" in r)) alert(`It could not be stopped.\n\n${r.error}`);
}
async function show(g: LocalGroup, t: Runs, q: Partial<ResultQuery>): Promise<void> {
  const v = ui.results[t.id];
  if (!v || v.busy) return;
  const shown = { ...v.shown, ...q };
  v.shown = shown;
  const now = v.shown;
  const r = await window.owl.databases.result(g.id, t.database, t.id, JSON.parse(JSON.stringify(shown)));
  if (ui.results[t.id] !== v || v.shown !== now || "locked" in r) return;
  if (r.error !== undefined) { v.error = r; v.page = null; return; }
  Object.assign(v, { page: r, at: null, value: null });
}
export const resultPage = (g: LocalGroup, t: Runs, page: number) => show(g, t, { page: Math.max(0, page) });
export function resultSize(g: LocalGroup, t: Runs, size: number): void {
  const v = ui.results[t.id];
  if (v) show(g, t, { size, page: Math.floor(v.shown.page * v.shown.size / size) });
}
// By its place: a query can give two columns of one name.
export function resultSort(g: LocalGroup, t: Runs, column: number): void {
  const now = ui.results[t.id]?.shown.sort;
  show(g, t, { page: 0, sort: now?.column !== column ? { column, desc: false } : now.desc ? null : { column, desc: true } });
}
// Over a table's rows: they come back, and what was typed goes.
export function backToTable(g: LocalGroup, t: TableTab): void {
  t.own = null;
  if (ui.results[t.id]) { delete ui.results[t.id]; t.state = "idle"; window.owl.databases.back(g.id, t.database, t.id); loadTable(g, t); }
}
