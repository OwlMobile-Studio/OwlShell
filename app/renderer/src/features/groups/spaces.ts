// Workspaces: which groups are shown together. Called spaces in the code, since
// workspace.ts is about reopening tabs. The list of groups stays one flat list
// and each names its space's id, a sub-group always its parent's. Another
// machine's group is in none, and is shown in all of them.
// Nothing here changes what it is given. See docs/workspace.md.
import { arrange, kidsOf, clash, type Local } from "./groups.ts";
import { isSavedTab } from "./workspace.ts";
import { isUnsure } from "../../shared/util.ts";
import type { Beside, ClosedTab, GroupType, SavedGroup, Sandbox, SettingsRead } from "../../../../types/settings.ts";
import type { Group, LocalGroup, Space } from "../../../../types/state.ts";

export const inSpace = <G extends { device?: string; space?: string }>(groups: G[], id: string | null): Local<G>[] =>
  groups.filter((g): g is Local<G> => !g.device && g.space === id);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim();

// ---- two groups at once ----------------------------------------------------
// The least a side is wide, and the line between them. In groups-tabs.css as well.
const LEAST = 320, LINE = 7;
export const fitsTwo = (width: number): boolean => width >= 2 * LEAST + LINE;
// How much of the width the left side has, with room left for each. Without a
// width that can be told, as from a file, only what makes no sense is refused.
export function clampShare(at: unknown, width = Infinity): number {
  if (typeof at !== "number" || !Number.isFinite(at)) return 0.5;
  const least = fitsTwo(width) ? LEAST / (width - LINE) : 0;
  return Math.max(least, Math.min(1 - least, at));
}
// What goes beside this group of the space: what was, or if this is the one
// that was beside it, the one that had the focus. The other is on the other side.
export function besideIn(s: Space, id: string): Beside | null {
  const b = s.beside;
  if (!b) return null;
  if (id !== b.group) return b;
  return s.group && s.group !== id ? { group: s.group, left: !b.left, at: b.at } : null;
}

function readSpace(s: unknown): Space | null {
  if (!isObject(s) || !text(s.id) || !text(s.name)) return null;
  const b = s.beside;
  return { id: s.id, name: s.name, group: text(s.group) ? s.group : null,
           ...(typeof s.used === "number" && Number.isFinite(s.used) ? { used: s.used } : {}),
           ...(isObject(b) && text(b.group) ? { beside: { group: b.group, left: b.left === true, at: clampShare(b.at) } } : {}) };
}

function readGroup(g: unknown): SavedGroup | null {
  if (!isObject(g) || !text(g.id)) return null;
  return {
    id: g.id,
    name: typeof g.name === "string" ? g.name : "",
    ...(text(g.workspace) ? { workspace: g.workspace } : {}),
    // One this version does not know is kept: it is not a shell group, so nothing
    // is opened in it.
    ...(text(g.type) && g.type !== "shell" ? { type: g.type as GroupType } : {}),
    ...(text(g.cwd) ? { cwd: g.cwd } : {}),
    ...(text(g.color) ? { color: g.color } : {}),
    // Whatever it is. A broken one must not become none, and main looks at it
    // before it opens a shell.
    ...(g.sandbox ? { sandbox: g.sandbox as Sandbox } : {}),
    ...(text(g.parent) ? { parent: g.parent } : {}),
    ...(g.folded ? { folded: true } : {}),
    ...(g.hidden ? { hidden: true } : {}),
    ...(g.noList ? { noList: true } : {}),
    ...(g.agentTabs === true ? { agentTabs: true } : {}),
    ...(Array.isArray(g.tabs) ? { tabs: g.tabs } : {}),
    ...(typeof g.active === "number" ? { active: g.active } : {}),
    recent: Array.isArray(g.recent) ? g.recent.filter(isCard) : [],
  };
}
const isCard = (s: unknown): s is ClosedTab => isSavedTab(s) && "closed" in s && typeof s.closed === "number";

// The spaces and their groups, from a file anybody may have edited or that is
// from before there were any: then all groups are in one, called Main. A group
// that names no space, or one that is gone, goes in the first.
export function readSpaces(settings: Pick<SettingsRead, "workspaces" | "groups" | "activeWorkspace" | "activeGroup">, newId: () => string):
    { spaces: Space[]; groups: (SavedGroup & { space: string })[]; current: string } {
  const seen = new Set<string | null | undefined>();
  const spaces: Space[] = [];
  for (const v of Array.isArray(settings.workspaces) ? settings.workspaces : []) {
    const s = readSpace(v);
    if (s && !seen.has(s.id)) { seen.add(s.id); spaces.push(s); }
  }
  const saved = (Array.isArray(settings.groups) ? settings.groups : []).map(readGroup).filter(g => g !== null);
  const raw = saved.length ? saved : [{ id: newId(), name: "General" }];
  if (!spaces.length) {
    spaces.push({ id: newId(), name: "Main", group: raw[settings.activeGroup || 0]?.id || null });
    seen.add(spaces[0].id);
  }
  const groups: (SavedGroup & { space: string })[] = [];
  for (const g of arrange(raw)) {
    const home = g.parent ? groups.find(p => p.id === g.parent)?.space : g.workspace;
    groups.push({ ...g, space: home && seen.has(home) ? home : spaces[0].id });
  }
  return { spaces, groups, current: (seen.has(settings.activeWorkspace) && settings.activeWorkspace) || spaces[0].id };
}

// For a window with one group only: that one, with nothing open, at the top level
// and never hidden.
type Read = ReturnType<typeof readSpaces>;
export function onlyGroup({ spaces, groups, current }: Read, id: string): Read {
  const g = groups.find(x => x.id === id);
  if (!g) return { spaces, groups, current };
  const { parent: _p, hidden: _h, folded: _f, tabs: _t, active: _a, ...rest } = g;
  return { spaces: spaces.filter(s => s.id === g.space).map(s => ({ id: s.id, name: s.name, group: g.id })),
           groups: [{ ...rest, recent: [] }], current: g.space };
}

export const spaceTaken = (spaces: Space[], name: string, but: Space | null = null): string | null =>
  spaces.find(s => s !== but && s.name.toLowerCase() === name.toLowerCase())?.name || null;

// What would be called the same if this group, and all it holds, were at the
// top level of that space. Null when nothing would.
export const clashIn = (groups: Group[], g: LocalGroup, id: string): string | null =>
  clash([...inSpace(groups, id).filter(x => x !== g), g, ...kidsOf(groups, g)], g, g.name);

// The few the menu offers when there are many: the last used, the one on screen
// always among them. In the order of the list, so a row stays where it was.
export function recentOf(spaces: Space[], current: string | null, max: number): Space[] {
  if (spaces.length <= max) return spaces;
  const when = (s: Space) => (s.id === current ? Infinity : s.used || 0);
  const top = new Set([...spaces].sort((a, b) => when(b) - when(a)).slice(0, max));
  return spaces.filter(s => top.has(s));
}

export function findSpaces(spaces: Space[], q: string): Space[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return spaces.filter(s => words.every(w => s.name.toLowerCase().includes(w)));
}

// What stops a space from being deleted, as lines to show; empty when nothing
// does. `busy` holds the ids of the shells main found something running in.
export function inTheWay(groups: LocalGroup[], busy: string[], nameOf: (g: LocalGroup) => string): string[] {
  const lines: string[] = [];
  let boxes = 0;
  for (const g of groups) for (const t of g.tabs) {
    if (t.kind === "asleep" || t.kind === "table" || t.kind === "query" || t.kind === "compare" || t.kind === "role" || t.kind === "docs") continue;
    if (isUnsure(t)) { boxes++; continue; }
    const runs = t.kind === "files" ? !!t.server
      : t.server ? !t.lost
      : t.state === "running" || (t.device === undefined && busy.includes(t.sessionId));
    if (runs) lines.push(`${t.name}  (${nameOf(g)})`);
  }
  if (boxes) lines.push(`${boxes === 1 ? "1 sandboxed tab" : `${boxes} sandboxed tabs`}, which OwlShell cannot check`);
  return lines;
}
