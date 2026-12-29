// How a table is made, and changing it one thing at a time. The SQL comes from
// the process of the connection while you type, and what was shown is what runs.
import { reactive, watch, type WatchStopHandle } from "vue";
import { plain, ui, type StructureView } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { unsavedIn } from "./edits.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { persist } from "../../../shared/store/saving.ts";
import { loadObjects, openTable, reload } from "./tables.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { keyOf } from "../../../shared/util.ts";
import { afterColumn, filled, indexName, newColumn, ready } from "../dbshape.ts";
import type { SequenceMade, Shape, ShapePlan, TableBlank, ViewMade } from "../../../../../types/db.ts";
import type { LocalGroup, TableTab } from "../../../../../types/state.ts";

const WAIT_MS = 150;                 // after the last letter

export const structureOf = (t: TableTab): StructureView | null => ui.structures[t.id] || null;
const sinceOf = (g: LocalGroup): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };

export async function loadStructure(g: LocalGroup, t: TableTab): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  // A new one each time, so that an answer to an older question finds itself out.
  ui.structures[t.id] = { since, made: ui.structures[t.id]?.made || null, busy: true, error: null };
  const mine = ui.structures[t.id]!;
  const r = await window.owl.databases.structure(g.id, t.database, t.schema, t.table);
  if (ui.structures[t.id] !== mine) return;
  mine.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { mine.error = r; mine.made = null; } else mine.made = r;
}
export function showStructure(g: LocalGroup, t: TableTab, on: boolean): void {
  if (!!t.structure === on) return;
  t.structure = on;
  if (on) loadStructure(g, t);
}

// ---- one change ----------------------------------------------------------
export interface Shaping {
  group: LocalGroup;
  database: string;
  schema: string;
  tab: TableTab | null;             // the table it is about, or none for what is beside the tables
  to: Shape;
  made: ViewMade | SequenceMade | null;     // a view or a sequence, as it was read
  blank: TableBlank | null;         // for a new table
  look: boolean;                    // read-only, so there is nothing to run
  auto: boolean;                    // its name follows the columns until you type one
  plan: ShapePlan | null;           // of what is in the form now, or nothing yet
  asking: boolean;
  busy: boolean;
  bad: { error: string; detail?: string } | null;
  unsaved: boolean;                 // rows you changed go with it
  rows: number | null;              // of a table that is emptied or dropped, once counted
  counting: boolean;
  over: boolean;                    // some of it ran, or nobody can tell, so it is not run again
}
type Start = Pick<Shaping, "group" | "database" | "schema" | "to"> & Partial<Shaping>;
let stop: WatchStopHandle | null = null, timer: ReturnType<typeof setTimeout> | undefined, turn = 0;
const idOf = (s: Shaping): string => s.tab?.id || "new";
const kindOf = (to: Shape): "column" | "index" | "view" | "sequence" | "table" => (to.what === "drop" ? to.kind : to.what === "truncate" ? "table" : to.what);
export const isWhole = (to: Shape): boolean => to.what === "truncate" || (to.what === "drop" && to.kind === "table");
const mayOpen = (g: LocalGroup): boolean => !!databaseOf(g)?.link?.open && !ui.shaping?.busy;

function begin(start: Start): void {
  const { group: g, tab: t } = start;
  // The rows on screen are of the table as it is, and so is what you typed there.
  if (t && kindOf(start.to) === "column" && unsavedIn([t])) return alert("Save or revert your row changes first.");
  if (!mayOpen(g) || (databaseOf(g)?.readOnly && !start.look)) return;
  stop?.();
  const s: Shaping = reactive({ tab: null, made: null, blank: null, look: false, auto: false, plan: null, asking: false, busy: false, bad: null, unsaved: false, rows: null, counting: false, over: false, ...start });
  ui.shaping = s;
  if (s.look) return;
  preview(s, 0);
  stop = watch(() => JSON.stringify(s.to), () => preview(s, WAIT_MS));
}
const ofTab = (group: LocalGroup, tab: TableTab, to: Shape, auto = false): Start => ({ group, database: tab.database, schema: tab.schema, tab, to, auto });

export function openShape(g: LocalGroup, t: TableTab, what: "column" | "index", name: string | null = null): void {
  const made = structureOf(t)?.made;
  if (!made) return;
  const c = what === "column" ? made.columns.find(x => x.name === name) : undefined, i = what === "index" ? made.indexes.find(x => x.name === name) : undefined;
  if (what === "column") begin(ofTab(g, t, { what, was: c?.name ?? null, name: c?.name || "", type: c?.type || made.types[0], nullable: c?.nullable ?? true, default: c?.default || "" }));
  else begin(ofTab(g, t, { what, was: i?.name ?? null, name: i?.name || "", columns: i ? i.columns && [...i.columns] : [], unique: !!i?.unique, method: i?.method || made.methods[0] }, !i));
}
export const askDrop = (g: LocalGroup, t: TableTab, kind: "column" | "index", name: string): void => begin(ofTab(g, t, { what: "drop", kind, name }));

// ---- views, sequences and new tables
export type Place = { group: LocalGroup; database: string; schema: string };
const wrong = (r: { error?: string; detail?: string }): void => alert([r.error, r.detail].filter(Boolean).join("\n\n"));
export async function openObject(at: Place, kind: "view" | "sequence", name: string | null = null): Promise<void> {
  if (!mayOpen(at.group)) return;
  let made: ViewMade | SequenceMade | null = null;
  if (name !== null) {
    const r = await window.owl.databases.object(at.group.id, at.database, kind, at.schema, name);
    if ("locked" in r) return;
    if (r.error !== undefined) return wrong(r);
    made = r;
  }
  if (kind === "view") return begin({ ...at, made, to: { what: "view", was: name, name: name || "", query: made && "query" in made ? made.query : "" } });
  const m = made && "step" in made ? made : null;
  begin({ ...at, made, look: !!databaseOf(at.group)?.readOnly, to: { what: "sequence", was: name, name: name || "", next: m ? null : "1", step: m?.step || "1", min: m?.min || "", max: m?.max || "", cycle: !!m?.cycle } });
}
export const dropObject = (at: Place, kind: "view" | "sequence", name: string): void => begin({ ...at, to: { what: "drop", kind, name } });
const tabOf = (at: Pick<Shaping, "group" | "database" | "schema">, name: string | null) =>
  at.group.tabs.find((x): x is TableTab => x.kind === "table" && x.database === at.database && x.schema === at.schema && x.table === name);
export function emptyTable(at: Place, name: string, drop: boolean): void {
  const tab = tabOf(at, name);
  begin({ ...at, unsaved: !!tab && unsavedIn([tab]) > 0, to: drop ? { what: "drop", kind: "table", name } : { what: "truncate", name } });
}
// How many rows go. It reads all of them, so it does not keep you waiting, and
// it is ended before the table is touched, which it would be in the way of.
const COUNT = "count new";
async function countGone(s: Shaping): Promise<void> {
  if (!("name" in s.to)) return;
  s.counting = true;
  const r = await window.owl.databases.count(s.group.id, s.database, COUNT, { schema: s.schema, table: s.to.name, filters: [], any: false, sort: null, page: 0, size: 100 });
  s.counting = false;
  if (r.error === undefined) s.rows = r.count;
}
const endCount = async (s: Shaping): Promise<void> => { if (s.counting) await window.owl.databases.cancel(s.group.id, s.database, COUNT); };
export function closeShape(): void {
  if (ui.shaping) endCount(ui.shaping);
  ui.shaping = null;
}
export async function openNewTable(at: Place): Promise<void> {
  if (!mayOpen(at.group)) return;
  const r = await window.owl.databases.blank(at.group.id, at.database, at.schema);
  if ("locked" in r) return;
  if (r.error !== undefined) return wrong(r);
  begin({ ...at, blank: r, to: { what: "table", was: null, name: "", columns: [newColumn("bigint", { name: "id", key: true, auto: true, nullable: false }), newColumn(r.types[0])] } });
}

function preview(s: Shaping, wait: number): void {
  if (s.to.what === "index" && s.auto && s.tab) s.to.name = indexName(s.tab.table, s.to.columns || []);
  const mine = ++turn;
  clearTimeout(timer);
  Object.assign(s, { plan: null, bad: null, asking: ready(s.to) });
  if (!s.asking) return;
  timer = setTimeout(async () => {
    const r = await window.owl.databases.shape(s.group.id, s.database, idOf(s), s.schema, s.tab?.table || "", plain(s.to.what === "table" ? filled(s.to) : s.to));
    if (ui.shaping !== s || turn !== mine) return;
    s.asking = false;
    if (r.error !== undefined) s.bad = r; else s.plan = r;
    if (s.plan && !s.plan.no && isWhole(s.to)) countGone(s);
  }, wait);
}

export async function runShape(): Promise<void> {
  const s = ui.shaping;
  if (!s?.plan?.sql.length || s.plan.no || s.asking || s.busy || s.over || s.look) return;
  const { group: g, tab: t } = s, to = plain(s.to.what === "table" ? filled(s.to) : s.to), kind = kindOf(to);
  Object.assign(s, { busy: true, bad: null });
  await endCount(s);
  const r = await window.owl.databases.reshape(g.id, s.database, idOf(s), s.plan.id);
  s.busy = false;
  if (r.error !== undefined) { s.bad = r; return; }
  const all = "done" in r;
  if (all) {
    if (ui.shaping === s) ui.shaping = null;
    const what = to.what === "truncate" ? "truncated" : to.what === "drop" ? (kind === "table" ? "dropped" : "removed") : to.was === null ? "added" : "changed";
    showToast({ key: t ? keyOf(t) : `new/${g.id}`, title: `${kind[0].toUpperCase()}${kind.slice(1)} ${to.name} ${what}`, body: `In ${t ? t.name : s.database}` });
  } else if ("failed" in r) {
    s.bad = r.failed;
    if (!r.failed.partly) return;
    s.over = true;
  } else {
    s.over = true;
    s.bad = { error: "The connection was cut while it ran, so OwlShell cannot tell whether it was done. Look before you try again.", detail: r.unsure };
  }
  if (t) {
    if (all && kind === "column") {
      Object.assign(t, afterColumn(t, to));
      if (to.what === "column" && to.was !== null && to.was !== to.name) delete ui.widths[t.id];
    }
    if (sinceOf(g) === null) return;
    loadStructure(g, t);
    if (kind === "column") reload(g, t);
    return;
  }
  afterObject(s, to, all);
}
// The list, and the tab of a view that was changed.
function afterObject(s: Shaping, to: Shape, all: boolean): void {
  const { group: g, database, schema } = s, was = to.what === "drop" || to.what === "truncate" ? to.name : to.was;
  const tab = tabOf(s, was);
  if (tab && all && to.what === "truncate") { delete ui.edits[tab.id]; tab.page = 0; }
  if (tab && all && to.what === "drop") removeTab(tab);
  if (tab && all && to.what === "view" && to.name !== was) {
    tab.name = tab.name === `${schema}.${was}` ? `${schema}.${to.name}` : to.name;
    tab.table = to.name;
    tab.cwd = `${schema}.${to.name}`;
    persist();
  }
  if (sinceOf(g) === null) return;
  loadObjects(g, database, schema);
  if (tab && g.tabs.includes(tab)) {
    // Its columns can be other ones now.
    if (to.what === "view") Object.assign(tab, { filters: [], any: false, sort: null, page: 0 });
    if (to.what === "view") delete ui.widths[tab.id];
    if (tab.structure) loadStructure(g, tab);
    reload(g, tab);
  }
  if (all && was === null && (to.what === "table" || to.what === "view")) openTable(g, database, schema, to.name);
}
export function stopShape(): void {
  const s = ui.shaping;
  if (s?.busy) window.owl.databases.cancel(s.group.id, s.database, `shape ${idOf(s)}`);
}
