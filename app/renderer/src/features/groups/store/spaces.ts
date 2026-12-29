// ---- workspaces ----------------------------------------------------------
import { losing } from "../../sql/store/edits.ts";
import { computed } from "vue";
import { noSession, busiest } from "../../../shared/util.ts";
import { tabCount } from "../workspace.ts";
import { parentOf, kidsOf, isHidden, nearestVisible, place } from "../groups.ts";
import { spaceTaken, clashIn, recentOf, inTheWay } from "../spaces.ts";
import { reorder } from "../../files/filetabs.ts";
import { state, ui, ask, fullName, groupsHere } from "../../../shared/store/state.ts";
import { persist, persistSoon } from "../../../shared/store/saving.ts";
import { seen } from "../../terminal/store/session.ts";
import { leave } from "./split.ts";
import { newTab, selectGroup } from "./tabs.ts";
import { MAX_NAMED } from "./closing.ts";
import { addGroup, endTabs } from "./groups.ts";
import { removeDatabase } from "../../database/store/databases.ts";
import type { LocalGroup, Space } from "../../../../../types/state.ts";

// Going to another one closes nothing and starts nothing but the tabs of the
// group you land on, if they were not open yet.
export function switchSpace(s: Space | null | undefined): void {
  if (!s || (s.id === state.space && state.currentGroup && state.currentGroup.device === undefined)) return;
  const mine = groupsHere(s.id);
  const last = mine.find(g => g.id === s.group);
  // One hidden since is not opened by coming back here.
  const to = last && !(last.waiting && isHidden(mine, last)) ? last : nearestVisible(mine, last);
  // What was beside it comes with it, see enter(). An empty one has nothing.
  if (!to) { state.space = s.id; state.split = null; s.used = Date.now(); }
  selectGroup(to);
  persistSoon();
}

// What a workspace has to show for itself while you are in another.
export const stateIn = (s: Space) => busiest({ tabs: groupsHere(s.id).flatMap(g => g.tabs) });
// Something there is waiting to be seen: a tab that finished or failed, or an
// agent that is asking. Cleared by looking at the tab.
export const elsewhere = computed(() => state.spaces.filter(s => s.id !== state.space &&
  groupsHere(s.id).some(g => g.tabs.some(t => seen(t, t.state) || (!noSession(t) && t.status?.state === "blocked")))));

const sayTakenSpace = (name: string) => alert(`There is already a workspace called "${name}".`);

// True once there is one: the list closes for it, and not for a change of mind.
export async function newSpace(name = ""): Promise<boolean> {
  const v = await ask("New workspace", name);
  if (!v) return false;
  const taken = spaceTaken(state.spaces, v);
  if (taken) { sayTakenSpace(taken); return false; }
  const s: Space = { id: crypto.randomUUID(), name: v, group: null };
  state.spaces.push(s);
  state.space = s.id;
  state.split = null;
  const g = addGroup("General");
  selectGroup(g);
  newTab(g);
  return true;
}

export async function renameSpace(s: Space): Promise<void> {
  const v = await ask("Rename workspace", s.name);
  if (!v || !state.spaces.includes(s)) return;
  const taken = spaceTaken(state.spaces, v, s);
  if (taken) return sayTakenSpace(taken);
  s.name = v;
  persist();
}

// The order of the list is what Ctrl+Shift+1 to 9 go by. `to` is the gap it lands in.
export function landSpace(from: number, to: number): void {
  state.spaces = reorder(state.spaces, from, to);
  persist();
}

// The menu is for the few you go between; the dialog has all of them.
const MAX_SPACES = 9;
export const openSpaces = (move: LocalGroup | null = null) => { ui.spaces = { move }; };
export function spaceMenu(x: number, y: number): void {
  const s = state.spaces.find(q => q.id === state.space);
  if (!s) return;
  ui.menu = { x, y, items: [
    ...recentOf(state.spaces, s.id, MAX_SPACES).map(q => {
      const at = state.spaces.indexOf(q);
      return { label: q.name, checked: q === s, state: q === s ? null : stateIn(q),
               key: at < 9 ? `Ctrl Shift ${at + 1}` : null, action: () => switchSpace(q) };
    }),
    { sep: true },
    { label: `All workspaces (${state.spaces.length})\u2026`, key: "Ctrl Shift A", action: () => openSpaces() },
    { label: "New workspace\u2026", action: () => newSpace() },
    { label: `Rename "${s.name}"\u2026`, action: () => renameSpace(s) },
    { label: `Delete "${s.name}"\u2026`, disabled: state.spaces.length < 2, action: () => deleteSpace(s) },
  ] };
}

// With all it holds, and nothing closed. You stay in the workspace you are in,
// unlike with a tab: a group is moved to have it out of the way.
export function moveToSpace(g: LocalGroup, s: Space): void {
  if (!state.groups.includes(g) || !state.spaces.includes(s) || g.space === s.id) return;
  const taken = clashIn(state.groups, g, s.id);
  if (taken) return alert(`There is already a group called "${taken}" in "${s.name}".`);
  const block = [g, ...kidsOf(state.groups, g)];
  const next = nearestVisible(groupsHere(), g);
  if (parentOf(state.groups, g)?.hidden) g.hidden = true;   // moving it is not showing it
  const list = place(state.groups, g);
  delete g.parent;
  for (const x of block) x.space = s.id;
  state.groups = list;
  leave(block, next);
  persist();
}

// Its groups go with it, so not while anything runs in them. Main is asked, and
// asked again after the question: a tab's state is a moment behind, and stands
// still while the question is up. False when it may not be, having said why.
async function mayDelete(s: Space): Promise<boolean> {
  const ids = groupsHere(s.id).flatMap(g => g.tabs).map(t => (noSession(t) || t.device !== undefined ? "" : t.sessionId)).filter(Boolean);
  let busy: Awaited<ReturnType<typeof window.owl.session.busy>>;
  try { busy = await window.owl.session.busy(ids); }
  catch { return false; }
  if (!Array.isArray(busy)) return false;   // locked in the meantime
  const lines = inTheWay(groupsHere(s.id), busy, fullName);
  if (!lines.length) return true;
  const more = lines.length - MAX_NAMED;
  alert(`"${s.name}" cannot be deleted yet. Still running:\n\n` +
    lines.slice(0, MAX_NAMED).map(l => `\u2022  ${l}`).join("\n") + (more > 0 ? `\nand ${more} more` : "") +
    "\n\nStop or close these first.");
  return false;
}

export async function deleteSpace(s: Space): Promise<void> {
  if (state.spaces.length < 2 || !await mayDelete(s)) return;
  const mine = groupsHere(s.id);
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
  const tabs = mine.reduce((k, g) => k + tabCount(g), 0);
  const shells = mine.flatMap(g => g.tabs).filter(t => !noSession(t)).length;
  if (!confirm(`Delete "${s.name}"?\n\n${n(mine.length, "group")} and ${n(tabs, "tab")} will be removed.` +
    `${shells ? ` ${n(shells, "idle shell")} will be closed.` : ""}\nYour files are not touched.${losing(mine.flatMap(g => g.tabs)) ? `\n\n${losing(mine.flatMap(g => g.tabs))}` : ""}`)) return;
  if (!await mayDelete(s) || state.spaces.length < 2 || !state.spaces.includes(s)) return;
  const at = state.spaces.indexOf(s);
  const gone = groupsHere(s.id);
  for (const g of gone) { endTabs(g); removeDatabase(g); }
  state.groups = state.groups.filter(g => !gone.some(x => x === g));
  state.spaces = state.spaces.filter(x => x !== s);
  leave(gone, null);
  if (state.space === s.id) switchSpace(state.spaces[Math.min(at, state.spaces.length - 1)]);
  persist();
}
