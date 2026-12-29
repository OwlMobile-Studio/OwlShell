// The names that the SQL editor suggests from: what the list has of a database,
// and the columns of the tables that a query names. Those are asked for once, and
// again after something ran that can have changed them.
import { sqlOf } from "./databases.ts";
import { inOf, loadDatabase, loadObjects, schemasIn } from "../../sql/store/tables.ts";
import { ui } from "../../../shared/store/state.ts";
import { suggest, type Suggestions } from "../sqlsuggest.ts";
import type { DbColumn } from "../../../../../types/db.ts";
import type { LocalGroup } from "../../../../../types/state.ts";

export interface Offer { now: Suggestions | null; later: Promise<unknown> | null }     // `later`: ask again then, there is more to know
interface Known { since: number; columns: Map<string, DbColumn[] | null> }              // null while it is on its way
const known = new Map<string, Known>();
const idOf = (g: LocalGroup, database: string) => JSON.stringify([g.id, database]);
export const forgetColumns = (g: LocalGroup, database: string): void => { known.delete(idOf(g, database)); };

// What is on its way, so that two who ask wait for the same.
const coming = new Map<string, Promise<unknown>>();
function once(key: string, ask: () => Promise<unknown>): Promise<unknown> {
  let p = coming.get(key);
  if (!p) coming.set(key, p = ask().finally(() => coming.delete(key)));
  return p;
}

export function suggestIn(g: LocalGroup, database: string, sql: string, at: number, asked: boolean): Offer {
  const d = sqlOf(g), link = d?.link, waits: Promise<unknown>[] = [];
  if (!d || !link?.open || !d.databases.includes(database) || !ui.lists[g.id]) return { now: null, later: null };
  const id = idOf(g, database), l = inOf(g, database), wanted = new Set(schemasIn(g, database).map(s => s.name));
  let mine = known.get(id);
  if (!mine || mine.since !== link.since) known.set(id, mine = { since: link.since, columns: new Map() });
  // One that is not in the list is read when the query names it.
  for (const s of l?.schemas || []) if (sql.toLowerCase().includes(`${s.name.toLowerCase()}.`) || sql.includes(`"${s.name}".`)) wanted.add(s.name);
  if (!l?.schemas) { if (!l?.error) waits.push(once(id, () => loadDatabase(g, database))); }
  else if (!l.error) for (const s of wanted) if (!l.objects[s]) waits.push(once(`${id}${s}`, () => loadObjects(g, database, s)));
  const columns = (schema: string, table: string): DbColumn[] | null => {
    const key = JSON.stringify([schema, table]), have = mine.columns.get(key);
    if (have) return have;
    waits.push(once(`${id}${key}`, async () => {
      mine.columns.set(key, null);
      const r = await window.owl.databases.columns(g.id, database, schema, table);
      // One that may not be read has none to suggest, and is not asked for with every letter.
      mine.columns.set(key, "columns" in r && r.columns ? r.columns : []);
    }));
    return null;
  };
  const tables = (l?.schemas || []).flatMap(s => (l!.objects[s.name] || []).flatMap(o => (o.kind === "sequence" ? [] : [{ schema: s.name, name: o.name, kind: o.kind, shown: s.shown }])));
  const now = suggest(sql, at, d.engine, { tables, schemas: [...new Set([...wanted, ...(l?.schemas || []).map(s => s.name)])], columns }, asked);
  return { now, later: waits.length ? Promise.all(waits) : null };
}
