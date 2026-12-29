// The tab of a collection: what it asks, and the documents that came. Only held
// here, as for tables, and gone with the connection.
import { state, ui, type DocView } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { persist, savePrefs } from "../../../shared/store/saving.ts";
import { select } from "../../groups/store/tabs.ts";
import { also, orderBy } from "../docs.ts";
import { suggestCommand } from "../mongocommandsuggest.ts";
import { isCommand } from "../../../../../db/rules.ts";
import { suggestMongoSql } from "../mongosqlsuggest.ts";
import { docsOf, loadCollections } from "./collections.ts";
import { fieldsSeen, suggestMongo, type KnownField, type Part } from "../mongosuggest.ts";
import type { Offer } from "../../database/store/suggesting.ts";
import type { DocFields, DocNode, DocPage, DocQuery, DocSql } from "../../../../../types/db.ts";
import type { DocTab, Group, LocalGroup, QueryTab } from "../../../../../types/state.ts";

const sinceOf = (g: Group): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };
export const docViewOf = (t: DocTab): DocView | null => ui.docViews[t.id] || null;

let next = 0;
export function openCollection(g: LocalGroup, database: string, collection: string, opts: { name?: string; select?: boolean } = {}): DocTab {
  const have = g.tabs.find((t): t is DocTab => t.kind === "docs" && t.database === database && t.collection === collection);
  if (have) { if (opts.select !== false) select(have); return have; }
  const asked = { filter: "", fields: "", sort: "" };
  g.tabs.push({ id: `M${++next}`, kind: "docs", database, collection, name: opts.name || collection, cwd: collection, state: "idle", ...asked, draft: { ...asked }, side: "docs", page: 0, size: state.prefs.tableRows });
  const t = g.tabs[g.tabs.length - 1] as DocTab;
  if (opts.select !== false) select(t);
  persist();
  return t;
}
export function forgetDocs(g: Group, t: DocTab): void {
  delete ui.docViews[t.id];
  delete ui.docFields[t.id];
  delete ui.docMade[t.id];
  delete ui.docEdits[t.id];
  if (g.device === undefined && sinceOf(g) !== null) window.owl.databases.docLeave(g.id, t.database, t.id);
}

const queryOf = (t: DocTab): DocQuery => ({ collection: t.collection, filter: t.filter, fields: t.fields, sort: t.sort, page: t.page, size: t.size, ...(t.skip ? { skip: t.skip } : {}), ...(t.limit ? { limit: t.limit } : {}) });
export async function loadDocuments(g: LocalGroup, t: DocTab, again = false): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  const was = ui.docViews[t.id];
  ui.docViews[t.id] = { since, turn: (was?.turn || 0) + 1, page: was?.page || null, busy: true, error: null, count: was?.count ?? null, counting: false, open: {} };
  const v = ui.docViews[t.id]!;
  const r = t.steps ? await window.owl.databases.docSteps(g.id, t.database, t.id, { collection: t.collection, steps: t.steps.map(s => ({ ...s })) }, t.page, t.size, again) : await window.owl.databases.docFind(g.id, t.database, t.id, queryOf(t));
  if (ui.docViews[t.id] !== v) return;                    // asked for something else since
  v.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { v.error = r; v.page = null; } else { v.page = r; if (r.total !== undefined) v.count = r.capped ? null : r.total; }
}
export const reloadDocs = (g: LocalGroup, t: DocTab): Promise<void> => { const v = ui.docViews[t.id]; if (v) v.count = null; return loadDocuments(g, t, true); };
// What is in the three fields, from its first page.
export function findDocs(g: LocalGroup, t: DocTab, change: Partial<DocTab["draft"]> = {}): void {
  Object.assign(t.draft, change);
  Object.assign(t, t.draft, { page: 0 });
  reloadDocs(g, t);
}
export const sortDocs = (g: LocalGroup, t: DocTab, name: string): void => findDocs(g, t, { sort: orderBy(t.sort, name) });
export const findAlso = (g: LocalGroup, t: DocTab, path: string[], node: DocNode): void => findDocs(g, t, { filter: also(t.filter, path, node) });
export function pageDocs(g: LocalGroup, t: DocTab, page: number): void { t.page = Math.max(0, page); loadDocuments(g, t); }
export function sizeDocs(g: LocalGroup, t: DocTab, size: number): void {
  if (size === t.size) return;
  t.page = Math.floor(t.page * t.size / size);
  t.size = size;
  savePrefs({ tableRows: size });
  loadDocuments(g, t);
}
export async function countDocs(g: LocalGroup, t: DocTab): Promise<void> {
  const v = ui.docViews[t.id];
  if (!v || v.counting) return;
  v.counting = true;
  const r = await window.owl.databases.docCount(g.id, t.database, t.id, queryOf(t));
  if (ui.docViews[t.id] !== v) return;
  v.counting = false;
  if (r.error === undefined) v.count = r.count; else if (r.error !== "Stopped." && !("locked" in r)) alert(r.error);
}
export async function stopDocs(g: LocalGroup, t: DocTab): Promise<void> {
  const r = await window.owl.databases.docStop(g.id, t.database, t.id);
  if (r.error !== undefined && !("locked" in r)) alert(`It could not be stopped.\n\n${r.error}`);
}
// The rest of a value that came cut, or more of what is in it.
export async function moreOf(g: LocalGroup, t: DocTab, doc: number, path: number[], node: DocNode): Promise<void> {
  const page = docViewOf(t)?.page;
  const r = await window.owl.databases.docOpen(g.id, t.database, t.id, doc, [...path], node.kids?.length || 0);
  if (docViewOf(t)?.page !== page || "locked" in r) return;
  if (r.error !== undefined) alert(r.error);
  else if (node.kids) node.kids.push(...r.node.kids || []);
  else { node.text = r.node.text; if (r.node.cut) node.cut = true; else delete node.cut; }
}
export async function copyDoc(g: LocalGroup, t: DocTab, doc: number | { was: string | null; now: string }, path: number[] = []): Promise<void> {
  const r = await window.owl.databases.docText(g.id, t.database, t.id, typeof doc === "object" ? { was: doc.was, now: doc.now } : doc, [...path]);
  if ("locked" in r) return;
  if (r.error !== undefined) alert(r.error);
  else await navigator.clipboard.writeText(r.text).catch(() => alert("That could not be copied."));
}

// ---- which fields there are
export const docFieldsOf = (t: DocTab) => ui.docFields[t.id] || null;
export async function readFields(g: LocalGroup, t: DocTab): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  const made = ui.docFields[t.id]?.made || null;
  ui.docFields[t.id] = { since, busy: true, made, error: null };
  const v = ui.docFields[t.id]!, r = await window.owl.databases.docFields(g.id, t.database, t.id, t.collection);
  if (ui.docFields[t.id] !== v) return;
  v.busy = false;
  if ("locked" in r) return;
  if (r.error === undefined) v.made = r;
  else if (r.error !== "Stopped.") { v.error = r; v.made = null; }
}
// Of what is here already. Typing never asks the server. A page that shows only some
// of the fields adds to what was known, so the last ones are kept.
const seen = new WeakMap<DocTab, { page: DocPage | null; made: DocFields | null; fields: KnownField[] }>();
export function suggestDocs(t: DocTab, part: Part, text: string, at: number, asked: boolean): Offer {
  const page = docViewOf(t)?.page || null, made = docFieldsOf(t)?.made || null;
  let k = seen.get(t);
  if (!k || (page && k.page !== page) || k.made !== made) {
    const fresh = fieldsSeen(page, made?.fields || []), ids = new Set(fresh.map(f => JSON.stringify(f.path)));
    k = { page, made, fields: [...fresh, ...(k?.fields || []).filter(f => !ids.has(JSON.stringify(f.path)))].slice(0, 3000) };
    seen.set(t, k);
  }
  return { now: suggestMongo(text, at, part, k.fields, asked), later: null };
}

// ---- SQL. What it becomes is run as if you had typed it in the tab of the
// collection, so paging, counting and stopping are the same.
export function sqlDocs(t: QueryTab): DocTab {
  const none = { filter: "", fields: "", sort: "" };
  t.docs ??= { id: t.id, kind: "docs", database: t.database, collection: "", name: t.name, cwd: "", state: "idle", ...none, draft: none, side: "docs", page: 0, size: state.prefs.tableRows };
  return t.docs;
}
export const readDocSql = (g: LocalGroup, t: QueryTab, sql: string) => window.owl.databases.docSql(g.id, t.database, sql, sqlDocs(t).size);
export async function runDocSql(g: LocalGroup, t: QueryTab, sql: string): Promise<void> {
  const since = sinceOf(g), d = sqlDocs(t);
  if (since === null || !sql.trim() || ui.docViews[t.id]?.busy) return;
  ui.docViews[t.id] = { since, turn: 0, page: null, busy: true, error: null, count: null, counting: false, open: {} };
  const v = ui.docViews[t.id]!, r = await readDocSql(g, t, sql);
  if (ui.docViews[t.id] !== v) return;
  v.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { v.error = r; return; }
  Object.assign(d, { collection: r.collection, filter: r.filter, fields: r.fields, sort: r.sort, skip: r.skip, limit: r.limit, names: r.names, steps: r.steps, page: 0 });
  await loadDocuments(g, d, true);
  fieldsIn(g, t.database, d.collection);
}
// To go on from there, in the tab of the collection.
export function sqlAsFilter(g: LocalGroup, t: QueryTab, s: DocSql): void {
  const d = openCollection(g, t.database, s.collection);
  d.side = "docs";
  findDocs(g, d, { filter: s.filter, fields: s.fields, sort: s.sort });
}
// The fields of a collection, of every tab that has some of it here. They stay known
// while it is connected, as the next page can be of something else.
const read = new WeakSet<object>(), met = new Map<string, { since: number; fields: Map<string, KnownField> }>();
export function fieldsIn(g: LocalGroup, database: string, collection: string): KnownField[] {
  const since = sinceOf(g), key = JSON.stringify([g.id, database, collection]);
  if (since === null) return [];
  let mine = met.get(key);
  if (mine?.since !== since) met.set(key, mine = { since, fields: new Map() });
  const add = (from: object, l: () => KnownField[]): void => { if (read.has(from)) return; read.add(from); for (const f of l()) { const id = JSON.stringify(f.path); if (mine.fields.size < 3000 && !mine.fields.has(id)) mine.fields.set(id, f); } };
  for (const x of g.tabs) {
    const t = x.kind === "docs" ? x : x.kind === "query" ? x.docs : undefined;
    if (!t || t.database !== database || t.collection !== collection) continue;
    const page = docViewOf(t)?.page, made = docFieldsOf(t)?.made;
    if (made) add(made, () => fieldsSeen(null, made.fields));
    // With fields that were chosen, a name can be one that you gave it.
    if (page && !t.steps && !t.fields.trim()) add(page, () => fieldsSeen(page, []));
  }
  return [...mine.fields.values()];
}
export function suggestSqlDocs(g: LocalGroup, t: QueryTab, sql: string, at: number, asked: boolean): Offer {
  const have = docsOf(g)?.in[t.database];
  // The names of the collections are read once. The fields are those of documents that are here.
  const later = !have && docsOf(g) && sinceOf(g) !== null ? loadCollections(g, t.database) : null;
  return { now: (isCommand(sql) ? suggestCommand : suggestMongoSql)(sql, at, have?.list || [], c => fieldsIn(g, t.database, c), asked), later };
}
