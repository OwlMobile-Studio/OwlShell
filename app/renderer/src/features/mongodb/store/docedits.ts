// Changing the documents of a collection. As with rows, what was changed waits in here
// until you save it, through a lost connection and the lock. The process with the
// connection works each change out, since only there a value keeps its type.
import { reactive } from "vue";
import { state, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { docsOf } from "./collections.ts";
import { docViewOf, reloadDocs } from "./docs.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { keyOf } from "../../../shared/util.ts";
import type { DocNode, DocOp, DocReview } from "../../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../../types/state.ts";

export interface DocEdit {
  key: string;
  was: string | null;               // nothing for a new one
  now: string;
  node: DocNode;                    // both in one, with what is different marked
  id: string;
  gone?: true;                      // to be deleted
  clash?: string[][];               // where somebody else changed it too
  lost?: true;                      // it is not there any more
}
export interface DocEdits { changed: Record<string, DocEdit>; added: DocEdit[] }

export const docEditsOf = (t: DocTab): DocEdits | null => ui.docEdits[t.id] || null;
export const countDocEdits = (id: string): number => { const e = ui.docEdits[id]; return e ? Object.keys(e.changed).length + e.added.length : 0; };
const mine = (t: DocTab): DocEdits => ui.docEdits[t.id] ||= { changed: {}, added: [] };
const settle = (t: DocTab): void => { if (!countDocEdits(t.id)) delete ui.docEdits[t.id]; };
export const editOf = (t: DocTab, key: string): DocEdit | undefined => docEditsOf(t)?.changed[key] || docEditsOf(t)?.added.find(a => a.key === key);

// Why the documents on screen cannot be changed, or nothing when they can.
export function whyNotDocs(g: LocalGroup, t: DocTab): string {
  const page = docViewOf(t)?.page, kind = docsOf(g)?.in[t.database]?.list?.find(o => o.name === t.collection)?.kind, link = databaseOf(g)?.link;
  if (kind === "view") return "A view cannot be edited";
  if (kind === "timeseries") return "A time series cannot be edited";
  if (databaseOf(g)?.readOnly) return "This group is read-only";
  if (link?.open && link.copyOf !== undefined) return "A copy cannot be edited";
  if (t.fields.trim() && t.fields.trim() !== "{}") return "Clear \u201cFields\u201d to edit";
  return page && !page.keys ? "These cannot be edited" : "";
}

// One after the other in a tab, so that the second change knows of the first.
const lines = new Map<string, Promise<unknown>>();
function inLine<T>(t: DocTab, fn: () => Promise<T>): Promise<T> {
  const p = (lines.get(t.id) || Promise.resolve()).then(fn);
  lines.set(t.id, p.catch(() => {}));
  return p;
}
export const settledDocs = async (t: DocTab): Promise<void> => { await lines.get(t.id); };

// Where the bytes are: with the change, or on the page.
function from(t: DocTab, key: string): { doc: number } | { was: string | null; now: string } | null {
  const e = editOf(t, key), doc = docViewOf(t)?.page?.keys?.indexOf(key) ?? -1;
  return e ? { was: e.was, now: e.now } : doc >= 0 ? { doc } : null;
}
const GONE = "That document is not on screen any more.";
// Answers with what is wrong, or nothing.
export const editDoc = (g: LocalGroup, t: DocTab, key: string, op: DocOp | null, gone = false): Promise<string> => inLine(t, async () => {
  const of = from(t, key);
  if (!of) return GONE;
  const r = await window.owl.databases.docDraft(g.id, t.database, t.id, of, op && ("path" in op ? { ...op, path: [...op.path] } : { ...op }));
  if ("locked" in r) return "";
  if (r.error !== undefined) return r.error;
  const add = docEditsOf(t)?.added.find(a => a.key === key);
  if (add) { Object.assign(add, { now: r.now, node: r.node, id: r.id }); return ""; }
  // The page was loaded again meanwhile, and another one is in its place.
  if (r.key !== key || r.was === null) return GONE;
  const had = docEditsOf(t)?.changed[key];
  if (r.same && !gone) delete mine(t).changed[key];
  else mine(t).changed[key] = { key, was: r.was, now: r.now, node: r.node, id: r.id, ...(gone ? { gone: true as const } : {}), ...(had?.clash ? { clash: had.clash } : {}) };
  settle(t);
  return "";
});
export async function deleteDoc(g: LocalGroup, t: DocTab, key: string): Promise<void> {
  const e = docEditsOf(t), i = e?.added.findIndex(a => a.key === key) ?? -1;
  if (e && i >= 0) { e.added.splice(i, 1); settle(t); return; }
  const bad = await editDoc(g, t, key, null, true);
  if (bad) alert(bad);
}
export function revertDoc(t: DocTab, key: string): void { const e = docEditsOf(t); if (e) delete e.changed[key]; settle(t); }
export function revertDocs(t: DocTab): void {
  const n = countDocEdits(t.id);
  if (n > 1 && !confirm(`Revert ${n} documents?\n\nThey go back to what is in the database. What you typed is lost.`)) return;
  delete ui.docEdits[t.id];
}
// More of one that is changed, which is not what the page has.
export async function moreOfEdit(g: LocalGroup, t: DocTab, e: DocEdit, path: number[], node: DocNode): Promise<void> {
  const now = e.now, r = await window.owl.databases.docPeek(g.id, t.database, e.was, now, [...path], node.kids?.length || 0);
  if (editOf(t, e.key)?.now !== now || "locked" in r) return;
  if (r.error !== undefined) alert(r.error);
  else if (node.kids) node.kids.push(...r.node.kids || []);
  else { node.text = r.node.text; if (r.node.cut) node.cut = true; else delete node.cut; }
}

// ---- as text ----------------------------------------------------------------
export interface DocJson { group: LocalGroup; tab: DocTab; key: string | null; title: string; text: string; bad: string; busy: boolean }
// `copy`: a new one that begins as that one. Without a key it begins empty.
export async function openJson(g: LocalGroup, t: DocTab, key: string | null, copy = false): Promise<void> {
  await settledDocs(t);
  const of = key === null ? null : from(t, key);
  if (key !== null && !of) return alert(GONE);
  const r = await window.owl.databases.docJson(g.id, t.database, t.id, of && ("doc" in of ? of : { now: of.now }), copy);
  if ("locked" in r) return;
  if (r.error !== undefined) return alert(r.error);
  const fresh = key === null || copy;
  ui.docJson = { group: g, tab: t, key: fresh ? null : key, title: fresh ? "New document" : "Edit document", text: r.text, bad: "", busy: false };
}
let next = 0;
export async function keepJson(): Promise<void> {
  const j = ui.docJson;
  if (!j || j.busy) return;
  Object.assign(j, { busy: true, bad: "" });
  const op: DocOp = { do: "json", text: j.text };
  if (j.key !== null) j.bad = await editDoc(j.group, j.tab, j.key, op);
  else {
    const r = await window.owl.databases.docDraft(j.group.id, j.tab.database, j.tab.id, null, op);
    if ("locked" in r) { j.busy = false; return; }
    if (r.error !== undefined) j.bad = r.error;
    else mine(j.tab).added.unshift({ key: `new ${++next}`, was: null, now: r.now, node: r.node, id: r.id });
  }
  j.busy = false;
  if (!j.bad && ui.docJson === j) ui.docJson = null;
}

// ---- saving -------------------------------------------------------------------
export interface DocSaving {
  group: LocalGroup;
  tab: DocTab;
  review: DocReview | null;
  busy: boolean;
  bad: { error: string; detail?: string } | null;
  again: boolean;                   // what is shown is not what there is to save any more
  lost: number;                     // documents that are not there any more
  changed: number;                  // and those that somebody else changed
}
export async function reviewDocs(g: LocalGroup, t: DocTab): Promise<void> {
  await settledDocs(t);
  const e = docEditsOf(t);
  if (!e || !databaseOf(g)?.link?.open || whyNotDocs(g, t) || ui.docSaving?.busy) return;
  const s: DocSaving = reactive({ group: g, tab: t, review: null, busy: true, bad: null, again: false, lost: 0, changed: 0 });
  ui.docSaving = s;
  const r = await window.owl.databases.docReview(g.id, t.database, t.id, {
    collection: t.collection,
    changed: Object.values(e.changed).map(x => ({ key: x.key, was: x.was!, now: x.gone ? null : x.now })),
    added: e.added.map(x => ({ key: x.key, now: x.now })).reverse(),                 // the newest is on top
  });
  s.busy = false;
  if (r.error !== undefined) s.bad = r; else s.review = r;
}
export function dropLostDocs(): void {
  const s = ui.docSaving, e = s && docEditsOf(s.tab);
  if (!s || !e) return;
  for (const x of Object.values(e.changed)) if (x.lost) delete e.changed[x.key];
  settle(s.tab);
  ui.docSaving = null;
  if (docEditsOf(s.tab)) reviewDocs(s.group, s.tab);
}
export const documents = (n: number): string => (n === 1 ? "1 document" : `${n.toLocaleString()} documents`);
export async function saveDocs(): Promise<void> {
  const s = ui.docSaving, e = s && docEditsOf(s.tab);
  if (!s?.review || !e || s.busy || s.again) return;
  Object.assign(s, { busy: true, bad: null });
  const r = await window.owl.databases.docApply(s.group.id, s.tab.database, s.tab.id, s.review.id);
  s.busy = false;
  if ("locked" in r) return;
  if ("error" in r && r.error !== undefined) { s.bad = r; s.again = true; return; }
  if ("saved" in r) {
    delete ui.docEdits[s.tab.id];
    if (ui.docSaving === s) ui.docSaving = null;
    showToast({ key: keyOf(s.tab), title: `${documents(r.saved)} saved in ${s.tab.name}`, body: "" });
  } else if ("done" in r) {
    s.again = true;
    for (const k of r.done) { delete e.changed[k]; e.added = e.added.filter(a => a.key !== k); }
    const part = r.done.length ? `${documents(r.done.length)} ${r.done.length === 1 ? "is" : "are"} saved, and the rest is not.` : "Nothing was saved.";
    if ("clashes" in r) {
      const said: string[] = [];
      for (const c of r.clashes) {
        const x = e.changed[c.key];
        if (!x) continue;
        said.push(`${x.id}: ${c.was === null ? "not there any more" : c.paths.filter(p => p.length).slice(0, 6).map(p => p.join(".")).join(", ") || "changed"}`);
        if (c.was === null) { x.lost = true; s.lost++; continue; }
        s.changed++;
        // Yours again, on top of what is there now.
        const d = await window.owl.databases.docDraft(s.group.id, s.tab.database, s.tab.id, { was: c.was, now: c.now ?? c.was }, null);
        if ("locked" in d || d.error !== undefined || d.was === null) continue;
        if (d.same && !x.gone) delete e.changed[c.key]; else Object.assign(x, { was: d.was, now: d.now, node: d.node, clash: c.paths });
      }
      const n = r.clashes.length;
      s.bad = { error: `${part} ${n === 1 ? "A document was" : `${n} documents were`} changed or deleted by somebody else since you loaded ${n === 1 ? "it" : "them"}.`, detail: [...said.slice(0, 8), ...(n > 8 ? [`and ${n - 8} more`] : [])].join("\n") };
    } else if ("failed" in r) s.bad = { ...r.failed, error: `${part} ${r.failed.error}` };
    else s.bad = { error: `The connection was cut while saving, so OwlShell cannot tell whether ${r.done.length ? "the rest" : "it"} was saved. Your changes are still here. Load the documents again and look before you save them once more.`, detail: r.unsure };
    settle(s.tab);
  }
  if (databaseOf(s.group)?.link?.open && state.groups.includes(s.group)) reloadDocs(s.group, s.tab);
}
