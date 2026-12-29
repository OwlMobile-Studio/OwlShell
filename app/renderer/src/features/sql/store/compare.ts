// Comparing how the tables of two schemas are made, which can be of two groups.
// It reads each of them as the Structure side does, and changes nothing.
import { state, ui, type CompareView } from "../../../shared/store/state.ts";
import { databaseOf, sqlOf } from "../../database/store/databases.ts";
import { select } from "../../groups/store/tabs.ts";
import { compareRows } from "./rowcompare.ts";
import { compareAllRows } from "./rowlist.ts";
import { isBackup, pairUp, partsOf } from "../dbcompare.ts";
import type { SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, CompareWhat, LocalGroup, TableTab } from "../../../../../types/state.ts";

let next = 0;

export const compareOf = (t: CompareTab): CompareView | null => ui.compares[t.id] || null;
export const groupAt = (at: SchemaAt): LocalGroup | null => state.groups.find((g): g is LocalGroup => g.device === undefined && g.id === at.group) || null;
export const isLive = (at: SchemaAt): boolean => !!databaseOf(groupAt(at))?.link?.open;
// All of its name: PROD.shops.orders, and with its schema on PostgreSQL.
export const nameAt = (at: SchemaAt, table: string | null = null): string => {
  const g = groupAt(at);
  return [g?.name || "(a group that is gone)", at.database, ...(sqlOf(g)?.engine === "postgres" ? [at.schema] : []), ...(table ? [table] : [])].join(".");
};
export const tabsAt = (at: SchemaAt, tables: string[]): TableTab[] => (groupAt(at)?.tabs || []).filter((x): x is TableTab => x.kind === "table" && x.database === at.database && x.schema === at.schema && tables.includes(x.table));

// `one` for a single table, or none for all of them.
export function openCompare(g: LocalGroup, at: SchemaAt, there: SchemaAt, one: CompareTab["one"] = null, what: CompareWhat = "structure"): void {
  g.tabs.push({ id: `C${++next}`, kind: "compare", database: at.database, schema: at.schema, there, one, on: null, all: false, what, side: what === "rows" ? "rows" : "structure", show: "changed", without: [], cwd: "", state: "idle", name: `${one ? one.here : at.schema === "public" || at.schema === at.database ? at.database : at.schema} / ${there.group === g.id ? (there.database === at.database ? there.schema : there.database) : groupAt(there)?.name || there.database}` });
  const t = g.tabs[g.tabs.length - 1] as CompareTab;
  select(t);                         // which is what loads how it is made
  if (what !== "structure") (one ? compareRows : compareAllRows)(g, t);
}

export async function runCompare(g: LocalGroup, t: CompareTab): Promise<void> {
  const here: SchemaAt = { group: g.id, database: t.database, schema: t.schema }, sides = [here, t.there];
  if (!sides.every(isLive)) return;
  // A new one each time, so that an older run finds itself out.
  ui.compares[t.id] = { busy: true, error: null, items: [] };
  const v = ui.compares[t.id]!, mine = () => ui.compares[t.id] === v;
  const fail = (r: { error?: string; detail?: string }) => { if (mine()) Object.assign(v, { busy: false, error: { error: r.error || "", detail: r.detail } }); };
  if (t.one) v.items = [{ ...t.one, parts: null, error: "" }];
  else if (databaseOf(g)?.engine === "mongodb") {
    const lists = await Promise.all(sides.map(s => window.owl.databases.collections(s.group, s.database)));
    if (!mine()) return;
    const names: string[][] = [];
    for (const r of lists) {
      if ("locked" in r) return;
      if (r.error !== undefined) return fail(r);
      names.push(r.collections.map(o => o.name));
    }
    v.items = pairUp(names[0]!, names[1]!).map(p => ({ ...p, parts: null, error: "" }));
  } else {
    const lists = await Promise.all(sides.map(s => window.owl.databases.objects(s.group, s.database, s.schema)));
    if (!mine()) return;
    const names: string[][] = [];
    for (const r of lists) {
      if ("locked" in r) return;
      if (r.error !== undefined) return fail(r);
      names.push(r.objects.filter(o => o.kind !== "sequence" && !isBackup(o.name)).map(o => o.name));
    }
    v.items = pairUp(names[0], names[1]).map(p => ({ ...p, parts: null, error: "" }));
  }
  if (databaseOf(g)?.engine === "mongodb") {
    for (const item of v.items) {
      if (item.here === null || item.there === null) continue;
      const r = await window.owl.databases.docPair({ group: g.id, database: t.database }, item.here, { group: t.there.group, database: t.there.database }, item.there);
      if (!mine() || "locked" in r) return;
      if (r.error !== undefined) item.error = r.error; else item.parts = r.parts;
      if (!sides.every(isLive)) return fail({ error: "The connection was closed." });
    }
    v.busy = false;
    return;
  }
  const product = sides.map(s => { const l = sqlOf(groupAt(s))?.link; return l?.open ? l.product : ""; });
  for (const item of v.items) {
    const read = (at: SchemaAt, name: string) => window.owl.databases.structure(at.group, at.database, at.schema, name);
    // One that is only on one side is read as well, to be made on the other.
    if (item.here === null || item.there === null) {
      const r = await (item.here === null ? read(t.there, item.there!) : read(here, item.here));
      if (!mine() || "locked" in r) return;
      if (r.error !== undefined) item.error = r.error; else item.made = item.here === null ? [null, r] : [r, null];
      continue;
    }
    const [a, b] = await Promise.all([read(here, item.here), read(t.there, item.there)]);
    if (!mine() || "locked" in a || "locked" in b) return;
    // One that cannot be read is said beside its name, and the others go on.
    if (a.error !== undefined) item.error = a.error;
    else if (b.error !== undefined) item.error = b.error;
    else if (!a.columns.length && !a.view || !b.columns.length && !b.view) item.error = `There is no table called "${a.columns.length ? item.there : item.here}" that you may read.`;
    else {
      item.made = [a, b];
      item.parts = partsOf(a, b, product[0] === product[1]);
    }
    if (!sides.every(isLive)) return fail({ error: "The connection was closed." });
  }
  v.busy = false;
}
export const stopCompare = (t: CompareTab): void => {
  const v = ui.compares[t.id];
  if (v?.busy) ui.compares[t.id] = { ...v, busy: false, error: v.items.length ? null : { error: "Stopped." } };
};
