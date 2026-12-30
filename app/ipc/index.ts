// The IPC surface, a file for each subject. Everything the renderer can ask
// for is in this folder; if it is not here, the renderer cannot do it.
import type { Ipc } from "../ownwindow.ts";
import { groupFinder } from "./context.ts";
import type { Context, Parts } from "./context.ts";
import { wireAgents } from "./agents.ts";
import { wireDatabases } from "./databases.ts";
import { wireFiles } from "./files.ts";
import { wireGit } from "./git.ts";
import { wireWorktrees } from "./worktrees.ts";
import { wireLinks } from "./links.ts";
import { wireLock } from "./lock.ts";
import { wireRemote } from "./remote.ts";
import { wireRun } from "./run.ts";
import { wireServers } from "./servers.ts";
import { wireSessions } from "./session.ts";
import { wireSettings } from "./settings.ts";
import { wireWindow } from "./window.ts";
import type { Tells, WhileLocked } from "../types/ipc.ts";

// What the renderer may still ask while OwlShell is locked. Everything else is
// refused here in main, whatever the page shows.
const WHILE_LOCKED = new Set<WhileLocked | keyof Tells>(["lock:status", "lock:unlock", "lock:reset", "notify:show",
                                                         "usage:working"]);

export function wire(plainIpc: Ipc, parts: Parts): void {
  // The only thing that gets hold of the plain one is the guard.
  const c: Context = { ...parts, ipcMain: parts.lock.guard(plainIpc, WHILE_LOCKED), findGroup: groupFinder(parts.store) };
  wireLock(c);
  const tabs = wireLinks(c);
  wireSessions(c, tabs);
  wireFiles(c);
  wireGit(c);
  wireWorktrees(c);
  wireRun(c, tabs);
  wireAgents(c);
  wireWindow(c);
  const servers = wireServers(c);
  wireSettings(c, { servers: servers.shown, databases: wireDatabases(c, servers) });
  wireRemote(c);
}
