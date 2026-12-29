// How a collection is made: its indexes and rules, and the dialog that changes them,
// or makes, empties and drops a collection. The command is always shown first.
import { reactive } from "vue";
import { ui, type DocMadeView } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { docsOf, loadCollections } from "./collections.ts";
import { openCollection, reloadDocs } from "./docs.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { keyOf } from "../../../shared/util.ts";
import { wordy } from "../docmade.ts";
import type { DocObject, DocPlanned, DocWish } from "../../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../../types/state.ts";

const sinceOf = (g: LocalGroup): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };
export const kindIn = (g: LocalGroup, database: string, collection: string): DocObject["kind"] | undefined => docsOf(g)?.in[database]?.list?.find(o => o.name === collection)?.kind;
export const docMadeOf = (t: DocTab): DocMadeView | null => ui.docMade[t.id] || null;
export const ruleOpen = (id: string): boolean => { const r = ui.docMade[id]?.rule; return !!r && (r.text !== r.was.text || r.action !== r.was.action); };

// Rules you changed stay as you typed them. `fresh` gives them up for those that are there.
export async function loadMade(g: LocalGroup, t: DocTab, fresh = false): Promise<void> {
  const since = sinceOf(g);
  if (since === null) return;
  const had = ui.docMade[t.id];
  ui.docMade[t.id] = { since, busy: true, made: had?.made || null, error: null, rule: had?.rule || null };
  const v = ui.docMade[t.id]!, r = await window.owl.databases.docMade(g.id, t.database, t.collection);
  if (ui.docMade[t.id] !== v) return;
  v.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { v.error = r; v.made = null; return; }
  v.made = r;
  if (fresh || !ruleOpen(t.id)) v.rule = r.rules && { text: r.rules.text, action: r.rules.action, was: { text: r.rules.text, action: r.rules.action } };
}

// ---- the dialog
export interface DocChange {
  group: LocalGroup; database: string; key: string;
  wish: DocWish; form: boolean;
  shown: string;                    // the command, while you type
  plan: DocPlanned | null;          // what was looked up, and can run
  busy: "" | "look" | "run";
  bad: { error: string; detail?: string } | null;
  over: boolean;
}
let next = 0;
export function askChange(g: LocalGroup, database: string, wish: DocWish): void {
  if (ui.docChange?.busy) return;
  const form = wish.do === "create" || wish.do === "index";
  const x: DocChange = { group: g, database, key: `C${++next}`, wish, form, shown: "", plan: null, busy: "", bad: null, over: false };
  ui.docChange = reactive(x) as DocChange;
  if (!form) lookAt();
}
export const askNewCollection = (g: LocalGroup, database: string): void => askChange(g, database, { do: "create", collection: "", kind: "collection", mb: 100, time: "", meta: "" });
export function closeChange(): void {
  const x = ui.docChange;
  if (!x || x.busy === "run") return;
  ui.docChange = null;
  if (sinceOf(x.group) !== null) window.owl.databases.docLeave(x.group.id, x.database, x.key);       // and what it was looking up
}
export const stopChange = (): void => { const x = ui.docChange; if (x?.busy) window.owl.databases.docStop(x.group.id, x.database, x.key); };
const bare = (w: DocWish): DocWish => JSON.parse(JSON.stringify(w)) as DocWish;
let turn = 0;
// Only the command. What is typed by half is no mistake yet, but it is said.
export async function showChange(): Promise<void> {
  const x = ui.docChange, mine = ++turn;
  if (!x || x.busy) return;
  const r = await window.owl.databases.docIntend(x.group.id, x.database, x.key, bare(x.wish), false);
  if (mine !== turn || ui.docChange !== x || x.busy || "locked" in r) return;
  if (r.error !== undefined) { x.shown = ""; if (r.error !== "Stopped.") x.bad = r; } else { x.shown = r.command; x.bad = null; }
}
export async function lookAt(): Promise<void> {
  const x = ui.docChange;
  if (!x || x.busy) return;
  turn++;
  Object.assign(x, { busy: "look", bad: null, plan: null });
  const r = await window.owl.databases.docIntend(x.group.id, x.database, x.key, bare(x.wish), true);
  x.busy = "";
  if (ui.docChange !== x || "locked" in r) return;
  if (r.error !== undefined) {
    const at = r.typed?.at ?? -1, w = x.wish, b = w.do === "rules" && at >= 0 ? w.text.slice(0, at).split("\n") : null;
    x.bad = b ? { ...r, error: `Line ${b.length}, character ${b.at(-1)!.length + 1}: ${r.error}` } : r;
    x.over = !x.form;
    return;
  }
  x.plan = r; x.shown = r.command;
  // With nothing to say about it, once is enough: you have seen the command.
  if (x.form && !wordy(r)) await runChange();
}
export async function runChange(): Promise<void> {
  const x = ui.docChange;
  if (!x?.plan || x.busy || x.over) return;
  Object.assign(x, { busy: "run", bad: null });
  const r = await window.owl.databases.docCarry(x.group.id, x.database, x.key, x.plan.id), w = x.wish, g = x.group;
  Object.assign(x, { busy: "", plan: null });
  if ("locked" in r) { ui.docChange = null; return; }
  if ("error" in r && r.error !== undefined) { x.bad = r; x.over = !x.form; }
  else if ("unsure" in r) { x.over = true; x.bad = { error: "The connection was cut, so OwlShell cannot tell whether it was done. Look at the collection before you try again.", detail: r.unsure }; }
  else {
    if (ui.docChange === x) ui.docChange = null;
    const gone = "gone" in r ? r.gone : undefined, title = { create: `Created ${w.collection}`, index: "Index added", dropIndex: "Index removed", rules: `Saved the rules of ${w.collection}`, empty: `Deleted ${(gone ?? 0).toLocaleString()} ${gone === 1 ? "document" : "documents"}`, drop: `Dropped ${w.collection}` }[w.do];
    if (w.do === "drop") for (const t of g.tabs.filter((t): t is DocTab => t.kind === "docs" && t.database === x.database && t.collection === w.collection)) removeTab(t);
    if (w.do === "create") openCollection(g, x.database, w.collection);
    showToast({ key: g.tabs[0] ? keyOf(g.tabs[0]) : "", title, body: "" });
  }
  const at = g.tabs.filter((t): t is DocTab => t.kind === "docs" && t.database === x.database && t.collection === w.collection), ok = !x.bad;
  if (sinceOf(g) === null) return;
  if (w.do === "create" || w.do === "drop" || w.do === "empty") loadCollections(g, x.database);
  for (const t of at) { if (ui.docMade[t.id]) loadMade(g, t, ok && w.do === "rules"); if (w.do === "empty") reloadDocs(g, t); }
}
