// Who there is on the server of a group, and what one of them may do.
import { reactive } from "vue";
import { plain, ui, type Granting, type RoleEdits, type RolesView, type RoleTabView } from "../../../shared/store/state.ts";
import { rightsIn } from "./edits.ts";
import { showToast } from "../../../shared/store/toasts.ts";
import { keyOf, presetOf, type Preset } from "../dbroles.ts";
import { databaseOf, firstOf, isShown } from "../../database/store/databases.ts";
import { select } from "../../groups/store/tabs.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { tabOn } from "../../groups/store/sides.ts";
import { isDirect, whoName } from "../../../../../db/rules.ts";
import type { DbWho, RightsOn } from "../../../../../types/db.ts";
import type { LocalGroup, RoleTab } from "../../../../../types/state.ts";

const sinceOf = (g: LocalGroup): number | null => { const l = databaseOf(g)?.link; return l?.open ? l.since : null; };
let next = 0;

export const rolesOf = (g: LocalGroup): RolesView | null => ui.roles[g.id] || null;
export function toggleRoles(g: LocalGroup): void {
  const r = ui.roles[g.id];
  if (r) r.open = !r.open;
  if (!r || (r.open && !r.list)) readRoles(g);
}
export async function readRoles(g: LocalGroup, open = true): Promise<void> {
  const since = sinceOf(g), was = ui.roles[g.id];
  if (since === null) return;
  const mine: RolesView = reactive({ since, open: open || !!was?.open, list: was?.list || null, error: "" });
  ui.roles[g.id] = mine;
  const r = await window.owl.databases.roles(g.id);
  if (ui.roles[g.id] !== mine || "locked" in r) return;
  if (r.error !== undefined) mine.error = r.error; else mine.list = r;
}

export const roleView = (t: RoleTab): RoleTabView | null => ui.roleViews[t.id] || null;
// In the database that was looked at last, if that is one of those that are shown.
export function openRole(g: LocalGroup, who: DbWho): void {
  const name = whoName(who), have = g.tabs.find((t): t is RoleTab => t.kind === "role" && whoName(t.who) === name);
  if (have) { select(have); return; }
  const on = tabOn(g), at = on && "database" in on && on.database ? on.database : firstOf(g), database = isShown(g, at) ? at : databaseOf(g)?.databases[0] || "";
  g.tabs.push({ id: `U${++next}`, kind: "role", database, who: { name: who.name, ...(who.host ? { host: who.host } : {}) }, side: "rights", find: "", cwd: "", state: "idle", name });
  select(g.tabs[g.tabs.length - 1]);
}
export async function readRole(g: LocalGroup, t: RoleTab): Promise<void> {
  const since = sinceOf(g), was = ui.roleViews[t.id];
  if (since === null) return;
  // What is on screen stays until the answer, but not under another database's name.
  const mine: RoleTabView = reactive({ since, database: t.database, busy: true, view: was?.database === t.database ? was.view : null, error: null });
  ui.roleViews[t.id] = mine;
  const r = await window.owl.databases.role(g.id, t.database, { ...t.who });
  if (ui.roleViews[t.id] !== mine) return;
  mine.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { mine.error = r; mine.view = null; return; }
  mine.view = r;
  // What is that way by now, by this or by somebody else, is no change any more. Nor is what is gone.
  const e = ui.roleEdits[t.id];
  if (!e) return;
  for (const [k, c] of Object.entries(e.rights)) { const o = r.on.find(x => x.kind === c.kind && x.schema === c.schema && x.name === c.name); if (!o || isDirect(o, c.right) === c.give) delete e.rights[k]; }
  for (const [k, c] of Object.entries(e.groups)) if (r.groups.some(x => whoName(x) === k) === c.give) delete e.groups[k];
  settle(t);
}

// ---- changing it. It waits here until it is saved, and what goes back to how it was is no change.
export function whyNoRights(g: LocalGroup, t: RoleTab): string {
  const v = roleView(t)?.view;
  return !v ? "" : sinceOf(g) === null ? "Not connected" : databaseOf(g)?.readOnly ? "This group is read-only" : v.role.super ? "A superuser can do everything" : "";
}
const editsOf = (t: RoleTab): RoleEdits => ui.roleEdits[t.id] ||= { rights: {}, groups: {} };
const settle = (t: RoleTab): void => { const e = ui.roleEdits[t.id]; if (e && !Object.keys(e.rights).length && !Object.keys(e.groups).length) delete ui.roleEdits[t.id]; };
const isMine = (o: RightsOn, right: string) => !!o.from[right]?.some(f => f.by === "owner");
function set(t: RoleTab, o: RightsOn, right: string, give: boolean): void {
  if (isMine(o, right)) return;
  if (isDirect(o, right) === give) delete editsOf(t).rights[keyOf(o, right)];
  else editsOf(t).rights[keyOf(o, right)] = { kind: o.kind, schema: o.schema, name: o.name, right, give };
}
export function changeRight(t: RoleTab, o: RightsOn, right: string): void {
  set(t, o, right, !(ui.roleEdits[t.id]?.rights[keyOf(o, right)]?.give ?? isDirect(o, right)));
  settle(t);
}
export function presetRights(t: RoleTab, on: RightsOn[], all: string[], p: Preset): void {
  const want = presetOf(p, all);
  for (const o of on) for (const r of all) set(t, o, r, want.includes(r));
  settle(t);
}
export function changeGroup(t: RoleTab, who: DbWho, give: boolean): void {
  const name = whoName(who), has = !!roleView(t)?.view?.groups.some(g => whoName(g) === name);
  if (has === give) delete editsOf(t).groups[name];
  else editsOf(t).groups[name] = { name: who.name, ...(who.host ? { host: who.host } : {}), give };
  settle(t);
}
export function revertRights(t: RoleTab): void {
  const n = rightsIn([t]);
  if (n < 2 || confirm(`Revert ${n} changes?\n\nThey go back to what is on the server.`)) delete ui.roleEdits[t.id];
}
export async function reviewRights(g: LocalGroup, t: RoleTab): Promise<void> {
  const e = ui.roleEdits[t.id];
  if (!e || ui.granting?.busy || sinceOf(g) === null) return;
  const s: Granting = reactive({ group: g, tab: t, plan: null, busy: true, over: false, bad: null });
  ui.granting = s;
  const r = await window.owl.databases.grants(g.id, t.database, t.id, plain({ who: t.who, rights: Object.values(e.rights), groups: Object.values(e.groups) }));
  s.busy = false;
  if ("locked" in r) return;
  if (r.error !== undefined) s.bad = r; else s.plan = r;
}
export async function saveRights(): Promise<void> {
  const s = ui.granting;
  if (!s?.plan?.sql.length || s.plan.no || s.busy || s.over) return;
  Object.assign(s, { busy: true, bad: null });
  const n = rightsIn([s.tab]), r = await window.owl.databases.grant(s.group.id, s.tab.database, s.tab.id, s.plan.id);
  s.busy = false;
  if ("locked" in r) { s.over = true; s.bad = { error: "OwlShell was locked, so it cannot tell whether this was saved. Look before you try again." }; return; }
  if (r.error !== undefined) { s.bad = r; return; }
  if ("done" in r) {
    delete ui.roleEdits[s.tab.id];
    if (ui.granting === s) ui.granting = null;
    showToast({ key: s.tab.id, title: `${n === 1 ? "1 change" : `${n} changes`} saved`, body: s.tab.name });
  } else if ("failed" in r) {
    s.bad = r.failed;
    if (!r.failed.partly) return;
    s.over = true;
  } else { s.over = true; s.bad = { error: "The connection was cut on the way, so OwlShell cannot tell whether this was saved. Your changes are still here. Look before you save them once more.", detail: r.unsure }; }
  // Another one can get rights from this one.
  for (const t of s.group.tabs) if (t.kind === "role" && ui.roleViews[t.id]) readRole(s.group, t);
}

// ---- themselves: a new one, how they sign in, and dropping them. The dialog does the rest.
const placeOf = (g: LocalGroup): string => { const t = tabOn(g), at = t && "database" in t && t.database ? t.database : firstOf(g); return isShown(g, at) ? at : databaseOf(g)?.databases[0] || ""; };
export function newWho(g: LocalGroup): void {
  ui.accounting = { group: g, database: placeOf(g), was: null, me: false, form: { name: "", host: "%", login: true, limit: "", super: false, createdb: false, createrole: false, until: "", lock: false, tls: false } };
  if (!ui.roles[g.id]?.list) readRoles(g, false);
}
export function editWho(g: LocalGroup, t: RoleTab): void {
  const v = roleView(t)?.view;
  if (v?.account) ui.accounting = { group: g, database: t.database, was: { ...t.who }, me: v.role.me, form: { until: "", ...v.account, name: t.who.name, host: t.who.host || "" } };
}
export function dropWho(g: LocalGroup, who: DbWho): void {
  ui.accounting = { group: g, database: placeOf(g), was: { name: who.name, ...(who.host ? { host: who.host } : {}) }, me: false, form: null };
  if (!ui.roles[g.id]?.list) readRoles(g, false);
}
// `now` is who they are after it, or null when they are gone.
export function accountDone(g: LocalGroup, was: DbWho | null, now: DbWho | null): void {
  const t = was && g.tabs.find((x): x is RoleTab => x.kind === "role" && whoName(x.who) === whoName(was));
  if (t && now) { t.who = now; t.name = whoName(now); } else if (t) removeTab(t);
  readRoles(g, true);
  for (const x of g.tabs) if (x.kind === "role" && ui.roleViews[x.id]) readRole(g, x);
  if (!was && now) openRole(g, now);
}
