// Making groups, moving them, hiding them and deleting them.
import { disconnect, forgetEdits } from "../../sql/store/edits.ts";
import * as Terminals from "../../terminal/terminals.ts";
import { keyOf, noSession } from "../../../shared/util.ts";
import { parentOf, isHidden, isShellGroup, isDatabaseGroup, clash, kidsOf, nearestVisible, place, canNest, without, type Spot } from "../groups.ts";
import { state, ui, plain, ask, groupsHere } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { newTab, selectGroup } from "./tabs.ts";
import { leave, sideItems } from "./split.ts";
import { openSpaces } from "./spaces.ts";
import { connectDatabase, databaseOf, removeDatabase } from "../../database/store/databases.ts";
import { openQuery } from "../../sql/store/queries.ts";
import { endAgent } from "../../database/store/paneagent.ts";
import type { DatabaseForm } from "../../../../../types/ipc.ts";
import type { GroupType } from "../../../../../types/settings.ts";
import type { Group, LocalGroup } from "../../../../../types/state.ts";
import { hostName } from "../../database/databases.ts";

// Main finds a group by its id. This is only so that you can tell them apart:
// what is already called that, or null.
export const nameTaken = (name: string, g: LocalGroup | null = null,
                          parent: LocalGroup | null = parentOf(state.groups, g)): string | null =>
  clash(groupsHere((parent || g)?.space), g, name, parent);
const sayTaken = (name: string) => alert(`There is already a group called "${name}".`);

// Puts a group somewhere else in the list, and in or out of another. `spot` is
// what place() takes. Only this computer's groups: a remote section is a view
// of another machine's, and their order is not ours to keep.
export function landGroup(g: LocalGroup | null, spot: Spot<LocalGroup>): void {
  if (!g || !state.groups.includes(g)) return;
  const parent = spot.parent || null;
  if (parent && g.parent !== parent.id && !canNest(state.groups, g, parent)) return;
  const taken = nameTaken(g.name, g, parent);
  if (taken) return sayTaken(taken);
  const list = place(state.groups, g, spot);
  if (parent) g.parent = parent.id; else delete g.parent;
  state.groups = list;
  persist();
}

export function foldGroup(g: LocalGroup): void {
  if (g.folded) delete g.folded; else g.folded = true;
  persist();
}

// Deleting a group takes its shells with it, so the sessions are closed
// explicitly rather than left running with nothing pointing at them. The tabs
// are already gone by the time each exit event arrives, which the handlers
// cope with because byKey is derived from the tabs.

// Ends what a group's tabs have running. The group itself is going too.
export function endTabs(g: Group): void {
  forgetEdits(g.tabs);
  for (const tab of [...g.tabs]) {
    if (tab.kind === "query" || tab.kind === "docs") endAgent(tab);
    if (noSession(tab)) { /* no session to close */ }
    else if (tab.device !== undefined) window.owl.remote.close(tab.device, tab.sid);
    else window.owl.session.close(tab.sessionId);
    Terminals.dispose(keyOf(tab));
  }
}

export function deleteGroup(g: Group | null): void {
  if (!g || g.device !== undefined) return;   // a remote group is a view of another machine
  endTabs(g);
  removeDatabase(g);
  // What is inside it is not deleted with it. Nothing there is closed.
  const { lifted } = without(groupsHere(g.space), g);
  for (const { g: k, name, hidden } of lifted) {
    delete k.parent;
    k.name = name;
    if (hidden) k.hidden = true;
  }
  state.groups = state.groups.filter(x => x !== g);
  leave([g], firstVisible());
  persist();
}

// ---- hidden groups -------------------------------------------------------
// Never a hidden one: selecting a group opens its tabs, and that is only ever
// asked for by you.
export const firstVisible = (): Group | null =>
  nearestVisible(groupsHere()) || state.groups.find(g => g.device !== undefined) || null;

export const canHide = (g: Group | null | undefined): boolean => !!g && g.device === undefined && !isHidden(state.groups, g) && !!nearestVisible(groupsHere(g.space), g);

// Nothing in it is closed, but for a connection to a database: one that is out of
// sight is easily forgotten. A sub-group is hidden with it. Its tabs stay closed from the next launch on.
export function hideGroup(g: LocalGroup): void {
  if (!canHide(g) || !disconnect([g, ...kidsOf(state.groups, g)], `Hide "${g.name}" and disconnect from its database?`)) return;
  const next = nearestVisible(groupsHere(g.space), g);
  g.hidden = true;
  leave([g, ...kidsOf(state.groups, g)], next);
  persist();
}

export function showGroup(g: LocalGroup): void {
  delete g.hidden;
  persist();
}

// Shown as well, since it can have to ask for the password.
function connectHere(g: LocalGroup): void {
  selectGroup(g);
  connectDatabase(g);
}

// A fresh start in a process of its own. Nothing that is open here goes there.
async function openWindow(g: LocalGroup): Promise<void> {
  const r = await window.owl.openWindow(g.id);
  if (r.error !== undefined && !("locked" in r)) alert(`"${g.name}" could not be opened in a new window.\n\n${r.error}`);
}

export function groupMenu(g: LocalGroup, x: number, y: number): void {
  const parent = parentOf(state.groups, g);
  // Hidden with its parent, it is shown by showing that.
  const shown = g.hidden ? g : parent?.hidden ? parent : null;
  const db = databaseOf(g), on = !!db?.link?.open || !!ui.links[g.id]?.busy;
  ui.menu = { x, y, items: [
    ...sideItems(g),
    { label: "Open in new window", action: () => openWindow(g) },
    { sep: true },
    ...(!isDatabaseGroup(g) ? [] : [on ? { label: "Disconnect", action: () => { disconnect([g], `Disconnect from ${hostName(db)}?`); } }
      : { label: "Connect", disabled: !db, action: () => connectHere(g) }]),
    isDatabaseGroup(g) ? { label: "New query", action: () => openQuery(g) } : { label: "New tab", disabled: !isShellGroup(g), action: () => newTab(g) },
    ...(parent ? [] : [{ label: "New sub-group\u2026", action: () => newGroup(g) }]),
    { label: "Group settings\u2026", action: () => { ui.group = g; } },
    { sep: true },
    ...(parent ? [{ label: "Move to top level", action: () => moveToTop(g) }] : []),
    { label: "Move into\u2026", disabled: !homesFor(g).length, action: () => moveInto(g) },
    ...(state.spaces.length > 1 ? [{ label: "Move to workspace\u2026", action: () => openSpaces(g) }] : []),
    { sep: true },
    shown ? { label: shown === g ? "Show group" : `Show "${shown.name}"`, action: () => showGroup(shown) }
      : { label: "Hide group", disabled: !canHide(g), action: () => hideGroup(g) },
  ] };
}

// ---- groups inside groups ------------------------------------------------
// Starts with its parent's folder and sandbox: one made in a sandboxed project
// must not quietly be outside the sandbox. From then on each has its own.
// A Database group has neither.
export function addGroup(name: string, parent: LocalGroup | null = null, id: string = crypto.randomUUID(),
                         type: GroupType = "shell", cwd = ""): LocalGroup {
  const made: LocalGroup = { id, name, space: parent?.space || state.space || "", tabs: [],
                             ...(type === "shell" ? {} : { type }), ...(cwd ? { cwd } : {}) };
  if (parent) {
    made.parent = parent.id;
    if (parent.cwd && !cwd && isShellGroup(made)) made.cwd = parent.cwd;
    if (parent.sandbox && isShellGroup(made)) made.sandbox = plain(parent.sandbox);
    delete parent.folded;
  }
  state.groups = place([...state.groups, made], made, { parent });
  persist();
  return groupsHere(made.space).find(g => g.id === made.id) || made;   // the reactive proxy
}

const homesFor = (g: LocalGroup) => groupsHere(g.space).filter(p => !p.hidden && canNest(state.groups, g, p));

async function moveInto(g: LocalGroup) {
  const v = await ask(`Move "${g.name}" into`, "", homesFor(g).map(p => p.name));
  if (!v) return;
  const p = homesFor(g).find(x => x.name.toLowerCase() === v.toLowerCase());
  if (!p) return alert(`"${g.name}" cannot be moved into "${v}".`);
  landGroup(g, { parent: p });
}

function moveToTop(g: LocalGroup) {
  const p = parentOf(state.groups, g);
  if (!p) return;
  const { hidden } = p;
  landGroup(g, { by: p, after: true });
  if (hidden && !g.parent) { g.hidden = true; persist(); }   // moving it is not showing it
}

// The dialog that makes one, inside another if it was asked for there.
export function newGroup(parent: LocalGroup | null = null): void { ui.newGroup = { parent }; }

export interface GroupSpec { name: string; parent: LocalGroup | null; type: GroupType; cwd: string; form: DatabaseForm; password: string }

// What is wrong with it, or null once it is there. A connection is saved ahead
// of its group: main is who checks it, and until then there is nothing to undo.
export async function createGroup({ name, parent, type, cwd, form, password }: GroupSpec, done: () => void): Promise<string | null> {
  const wrong = () => {
    if (!name) return "A group needs a name.";
    // It may be one you have hidden, and so not one you can see is there.
    const taken = nameTaken(name, null, parent);
    return taken ? `There is already a group called "${taken}".` : null;
  };
  const why = wrong();
  if (why) return why;
  const id = crypto.randomUUID();
  if (type !== "database") {
    done();
    await newTab(addGroup(name, parent, id, type, cwd));
    return null;
  }
  const r = await window.owl.databases.save(id, plain(form), password);
  if (r.error !== undefined) return r.error;
  // Cancelled, or something else took its name or its parent, while main was busy.
  const late = !ui.newGroup || (parent && !state.groups.includes(parent)) ? "" : wrong();
  if (late !== null) { window.owl.databases.remove(id); return late || null; }
  done();
  selectGroup(addGroup(name, parent, id, type));
  if (!r.kept) sayNotKept();
  return null;
}
export const sayNotKept = () => alert("The password could not be saved. You will be asked for it on each connection.");
