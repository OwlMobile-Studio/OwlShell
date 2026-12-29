// What Ctrl+K says about the tabs of a Database group, and what it finds in the lists.
import { isDatabaseGroup } from "./groups.ts";
import type { DbObject, DocObject } from "../../../../types/db.ts";
import type { LocalGroup, Tab } from "../../../../types/state.ts";

const join = (...x: string[]): string => x.filter(Boolean).join("  \u00b7  ");
// Where a tab is: its folder, or for one of a database what it shows.
export function whereOf(t: Tab): string {
  switch (t.kind) {
    case "table": return join("Table or view", t.database, `${t.schema}.${t.table}`);
    case "docs": return join("Collection", t.database, t.collection);
    case "query": return join("Query", t.database);
    case "compare": return "Comparison";
    case "role": return join(t.of ? (t.of.kind === "role" ? "Role" : "User") : "User or role", t.of ? t.database : "");
    default: return t.cwd;
  }
}

// `schema` is null for MongoDB, which has none.
export interface Thing { group: LocalGroup; database: string; schema: string | null; name: string; kind: string }
export interface Lists {
  lists: Record<string, { in: Record<string, { objects: Record<string, DbObject[] | undefined> } | undefined> } | undefined>;
  docLists: Record<string, { in: Record<string, { list: DocObject[] | null } | undefined> } | undefined>;
}
const KIND: Record<string, string> = { table: "Table", view: "View", collection: "Collection", timeseries: "Time series" };
export const thingInfo = (t: Thing, group: string): string => join(KIND[t.kind] || t.kind, group, t.schema === null ? t.database : `${t.database}.${t.schema}`);
// Tables and collections by their names, out of the lists that were read. First of the group
// you are in. Not those that have a tab, which is found anyway.
export function thingsIn(groups: LocalGroup[], current: unknown, l: Lists, words: string[], nameOf: (g: LocalGroup) => string, most = 50): Thing[] {
  if (!words.length) return [];
  const out: Thing[] = [], fits = (t: Thing, g: string): boolean => { const text = `${t.name} ${thingInfo(t, g)}`.toLowerCase(); return words.every(w => text.includes(w)) && words.some(w => t.name.toLowerCase().includes(w)); };
  for (const g of [...groups].sort((a, b) => Number(b === current) - Number(a === current))) {
    if (!isDatabaseGroup(g)) continue;
    const name = nameOf(g), open = new Set(g.tabs.map(t => (t.kind === "table" ? `${t.database}\n${t.schema}\n${t.table}` : t.kind === "docs" ? `${t.database}\n\n${t.collection}` : "")));
    const add = (t: Thing): boolean => { if (!open.has(`${t.database}\n${t.schema ?? ""}\n${t.name}`) && fits(t, name)) out.push(t); return out.length < most; };
    for (const [database, d] of Object.entries(l.lists[g.id]?.in || {})) for (const [schema, all] of Object.entries(d?.objects || {})) for (const o of all || []) if (o.kind !== "sequence" && !add({ group: g, database, schema, name: o.name, kind: o.kind })) return out;
    for (const [database, d] of Object.entries(l.docLists[g.id]?.in || {})) for (const o of d?.list || []) if (!add({ group: g, database, schema: null, name: o.name, kind: o.kind })) return out;
  }
  return out;
}
