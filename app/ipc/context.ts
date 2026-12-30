// What every part of the IPC surface is given, and what they share.
import os from "node:os";
import { messageOf } from "../errors.ts";
import { findById } from "../groups.ts";
import type { FoundGroup } from "../groups.ts";
import { expandHome } from "../paths.ts";
import type { Askpass } from "../askpass/index.ts";
import type { Lock } from "../lock.ts";
import type { Network } from "../network.ts";
import type { Queries } from "../queries.ts";
import type { Secrets } from "../secrets.ts";
import type { Sessions } from "../sessions.ts";
import type { DiffPayload, Failed } from "../types/ipc.ts";
import type { SettingsRead } from "../types/settings.ts";
import type { MainIpc, Send } from "../types/wiring.ts";

export interface Parts {
  lock: Lock;
  secrets: Secrets;
  queries: Queries;
  agentDir: string;                         // where an agent beside a query starts
  tabsDir: string;                          // for what Claude is told of its tools for other tabs
  askpass: Askpass;
  unsaved: { rows: number; queries: number };      // in database tabs, which quitting would lose
  sessions: Sessions;
  net: Network;
  send: Send;
  store: { load(): SettingsRead; save(patch: Partial<SettingsRead>): unknown };
  sandboxAvailable: boolean;
  openDiff: (job: DiffPayload) => unknown;
  diffJobs: Map<number, DiffPayload>;       // by the window's webContents id
}

export type FindGroup = (id: string) => { group: FoundGroup; root: string } | null;
// `ipcMain` here is the lock's guard and never Electron's own.
export interface Context extends Parts { ipcMain: MainIpc; findGroup: FindGroup }

// A mistake is an answer, not a crash. Given what the window sent, without
// the event it came in.
export const attempt = <A extends unknown[], T>(fn: (...args: A) => T | Promise<T>) =>
  async (_e: unknown, ...args: A): Promise<T | Failed> => {
    try { return await fn(...args); }
    catch (err) { return { error: messageOf(err) }; }
  };

// The renderer names the GROUP it wants to browse, and main works out the
// folder and the policy from what is stored. Keying this on the path instead
// was wrong: two groups can share a folder, and a sandboxed one must not
// inherit an ordinary one's permission to open files with host apps.
// Named by its id: two groups may have one name and different rules.
export const groupFinder = (store: Parts["store"]): FindGroup => id => {
  const group = findById(store.load().groups, id);
  if (!group) return null;
  const box = group.sandbox as { folder?: unknown } | null | undefined;
  const folder = box ? box.folder : (group.cwd || os.homedir());
  return typeof folder === "string" ? { group, root: expandHome(folder) } : null;
};

// Where git may be run. Held to the same line as opening a file with a host
// app: a sandboxed group's contents are not handed to programs running on this
// computer, and git is a program running on this computer.
export function gitRoot(findGroup: FindGroup, id: string): string {
  const found = findGroup(id);
  if (!found) throw new Error("no such group");
  if (found.group.sandbox) throw new Error("This group is sandboxed, so git on this computer does not read it.");
  return found.root;
}
