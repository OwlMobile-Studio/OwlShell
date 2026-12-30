// What a group keeps of its tabs between runs, and what that is worth when it
// is read back. See docs/workspace.md.
//
// The rule: enough of a tab to arrange it again, and never what it printed.
// Terminal output holds secrets and is not written to disk, here or anywhere.
//
// A shell and an explorer come back by themselves, since opening one runs
// nothing of yours. An agent, a project command and a server each have to be
// *started*, and starting one on launch is not a terminal's decision: those
// come back asleep, and wait for a click.
//
// `plain` strips the reactivity off a value the store owns. Tests pass plain
// objects and need none.

import type { ClosedTab, LastCommand, SavedGroup, SavedTab, Startable, TabSandbox } from "../../../../types/settings.ts";
import { isDatabaseGroup, isShellGroup } from "./groups.ts";
import type { Group, LocalGroup, Tab } from "../../../../types/state.ts";

type Plain = <T>(v: T) => T;

export function saveTab(t: Tab | null | undefined, plain: Plain = x => x): SavedTab | null {
  if (!t) return null;
  // Already asleep from a previous run and never started: keep it as it was,
  // rather than describing the sleeping tab itself.
  if (t.kind === "asleep") return t.sleep ? plain(t.sleep) : null;
  // An explorer of a server's files would have to connect to show anything.
  if (t.kind === "files") return t.server ? null : { kind: "files", name: t.name, rel: t.rel || "" };
  if (t.kind === "compare") return null;             // it would need both of its connections
  if (t.kind === "role") return null;
  if (t.kind === "query") return { kind: "query", name: t.name, database: t.database, key: t.key, ...(t.steps ? { steps: true as const } : {}) };
  if (t.kind === "docs") return { kind: "docs", name: t.name, database: t.database, collection: t.collection };      // not what you asked of it, which can be private
  if (t.kind === "table") return { kind: "table", name: t.name, database: t.database, schema: t.schema, table: t.table };
  if (t.server) return { kind: "server", name: t.name, server: t.server.id };
  // A tab on another machine belongs to that machine's own arrangement.
  if (t.device !== undefined) return null;
  if (t.run) return { kind: t.run.agent ? "agent" : "run", name: t.name, run: plain(t.run) };
  return { kind: "shell", name: t.renamed ? t.name : null,
           cwd: t.cwd || null, sandbox: plain(t.sandbox) || null };
}

// A group, with its tabs and which of them was on screen. The active tab is
// found after the ones that are not worth keeping have gone, so dropping one
// never makes a different tab the one you come back to.
//
// A hidden group's tabs are not opened at launch. Until they are, `waiting` is
// what was saved of them, and it is written back as it was.
export function saveGroup(g: LocalGroup, plain: Plain = x => x): SavedGroup {
  // Its last command is kept with an open tab only, not on a closed one's card.
  const kept: [Tab, SavedTab][] = [];
  for (const t of g.tabs) {
    const s = saveTab(t, plain);
    if (s) kept.push([t, s.kind === "shell" && "last" in t && t.last ? { ...s, last: plain(t.last) } : s]);
  }
  return {
    id: g.id,
    name: g.name,
    ...(g.space ? { workspace: g.space } : {}),
    ...(g.type ? { type: g.type } : {}),
    cwd: g.cwd || null,
    color: g.color || null,
    sandbox: plain(g.sandbox) || null,
    ...(g.parent ? { parent: g.parent } : {}),
    ...(g.folded ? { folded: true } : {}),
    ...(g.hidden ? { hidden: true } : {}),
    ...(g.noList ? { noList: true } : {}),
    ...(g.agentTabs ? { agentTabs: true } : {}),
    tabs: g.waiting ? plain(g.waiting.tabs) : kept.map(([, s]) => s),
    active: g.waiting ? g.waiting.active : kept.findIndex(([t]) => t.id === g.active),
    recent: g.recent ? plain(g.recent) : [],
  };
}

// How many tabs a group has, opened yet or not.
export const tabCount = (g: Group): number =>
  (g.device === undefined && g.waiting ? g.waiting : g).tabs.length;

// ---- a shell's last command ------------------------------------------------
// What is worth offering again, or null. Not one that began with a space, which
// is how you ask a shell not to record it; not one of several lines, which
// cannot be typed back as it was; and not a bare cd, which leads nowhere new.
export function lastOf(command: string | null | undefined, spaced: boolean, dir: string | null | undefined): LastCommand | null {
  if (!command || spaced || !dir?.startsWith("/") || /\p{Cc}/u.test(command + dir)) return null;
  if (/^(cd|pushd|popd)(\s[^;&|]*)?$/.test(command)) return null;
  return { command, dir };
}

// The same, read back from a file that anybody may have edited.
export const readLast = (l: unknown): LastCommand | null =>
  (isObject(l) && typeof l.command === "string" && typeof l.dir === "string" ? lastOf(l.command, false, l.dir) : null);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const maybeText = (v: unknown) => v == null || typeof v === "string";
const maybeBox = (v: unknown) => v == null || (isObject(v) && typeof v.image === "string" && typeof v.folder === "string");

const maybeTree = (v: unknown) => v === undefined || (isObject(v) && [v.dir, v.repo, v.branch, v.base].every(x => typeof x === "string"));

// Whether a tab out of that file has what it takes to open it. One of a kind
// this version does not know has not, and is left alone rather than guessed at.
export function isSavedTab(s: unknown): s is SavedTab {
  if (!isObject(s) || !maybeText(s.name)) return false;
  switch (s.kind) {
    case "shell": return maybeText(s.cwd) && maybeBox(s.sandbox);
    case "files": return maybeText(s.rel);
    case "query": return typeof s.name === "string" && typeof s.key === "string" && !!s.key && maybeText(s.database);
    case "table": return typeof s.schema === "string" && typeof s.table === "string" && maybeText(s.database);
    case "docs": return typeof s.name === "string" && typeof s.database === "string" && typeof s.collection === "string" && !!s.collection;
    case "server": return typeof s.server === "string";
    case "agent": case "run":
      return isObject(s.run) && typeof s.run.command === "string" && maybeText(s.run.cwd) && maybeBox(s.run.sandbox) && maybeTree(s.run.tree);
    default: return false;
  }
}

// ---- tabs closed in a group ----------------------------------------------
// The cards an empty group shows. A closed tab is described exactly as an open
// one is, so the same rule holds: never what it printed.
const MAX_CLOSED = 6;

// What makes two closed tabs the same card. Agents are told apart by command
// and not by name: each start is named after a new animal, and six cards that
// all start claude are one card. A conversation to go back to has its own.
const cardKey = (s: SavedTab) => JSON.stringify(
  s.kind === "agent" ? ["agent", s.run?.command, s.run?.talk?.id, s.run?.tree?.dir]
  : s.kind === "run" ? ["run", s.run?.cwd, s.run?.command]
  : s.kind === "server" ? ["server", s.server]
  : s.kind === "files" ? ["files", s.rel]
  : s.kind === "query" ? ["query", s.key]
  : s.kind === "docs" ? ["docs", s.database, s.collection]
  : s.kind === "table" ? ["table", s.database, s.schema, s.table]
  : ["shell", s.name, s.cwd, s.sandbox?.image, s.sandbox?.folder]);

export function remember(list: ClosedTab[] | undefined, saved: SavedTab | null, closed: number): ClosedTab[] {
  if (!saved) return list || [];
  const key = cardKey(saved);
  return [{ ...saved, closed }, ...(list || []).filter(s => cardKey(s) !== key)].slice(0, MAX_CLOSED);
}

// Whether a closed tab may be opened in the group as it is now. Its sandbox
// may have been switched on, off or elsewhere since, and a card must never be
// a way around that. A table and a query belong in a Database group, and all others in a shell group.
export function fitsGroup(s: SavedTab | null | undefined, g: Pick<LocalGroup, "type"> & { sandbox?: TabSandbox | null }): boolean {
  if (s?.kind === "table" || s?.kind === "query" || s?.kind === "docs") return isDatabaseGroup(g);
  if (!isShellGroup(g)) return false;
  if (s?.kind === "files") return true;
  if (s?.kind === "agent" || s?.kind === "server") return !g.sandbox;
  if (s?.kind !== "shell" && s?.kind !== "run") return false;
  const was = s.kind === "run" ? s.run?.sandbox : s.sandbox;
  return (was?.image || null) === (g.sandbox?.image || null) &&
         (was?.folder || null) === (g.sandbox?.folder || null);
}

// Whether a saved tab comes back asleep. The others open by themselves.
export const needsStart = (s: SavedTab): s is Startable => s.kind !== "shell" && s.kind !== "files" && s.kind !== "table" && s.kind !== "docs" && s.kind !== "query";
