// What is in the databases of a MongoDB group. See docs/mongodb.md.
import { ui, type DocList } from "../../../shared/store/state.ts";
import { databaseOf, firstOf, isShown } from "../../database/store/databases.ts";
import { tabOn } from "../../groups/store/sides.ts";
import type { LocalGroup } from "../../../../../types/state.ts";

export const docsOf = (g: LocalGroup): DocList | null => ui.docLists[g.id] || null;
const sinceOf = (g: LocalGroup): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };

// The one to open first, and the ones that were open before.
export async function loadDocs(g: LocalGroup): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  const on = tabOn(g);
  ui.docLists[g.id] ??= { since, search: "", open: [...new Set([firstOf(g), ...(on?.kind === "docs" ? [on.database] : [])])].filter(n => isShown(g, n)), shut: [], in: {} };
  const l = ui.docLists[g.id]!;
  l.since = since;
  await Promise.all([...new Set([...l.open, ...Object.keys(l.in)])].filter(n => isShown(g, n)).map(n => loadCollections(g, n)));
}
export async function loadCollections(g: LocalGroup, database: string): Promise<void> {
  const l = ui.docLists[g.id], since = sinceOf(g);
  if (!l || since === null) return;
  // Read back, since what Vue gives is not the object that was put in.
  l.in[database] ??= { list: null, sizes: {}, error: "" };
  const d = l.in[database]!;
  const r = await window.owl.databases.collections(g.id, database);
  if (ui.docLists[g.id]?.in[database] !== d || sinceOf(g) !== since || "locked" in r) return;
  if (r.error !== undefined) d.error = `${r.error}${r.detail ? ` (${r.detail})` : ""}`;
  else {
    d.list = r.collections; d.error = "";
    const s = await window.owl.databases.docSizes(g.id, database);       // after it, as it can take longer
    if (ui.docLists[g.id]?.in[database] === d && s.error === undefined && !("locked" in s)) d.sizes = s.sizes;
  }
}
export function toggleDocs(g: LocalGroup, database: string): void {
  const l = ui.docLists[g.id];
  if (!l) return;
  const at = l.open.indexOf(database);
  if (at >= 0) l.open.splice(at, 1);
  else { l.open.push(database); if (!l.in[database]?.list) loadCollections(g, database); }
}
