// Two groups on screen at once. The side with the focus is state.current and
// state.currentGroup, as when there is only one, and everything that acts on
// "the tab on screen" goes by those. state.split is the other side. Which one
// has the focus changes by the two trading places: see enter() in tabs.ts.
import { computed, watch } from "vue";
import { noSession } from "../../../shared/util.ts";
import { isHidden } from "../groups.ts";
import { besideIn, clampShare } from "../spaces.ts";
import * as Terminals from "../../terminal/terminals.ts";
import { state, ui, groupsHere } from "../../../shared/store/state.ts";
import { seen } from "../../terminal/store/session.ts";
import type { Group, Space, Tab } from "../../../../../types/state.ts";

export interface Side {
  slot: 0 | 1;                      // which of the two places in the page it has
  group: Group | null;
  tab: Tab | null;
  on: boolean;                      // it has the focus
}

// The tab a group shows, on screen or once it is.
export const tabOn = (g: Group | null): Tab | null =>
  (g === state.currentGroup ? state.current : g?.tabs.find(t => t.id === g.active) || g?.tabs[0] || null);

const other = (slot: 0 | 1): 0 | 1 => (slot ? 0 : 1);

// What is on screen, from left to right. Without the room for two it is the
// one with the focus.
export const sides = computed((): Side[] => {
  const here: Side = { slot: state.slot, group: state.currentGroup, tab: state.current, on: true };
  const sp = state.split;
  if (!sp || !ui.roomForTwo) return [here];
  const there: Side = { slot: other(state.slot), group: sp.group, tab: tabOn(sp.group), on: false };
  return sp.left ? [there, here] : [here, there];
});
export const onScreen = (t: Tab | null | undefined): boolean => !!t && sides.value.some(s => s.tab === t);
// Whether a group has a side, also while there is no room to show it.
export const sideOf = (g: Group): "left" | "right" | null => {
  const sp = state.split;
  if (!sp || (g !== sp.group && g !== state.currentGroup)) return null;
  return (g === sp.group) === sp.left ? "left" : "right";
};

// The focus goes to the other side. The bar that searches a tab stays behind.
export function trade(): void {
  const sp = state.split, was = state.currentGroup;
  if (!sp || !was) return;
  if (ui.find) { Terminals.findClear(); ui.find = null; ui.found = null; }
  state.currentGroup = sp.group;
  state.split = { group: was, left: !sp.left, at: sp.at };
  state.slot = other(state.slot);
}

// Writes down what is beside what, for coming back to this workspace. Another
// machine's group is not ours to keep.
export function noteSplit(): void {
  const s = state.spaces.find(x => x.id === state.space), sp = state.split, g = state.currentGroup;
  if (!s) return;
  if (sp && g && sp.group.device === undefined && g.device === undefined) s.beside = { group: sp.group.id, left: sp.left, at: sp.at };
  else delete s.beside;
}
// The other way round: what was beside, with this one of its groups in focus.
export function bringSplit(s: Space, g: Group): void {
  const mine = groupsHere(s.id), was = g.device === undefined ? besideIn(s, g.id) : null;
  const it = was && mine.find(x => x.id === was.group && !isHidden(mine, x));
  state.split = it ? { group: it, left: was.left, at: was.at } : null;
}

export function setShare(at: number, width: number, save = false): void {
  if (!state.split) return;
  state.split.at = clampShare(at, width);
  if (save) noteSplit();
}

// Main counts a tab on screen as looked at, and so does what it says of itself.
// Said again after the lock, which refuses it in the meantime.
export function tellShown(): void {
  const tabs = sides.value.map(s => s.tab).filter(t => t !== null);
  for (const t of tabs) if (seen(t, t.state)) t.state = "idle";
  window.owl.session.setActive(tabs.flatMap(t => (noSession(t) || t.device !== undefined ? [] : [t.sessionId])));
}
export const watchSides = (): void => { watch(() => sides.value.map(s => s.tab?.id).join("\n"), tellShown); };
