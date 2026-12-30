// Groups inside groups, one level deep. The list stays flat, and is the order
// on screen: a sub-group names its parent's id and comes straight after it.
// Nothing here changes what it is given. See docs/workspace.md.

import type { GroupType } from "../../../../types/settings.ts";

// What is needed of a group here. One of the window's is, and a saved one too.
interface Node {
  id?: string;
  name: string;
  device?: string;
  parent?: string;
  folded?: boolean;
  hidden?: boolean;
}
// Only this computer's groups hold others, are in one, or can be moved.
export type Local<G> = Exclude<G, { device: string }>;

// What a group is for. Its tabs are all of that type, so everything that opens
// a tab or moves one asks here first. Another machine's group is its shells.
interface Typed { type?: GroupType; device?: string }
export const typeOf = (g: Typed): GroupType => g.type || "shell";
export const isShellGroup = (g: Typed): boolean => typeOf(g) === "shell";
export const isDatabaseGroup = (g: Typed): boolean => typeOf(g) === "database";
export const sameType = (a: Typed, b: Typed): boolean => typeOf(a) === typeOf(b);

const isLocal = <G extends Node>(g: G): g is Local<G> => !g.device;
const local = <G extends Node>(groups: G[]): Local<G>[] => groups.filter(isLocal);
export const parentOf = <G extends Node>(groups: G[], g: Node | null | undefined): Local<G> | null =>
  (g?.parent && groups.find((p): p is Local<G> => p.id === g.parent)) || null;
export const kidsOf = <G extends Node>(groups: G[], g: Node | null | undefined): Local<G>[] =>
  (g?.id ? groups.filter((k): k is Local<G> => k.parent === g.id) : []);
export const isHidden = (groups: Node[], g: Node): boolean => !!(g.hidden || parentOf(groups, g)?.hidden);

// What a group is called where its parent is not in sight.
const join = (parent: string | null | undefined, name: string) => (parent ? `${parent} / ${name}` : name);
export const pathOf = (groups: Node[], g: Node | null | undefined): string => (g ? join(parentOf(groups, g)?.name, g.name) : "");

// What a new group is called after its folder: the last part of the path.
export const nameFrom = (dir: string): string => dir.split(/[/\\]/).filter(Boolean).pop() || "";

// The list as it should be, from a file anybody may have edited: each group's
// own after it, and a parent that is missing or is itself inside one ignored.
export function arrange<G extends Node>(groups: G[]): G[] {
  const tops = new Set(groups.filter(g => !g.parent).map(g => g.id));
  const fixed = groups.map(g => (g.parent && !tops.has(g.parent) ? { ...g, parent: undefined } : g));
  return fixed.filter(g => !g.parent).flatMap(g => [g, ...kidsOf(fixed, g)]);
}

// The first name that would be taken if this group were called that, in there.
// Its own sub-groups count, being renamed with it. `g` is null for a new one.
export function clash(groups: Node[], g: Node | null, name: string, parent: { name: string } | null = null): string | null {
  const kids = g ? kidsOf(groups, g) : [];
  const full = join(parent?.name, name);
  const others = new Set(local(groups).filter(x => x !== g && !kids.includes(x))
    .map(x => pathOf(groups, x).toLowerCase()));
  return [full, ...kids.map(k => join(full, k.name))].find(n => others.has(n.toLowerCase())) || null;
}

// The visible group nearest to this one, the one below first. Null when there
// is no other, which is also what says that this one cannot be hidden: its
// sub-groups go with it, and another machine's group leaves when that does.
export function nearestVisible<G extends Node>(groups: G[], g?: G | null): Local<G> | null {
  if (!g) return groups.find((x): x is Local<G> => !x.device && !isHidden(groups, x)) || null;
  const at = groups.indexOf(g);
  const ok = (x: G | undefined): x is Local<G> => !!x && x !== g && !x.device && !(g.id && x.parent === g.id) && !isHidden(groups, x);
  for (let d = 1; d < groups.length; d++) {
    const below = groups[at + d], above = groups[at - d];
    if (ok(below)) return below;
    if (ok(above)) return above;
  }
  return null;
}

export interface Row<G> { g: G; deep: boolean; label: string; kids: G[] }

// The rows of the sidebar for this computer. Visible ones first; the hidden
// ones apart, all of them when unfolded and otherwise only the one on screen.
// A folded group's own are left out, again but for the one on screen. `deep`
// is a row under its parent's; one that is not says the parent's name instead.
export function sidebarRows<G extends Node>(groups: G[], current: Node | null | (Node | null | undefined)[], unfolded: boolean) {
  const shown = [current].flat();
  const mine: G[] = local(groups);
  const under = (list: G[], g: G) => { const p = parentOf(mine, g); return !!p && list.includes(p); };
  const pick = (list: G[]) => list.filter(g => shown.includes(g) || !parentOf(mine, g)?.folded || !under(list, g));
  const row = (list: G[]) => (g: G): Row<G> => {
    const deep = under(list, g);
    return { g, deep, label: deep ? g.name : pathOf(mine, g),
             kids: g.parent ? [] : list.filter(k => k.parent === g.id) };
  };
  const main = mine.filter(g => !isHidden(mine, g));
  const hidden = mine.filter(g => isHidden(mine, g));
  return { main: pick(main).map(row(main)), all: hidden,
           hidden: unfolded ? pick(hidden).map(row(hidden)) : hidden.filter(g => shown.includes(g)).map(row([])) };
}

export interface Spot<G> { parent?: G | null; by?: G | null; after?: boolean }

// The list with a group, and all it holds, put somewhere else: before or after
// another one, or without `by`, last in its parent. After a top-level group is
// after everything inside it.
export function place<G extends Node>(groups: G[], g: G, { parent = null, by = null, after = false }: Spot<G> = {}): G[] {
  const block: G[] = [g, ...kidsOf(groups, g)];
  const rest = groups.filter(x => !block.includes(x));
  const last = (x: G) => { const k: G[] = kidsOf(rest, x); return rest.indexOf(k[k.length - 1] || x) + 1; };
  let at: number;
  if (by) at = after ? (by.parent ? rest.indexOf(by) + 1 : last(by)) : rest.indexOf(by);
  else at = parent ? last(parent) : local(rest).length;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

// Whether a group may be put in another: one level, so not one that holds any.
export const canNest = (groups: Node[], g: Node, into: Node | null | undefined): boolean => !!into && into !== g && !g.device && !into.device &&
  !into.parent && g.parent !== into.id && !kidsOf(groups, g).length;

export interface Drop<G> extends Spot<G> { row: G; mark: "above" | "below" | "into" }

// Where a group dragged over a row would land, `y` being how far down the row
// the pointer is, from 0 to 1: what place() takes, and the row to mark and how.
// The edges of a row are for the order and its middle is for going inside.
export function dropAt<G extends Node>(groups: G[], g: G | null, t: G | null, y: number): Drop<G> | null {
  if (!g || !t || t === g || t.device || isHidden(groups, t) || (g.id && t.parent === g.id)) return null;
  if (canNest(groups, g, t) && y > 0.3 && y < 0.7) return { parent: t, row: t, mark: "into" };
  const after = y >= 0.5, alone = !kidsOf(groups, g).length;
  if (t.parent && alone) return { parent: parentOf(groups, t), by: t, after, row: t, mark: after ? "below" : "above" };
  const top: G = parentOf(groups, t) || t;
  if (!after && top === t) return { parent: null, by: t, after: false, row: t, mark: "above" };
  // Below a group whose own are on show is above the first of them.
  const kids: G[] = top.folded ? [] : kidsOf(groups, top).filter(k => !k.hidden);
  if (kids.length && alone) return kids[0] === g ? null : { parent: top, by: kids[0], after: false, row: t, mark: "below" };
  return { parent: null, by: top, after: true, row: kids[kids.length - 1] || top, mark: "below" };
}

// What is left when a group goes: its own move to the top level, where it was.
// They stay hidden if it was, and take its name along if theirs is taken.
export function without<G extends Node>(groups: G[], g: G): { groups: G[]; lifted: { g: Local<G>; name: string; hidden: boolean }[] } {
  const kids = kidsOf(groups, g);
  const out = groups.filter(x => x !== g);
  const taken = new Set(local(out).filter(x => !kids.includes(x)).map(x => pathOf(out, x).toLowerCase()));
  const lifted = kids.map(k => {
    const full = join(g.name, k.name);
    let name = taken.has(k.name.toLowerCase()) ? full : k.name;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${full} ${i}`;
    taken.add(name.toLowerCase());
    return { g: k, name, hidden: !!(k.hidden || g.hidden) };
  });
  return { groups: out, lifted };
}
