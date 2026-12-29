// Git, inside the explorer, and the diff window it opens.
import path from "node:path";
import { BrowserWindow } from "electron";
import * as files from "../files.ts";
import * as git from "../git.ts";
import { attempt, gitRoot } from "./context.ts";
import type { Context } from "./context.ts";

export function wireGit({ ipcMain, store, openDiff, diffJobs, findGroup }: Context): void {
  const rootOf = (group: string) => gitRoot(findGroup, group);

  // A path from the renderer is resolved against the group folder before git
  // ever sees it, so it cannot climb out and cannot look like an option.
  const inside = (root: string, rel: string) => {
    const r = path.relative(root, files.resolveUnder(root, rel).abs);
    if (!r) throw new Error("that is the folder itself");
    return r.split(path.sep).join("/");
  };

  ipcMain.handle("git:info", attempt(group => git.info(rootOf(group))));
  ipcMain.handle("git:log", attempt((group, rel) => {
    const root = rootOf(group);
    return git.log(root, inside(root, rel));
  }));
  ipcMain.handle("git:revert", attempt((group, rel) => {
    const root = rootOf(group);
    return git.revert(root, inside(root, rel));
  }));
  ipcMain.handle("git:diff", attempt((group, rel, opts) => {
    const root = rootOf(group);
    // No path means everything not committed, new files included.
    return rel ? git.diff(root, inside(root, rel), opts || {}) : git.workingDiff(root);
  }));
  ipcMain.handle("git:show", attempt((group, hash, rel) => {
    const root = rootOf(group);
    // No path means the whole of what this commit touched inside the folder.
    return git.show(root, hash, rel ? inside(root, rel) : ".");
  }));
  ipcMain.handle("git:history", attempt((group, opts) => git.history(rootOf(group), opts || {})));
  ipcMain.handle("git:commit", attempt((group, hash) => git.commit(rootOf(group), hash)));
  ipcMain.handle("git:branches", attempt(group => git.branches(rootOf(group))));
  ipcMain.handle("git:switch", attempt((group, ref) => git.switchBranch(rootOf(group), ref)));

  // ---- the diff window ---------------------------------------------------
  ipcMain.handle("diff:open", attempt(job => {
    rootOf(job?.group);                          // same rules as everything else
    const prefs = store.load();
    openDiff({
      ...job,
      theme: prefs.theme || "system",
      accent: prefs.accent || "#f2a93b",
      diffSplit: prefs.diffSplit !== false,
    });
    return { ok: true };
  }));

  // A window asks what it was opened to show. It can only ever get its own.
  ipcMain.handle("diff:payload", e => diffJobs.get(e.sender.id) || null);

  ipcMain.handle("diff:title", (e, title) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w && typeof title === "string") w.setTitle(title.slice(0, 200));
  });

  ipcMain.handle("diff:close", e => { BrowserWindow.fromWebContents(e.sender)?.close(); });
}
