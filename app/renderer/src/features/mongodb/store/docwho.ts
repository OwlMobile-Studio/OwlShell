// The users and roles of a MongoDB database: who there is, what one of them may do, and
// changing it. The counterpart of roles.ts. The commands are always shown first.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { select } from "../../groups/store/tabs.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import type { DocWho, DocWhoList, DocWhoPlan, DocWhoView, DocWhoWish } from "../../../../../types/db.ts";
import type { LocalGroup, RoleTab } from "../../../../../types/state.ts";

export interface DocPeople { since: number; busy: boolean; list: DocWhoList | null; error: string }
export interface DocWhoEdit { roles: Record<string, boolean>; rights: Record<string, { collection: string; action: string; give: boolean }>; from: string | null; password: string; name: string; db: string }
export interface DocWhoShown { since: number; busy: boolean; view: DocWhoView | null; error: { error: string; detail?: string } | null; edit: DocWhoEdit }
export interface DocWhoSaving { group: LocalGroup; database: string; key: string; tab: RoleTab | null; wish: DocWhoWish; plan: DocWhoPlan | null; busy: boolean; over: boolean; bad: { error: string; detail?: string } | null }

const sinceOf = (g: LocalGroup): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };
const keyFor = (g: LocalGroup, database: string): string => `${g.id} ${database}`;
export const peopleOf = (g: LocalGroup, database: string): DocPeople | null => ui.docPeople[keyFor(g, database)] || null;
export async function loadPeople(g: LocalGroup, database: string): Promise<void> {
  const since = sinceOf(g), key = keyFor(g, database);
  if (since === null) return;
  const mine: DocPeople = reactive({ since, busy: true, list: ui.docPeople[key]?.list || null, error: "" });
  ui.docPeople[key] = mine;
  const r = await window.owl.databases.docPeople(g.id, database);
  if (ui.docPeople[key] !== mine) return;
  mine.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) mine.error = r.error; else mine.list = r;
}

let next = 0;
const blank = (who: DocWho): DocWhoEdit => ({ roles: {}, rights: {}, from: null, password: "", name: who.name, db: who.db });
export const docWhoOf = (t: RoleTab): DocWhoShown | null => ui.docWho[t.id] || null;
const sameWho = (a: DocWho | undefined, b: DocWho): boolean => a?.kind === b.kind && a.name === b.name && a.db === b.db;
// Without a name it is a new one, which gets one in its tab.
export function openDocWho(g: LocalGroup, database: string, who: DocWho): void {
  const have = who.name ? g.tabs.find((t): t is RoleTab => t.kind === "role" && t.database === database && sameWho(t.of, who)) : undefined;
  if (have) { select(have); return; }
  g.tabs.push({ id: `U${++next}m`, kind: "role", database, who: { name: who.name }, of: { kind: who.kind, name: who.name, db: who.db }, side: who.name ? "rights" : "settings", find: "", cwd: "", state: "idle", name: who.name || `new ${who.kind}` });
  select(g.tabs[g.tabs.length - 1]);
}
export async function loadDocWho(g: LocalGroup, t: RoleTab): Promise<void> {
  const since = sinceOf(g), was = ui.docWho[t.id], of = t.of;
  if (since === null || !of) return;
  const mine: DocWhoShown = reactive({ since, busy: true, view: was?.view || null, error: null, edit: was?.edit || blank(of) });
  ui.docWho[t.id] = mine;
  const r = await window.owl.databases.docWho(g.id, t.database, plain(of));
  if (ui.docWho[t.id] !== mine) return;
  mine.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { mine.error = r; mine.view = null; return; }
  mine.view = r;
  const e = mine.edit;
  if (!of.name && !e.db) e.db = r.who.db;
  // What is that way by now is no change any more.
  for (const [k, give] of Object.entries(e.roles)) if (!!r.roles.find(x => x.name === k)?.on === give) delete e.roles[k];
  for (const [k, c] of Object.entries(e.rights)) if (!!r.rows.find(x => x.collection === c.collection)?.own.includes(c.action) === c.give) delete e.rights[k];
  if (e.from !== null && (r.from?.no || e.from.trim() === r.from?.text)) e.from = null;
}

// ---- changing it. It waits here until it is saved, and what goes back to how it was is no change.
export const docWhoCount = (id: string): number => { const e = ui.docWho[id]?.edit; return e ? Object.keys(e.roles).length + Object.keys(e.rights).length + (e.from !== null ? 1 : 0) + (e.password ? 1 : 0) + (ui.docWho[id]?.view && !ui.docWho[id].view.who.name && e.name.trim() ? 1 : 0) : 0; };
export function whyNoDocWho(g: LocalGroup, t: RoleTab, what: "roles" | "settings" | "drop"): string {
  const v = docWhoOf(t)?.view;
  return !v ? "" : sinceOf(g) === null ? "Not connected" : databaseOf(g)?.readOnly ? "This group is read-only" : !v.may[what] ? "You may not change this" : "";
}
export function flipDocRole(t: RoleTab, name: string): void {
  const s = docWhoOf(t), was = !!s?.view?.roles.find(r => r.name === name)?.on;
  if (!s) return;
  if ((s.edit.roles[name] ?? was) === was) s.edit.roles[name] = !was; else delete s.edit.roles[name];
}
export const rightKey = (collection: string, action: string): string => `${action} ${collection}`;
export function flipDocRight(t: RoleTab, collection: string, action: string): void {
  const s = docWhoOf(t), k = rightKey(collection, action), was = !!s?.view?.rows.find(r => r.collection === collection)?.own.includes(action);
  if (!s) return;
  if (s.edit.rights[k]) delete s.edit.rights[k]; else s.edit.rights[k] = { collection, action, give: !was };
}
export function setDocFrom(t: RoleTab, text: string): void { const s = docWhoOf(t); if (s) s.edit.from = text.trim() === (s.view?.from?.text || "") ? null : text; }
export function revertDocWho(t: RoleTab): void {
  const s = docWhoOf(t), n = docWhoCount(t.id);
  if (s && (n < 2 || confirm(`Revert ${n} changes?\n\nThey go back to what is on the server.`))) s.edit = { ...blank(t.of!), db: t.of!.name ? t.of!.db : s.view?.who.db || "" };
}

// ---- saving it, or dropping them
async function show(g: LocalGroup, database: string, t: RoleTab | null, wish: DocWhoWish): Promise<void> {
  if (ui.docWhoSaving?.busy || sinceOf(g) === null) return;
  const s = reactive({ group: g, database, key: t?.id || "who", tab: t, wish, plan: null, busy: true, over: false, bad: null } as DocWhoSaving) as DocWhoSaving;
  ui.docWhoSaving = s;
  const r = await window.owl.databases.docWhoPlan(g.id, database, s.key, plain(wish));
  s.busy = false;
  if (ui.docWhoSaving !== s || "locked" in r) return;
  if (r.error !== undefined) s.bad = r; else s.plan = r;
}
export function reviewDocWho(g: LocalGroup, t: RoleTab): void {
  const s = docWhoOf(t), e = s?.edit, of = t.of;
  if (!s?.view || !e || !of || !docWhoCount(t.id)) return;
  const make = !of.name;
  show(g, t.database, t, { who: make ? { kind: of.kind, name: e.name.trim(), db: e.db } : of, make, roles: Object.entries(e.roles).map(([name, give]) => ({ name, give })), rights: Object.values(e.rights), from: e.from, password: !!e.password });
}
export const dropDocWho = (g: LocalGroup, database: string, who: DocWho): void => { show(g, database, g.tabs.find((t): t is RoleTab => t.kind === "role" && t.database === database && sameWho(t.of, who)) || null, { who: { kind: who.kind, name: who.name, db: who.db }, drop: true }); };
export function closeDocWho(): void {
  const s = ui.docWhoSaving;
  if (!s || (s.busy && s.plan)) return;
  ui.docWhoSaving = null;
  if (sinceOf(s.group) !== null) window.owl.databases.docLeave(s.group.id, s.database, s.key);
}
export async function runDocWho(): Promise<void> {
  const s = ui.docWhoSaving, t = s?.tab || null, e = t && docWhoOf(t)?.edit;
  if (!s?.plan?.commands.length || s.busy || s.over) return;
  Object.assign(s, { busy: true, bad: null });
  const all = s.plan.commands.length, drop = "drop" in s.wish, r = await window.owl.databases.docWhoRun(s.group.id, s.database, s.key, s.plan.id, !drop && "password" in s.wish && s.wish.password ? e?.password || "" : "");
  s.busy = false;
  if ("locked" in r) { s.over = true; s.bad = { error: "OwlShell was locked, so it cannot tell whether this was done. Look before you try again." }; return; }
  const some = (n: number): string => (all > 1 ? ` ${n === 0 ? "None" : n} of the ${all} commands ${n === 1 ? "is" : "are"} done${n ? ", and stay" : ""}${n === 1 ? "s" : ""}.` : "");
  if (r.error !== undefined) { s.over = true; s.bad = r; }
  else if (r.unsure !== undefined) { s.over = true; s.bad = { error: `The connection was cut on the way, so OwlShell cannot tell whether this was done. Look before you try again.${some(r.done)}`, detail: r.unsure }; }
  else if (r.failed) { s.over = true; s.bad = { ...r.failed, error: `${/[.!?]$/.test(r.failed.error) ? r.failed.error : `${r.failed.error}.`}${some(r.done)}` }; }
  else {
    const { who } = s.wish;
    ui.docWhoSaving = null;
    showToast({ key: s.key, title: drop ? `The ${who.kind} is dropped` : "Saved", body: who.name });
    if (t && drop) { delete ui.docWho[t.id]; removeTab(t); }
    else if (t) { t.of = { ...who }; t.who = { name: who.name }; t.name = who.name; const x = docWhoOf(t); if (x) x.edit = blank(who); }
  }
  // Another one can get rights from this one, and so can one that is seen from another database.
  for (const k of Object.keys(ui.docPeople)) if (k.startsWith(`${s.group.id} `)) loadPeople(s.group, k.slice(s.group.id.length + 1));
  for (const x of s.group.tabs) if (x.kind === "role" && x.of && ui.docWho[x.id]) loadDocWho(s.group, x);
}
