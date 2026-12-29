// Choosing which databases a group shows. The list has only those, since a
// server can have hundreds. Leaving one out changes nothing in it.
import { ui } from "../../../shared/store/state.ts";
import { loadDatabase } from "../../sql/store/tables.ts";
import { databaseOf } from "./databases.ts";
import { losing } from "../../sql/store/edits.ts";
import { endTab } from "../../groups/store/closing.ts";
import type { CompareTab, DocTab, LocalGroup, QueryTab, RoleTab, TableTab } from "../../../../../types/state.ts";

export const tabsIn = (g: LocalGroup, databases: string[]): (TableTab | QueryTab | CompareTab | RoleTab | DocTab)[] =>
  g.tabs.filter((t): t is TableTab | QueryTab | CompareTab | RoleTab | DocTab => (t.kind === "table" || t.kind === "query" || t.kind === "compare" || t.kind === "role" || t.kind === "docs") && databases.includes(t.database));

// What goes with the tabs of the ones that are left out, for a question.
function goes(tabs: (TableTab | QueryTab | CompareTab | RoleTab | DocTab)[]): string {
  const sql = tabs.filter(t => t.kind === "query" && t.sql.trim()).length;
  return [losing(tabs), sql ? `The SQL of ${sql === 1 ? "1 query" : `${sql} queries`} is not kept.` : ""].filter(Boolean).join("\n");
}
// Answers with whether it is done, which it is not when you changed your mind.
export async function chooseDatabases(g: LocalGroup, names: string[]): Promise<boolean> {
  const gone = (databaseOf(g)?.databases || []).filter(n => !names.includes(n)), tabs = tabsIn(g, gone), said = goes(tabs);
  if (said && !confirm(`Close ${tabs.length === 1 ? "1 tab" : `${tabs.length} tabs`} of ${gone.length === 1 ? `"${gone[0]}"` : `${gone.length} databases`}?\n\n${said}`)) return false;
  const r = await window.owl.databases.choose(g.id, [...names]);
  if (r.error !== undefined) { alert(r.error); return false; }
  for (const t of tabs) endTab(t);
  for (const l of [ui.lists[g.id], ui.docLists[g.id]]) if (l) { for (const n of gone) delete l.in[n]; l.open = l.open.filter(n => !gone.includes(n)); }
  return true;
}
// Of one database, null for all. Tabs stay open: a table is found by its name,
// whether its schema is in the list or not.
export async function chooseSchemas(g: LocalGroup, database: string, names: string[] | null): Promise<boolean> {
  const r = await window.owl.databases.chooseSchemas(g.id, database, names && [...names]);
  if (r.error !== undefined) { alert(r.error); return false; }
  const d = databaseOf(g);
  if (d) { const { [database]: _, ...rest } = d.schemas; d.schemas = names ? { ...rest, [database]: [...names] } : rest; }
  loadDatabase(g, database);
  return true;
}
