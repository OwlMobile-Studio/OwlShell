// Opening an agent in a worktree, and deleting one. Whether anything would be lost is found out
// in main, which looks again before it deletes. See docs/worktrees.md.
import { isLocalTab } from "../../../shared/util.ts";
import { state, ui, groupOf } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { isShellGroup } from "../../groups/groups.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { agentName, openAgent } from "../../terminal/store/runs.ts";
import { savePrefs } from "../../../shared/store/saving.ts";
import { sizeWithout } from "../folders.ts";
import type { WorktreeState } from "../../../../../types/ipc.ts";
import type { Agent, TreeChoice, Worktree } from "../../../../../types/settings.ts";
import type { Group, LocalGroup, Tab } from "../../../../../types/state.ts";

export const treeOf = (t: Tab): Worktree | null =>
  (isLocalTab(t) ? t.run : t.kind === "asleep" && t.sleep.kind === "agent" ? t.sleep.run : null)?.tree ?? null;

const canAsk = (g: Group): g is LocalGroup => g.device === undefined && isShellGroup(g) && !g.sandbox;

export const choiceOf = (repo: string): TreeChoice => state.prefs.worktrees[repo] ?? { on: false, without: [], copy: [], run: "" };
export function keepChoice(repo: string, c: TreeChoice): void {
  const { [repo]: _, ...rest } = state.prefs.worktrees;
  savePrefs({ worktrees: c.on || c.without.length || c.copy.length || c.run ? { ...rest, [repo]: { on: c.on, without: [...c.without], copy: [...c.copy], run: c.run } } : rest });
}

export const LEAVE = 5 * 1024 ** 3;      // less than this left is worth stopping for
const SOON_MS = 500;

// Where it is on for the repository: with no question, unless space is short.
export async function openInTree(g: LocalGroup, a: Agent): Promise<void> {
  const name = agentName(a), p = await window.owl.worktree.plan(g.id, name);
  const { without, copy, run } = choiceOf(p.error === undefined ? p.repo : "");
  if (p.error !== undefined || (p.free !== null && p.free - sizeWithout(p.size, p.dirs, without) < LEAVE)) { ui.worktree = { group: g, agent: a }; return; }
  const slow = setTimeout(() => { ui.treeMaking = p.branch; }, SOON_MS);
  const r = await window.owl.worktree.add(g.id, name, [...without], [...copy]).finally(() => { clearTimeout(slow); ui.treeMaking = null; });
  if (r.error !== undefined) return alert(`Could not make a worktree for ${a.name}.\n\n${r.error}`);
  await openAgent(g, a, { name, ...r, first: run });
  sayNotes(r.notes);
}
// It is made and open by then, only not with all that was asked for.
export const sayNotes = (notes: string[]): void => { if (notes.length) alert(`Not copied into the worktree:\n\n${notes.join("\n")}`); };

// From its tab. That can have been dragged to a group of another project, so
// then the others are asked: git is only ever run in the folder of a group.
//
// Nothing is said here. The bar on a worktree tab asks for this whenever a tab
// is shown or an agent stops, and a dialog box for that would be unbearable;
// what went wrong comes back instead, for whoever asked to decide.
export async function treeAt(t: Tab): Promise<{ g: LocalGroup; s: WorktreeState } | { why: string } | null> {
  const tree = treeOf(t), own = groupOf(t);
  if (!tree || !own) return null;
  let why = "No group here is in its repository.";
  for (const g of [own, ...state.groups.filter(x => x !== own)].filter(canAsk)) {
    const s = await window.owl.worktree.state(g.id, tree.dir);
    if (s.error === undefined) return { g, s };
    if (g === own) why = s.error;
  }
  return { why };
}

// The same, for something a click asked for, where silence would look broken.
async function placeOf(t: Tab, what: string): Promise<{ g: LocalGroup; s: WorktreeState } | null> {
  const at = await treeAt(t);
  if (!at) return null;
  if ("s" in at) return at;
  alert(`Could not ${what} "${t.name}".\n\n${at.why}`);
  return null;
}
export async function deleteTreeOf(t: Tab): Promise<void> {
  const at = await placeOf(t, "delete the worktree of");
  if (at) await deleteTree(at.g, at.s);
}
export async function changesOf(t: Tab): Promise<void> {
  const at = await placeOf(t, "look at the worktree of");
  if (at) ui.treeMerge = { group: at.g, dir: at.s.dir, branch: at.s.branch };
}
export async function foldersOf(t: Tab): Promise<void> {
  const at = await placeOf(t, "look at the worktree of");
  if (at) ui.treeFolders = { group: at.g, dir: at.s.dir, branch: at.s.branch };
}

// At once when nothing would be lost, and else after showing what.
export async function deleteTree(g: LocalGroup, s: WorktreeState): Promise<void> {
  if (s.busy?.length) return alert(`${s.busy.join(", ")} is running in ${s.branch}. End it first.`);
  if (!s.clean) { ui.treeGone = { group: g, state: s }; return; }
  const error = await removeTree(g, s, "clean");
  if (error) alert(`Could not delete ${s.branch}.\n\n${error}`);
}

// Answers with what went wrong, if anything did.
export async function removeTree(g: LocalGroup, s: WorktreeState, how: "clean" | "keep" | "all"): Promise<string | null> {
  const r = await window.owl.worktree.remove(g.id, s.dir, how, s.seen);
  if (r.error !== undefined) return r.error;
  forget(s.dir);
  if (r.kept && how !== "keep") alert(`The folder is deleted. Git kept the branch ${r.kept}, as it does not count it as merged.`);
  return null;
}

// What was opened in it has nowhere to go back to.
function forget(dir: string): void {
  for (const g of state.groups) {
    if (g.device !== undefined) continue;
    for (const t of g.tabs.filter(x => treeOf(x)?.dir === dir)) {
      if (isLocalTab(t)) window.owl.session.close(t.sessionId);
      removeTab(t, false);
    }
    if (g.recent) g.recent = g.recent.filter(s => !(s.kind === "agent" && s.run.tree?.dir === dir));
  }
  persist();
}
