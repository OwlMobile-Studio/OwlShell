// Opening a group on the side, going from one side to the other, and closing one.
import { isHidden } from "../groups.ts";
import { state, ui, fullName, groupsHere, type MenuItem } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { noteSplit, sideOf } from "./sides.ts";
import { selectGroup } from "./tabs.ts";
import type { Group } from "../../../../../types/state.ts";

// On the right, or where the side without the focus is. The one you were in stays.
export function openBeside(g: Group): void {
  const now = state.currentGroup, sp = state.split;
  if (now && g !== now && g !== sp?.group) state.split = { group: g, left: sp?.left ?? false, at: sp?.at ?? 0.5 };
  selectGroup(g);                   // which is there now, so it takes the focus
  persist();
}

// `keys` is false when something in there has the keyboard already.
export function goToSide(keys = true): void {
  if (state.split) selectGroup(state.split.group, keys);
}

// Nothing in it is closed.
export function closeSide(g: Group): void {
  if (!state.split) return;
  if (g === state.currentGroup) goToSide();
  state.split = null;
  noteSplit();
  persist();
}

export function swapSides(): void {
  if (!state.split) return;
  state.split.left = !state.split.left;
  state.split.at = 1 - state.split.at;
  noteSplit();
  persist();
}

// For groups that are going: a side that showed one goes with it, and only
// with none left is `next` opened.
export function leave(gone: Group[], next: Group | null): void {
  const going = (g: Group | null | undefined) => gone.some(x => x === g);
  if (going(state.split?.group)) state.split = null;
  if (going(state.currentGroup)) {
    selectGroup(state.split?.group ?? next);
    state.split = null;
  }
  noteSplit();
}

// What a group's menu has about this.
export const sideItems = (g: Group): MenuItem[] => {
  const on = sideOf(g);
  return on ? [{ label: "Swap left and right", action: swapSides }, { label: "Close this side", action: () => closeSide(g) }]
    : [{ label: "Open on the side", disabled: !state.currentGroup || g === state.currentGroup, action: () => openBeside(g) }];
};

const others = (): Group[] => { const mine = groupsHere(); return [...mine.filter(g => !isHidden(mine, g)), ...state.groups.filter(g => g.device !== undefined)].filter(g => g !== state.currentGroup); };
export const canSplit = (): boolean => !!state.currentGroup && others().length > 0;
export function splitMenu(x: number, y: number): void {
  if (canSplit()) ui.menu = { x, y, items: others().map(g => ({ label: fullName(g), action: () => openBeside(g) })) };
}
// The shortcut: two sides become the one with the focus, and one asks which to add.
export function toggleSplit(): void {
  if (state.split) return closeSide(state.split.group);
  const r = document.querySelector(".splitbtn")?.getBoundingClientRect();
  if (r) splitMenu(r.left, r.bottom + 4);
}
