// Worktrees that agents are opened in: making one, looking at them, deleting one.
import path from "node:path";
import * as treemerge from "../treemerge.ts";
import * as worktrees from "../worktrees.ts";
import { attempt, gitRoot } from "./context.ts";
import type { Context } from "./context.ts";

export function wireWorktrees({ ipcMain, findGroup, sessions }: Context): void {
  const rootOf = (group: string) => gitRoot(findGroup, group);
  const text = (n: unknown): string => { if (typeof n !== "string" || !n) throw new Error("it needs a name"); return n; };
  // What runs in a terminal that is in that folder.
  const busyIn = (dir: string): string[] => [...sessions.map.values()].flatMap(s => {
    const at = s.container || s.server ? undefined : sessions.cwdOf(s.id);
    if (!at) return [];
    const rel = path.relative(dir, at);
    return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? [] : sessions.inside(s);
  });

  ipcMain.handle("worktree:here", attempt(async group => {
    const root = rootOf(group), repo = await worktrees.repoOf(root);
    return { repo, count: repo ? await worktrees.count(root) : 0 };
  }));
  ipcMain.handle("worktree:plan", attempt((group, name) => worktrees.plan(rootOf(group), text(name))));
  ipcMain.handle("worktree:add", attempt((group, name, without, copy) => worktrees.add(rootOf(group), text(name), without, copy)));
  ipcMain.handle("worktree:folders", attempt((group, dir) => worktrees.folders(rootOf(group), text(dir))));
  ipcMain.handle("worktree:bring", attempt((group, dir, without) => worktrees.bring(rootOf(group), text(dir), without)));
  ipcMain.handle("worktree:list", attempt(async group => ({
    rows: (await worktrees.list(rootOf(group))).map(r => (r.state ? { ...r, state: { ...r.state, busy: busyIn(r.dir) } } : r)),
  })));
  ipcMain.handle("worktree:state", attempt(async (group, dir) => {
    const s = await worktrees.stateOf(rootOf(group), text(dir));
    return s.error === undefined ? { ...s, busy: busyIn(s.dir) } : s;
  }));
  ipcMain.handle("worktree:size", attempt(async (group, dir) => ({ size: await worktrees.takes(rootOf(group), text(dir)) })));
  ipcMain.handle("worktree:changes", attempt((group, dir) => treemerge.changes(rootOf(group), text(dir))));
  ipcMain.handle("worktree:diff", attempt((group, dir, file) => treemerge.diff(rootOf(group), text(dir), text(file))));
  ipcMain.handle("worktree:merge", attempt((group, dir, seen) => treemerge.merge(rootOf(group), text(dir), text(seen))));
  ipcMain.handle("worktree:takeBack", attempt((group, dir) => treemerge.takeBack(rootOf(group), text(dir))));
  ipcMain.handle("worktree:remove", attempt((group, dir, how, seen) => {
    if (how !== "clean" && how !== "keep" && how !== "all") throw new Error("that is not a way to delete it");
    const busy = busyIn(path.resolve(text(dir)));
    if (busy.length) throw new Error(`${busy.join(", ")} is running in it. End it first.`);
    return worktrees.remove(rootOf(group), dir, how, seen);
  }));
}
