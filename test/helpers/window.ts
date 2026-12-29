// Tabs and groups as the window holds them, whole, so that a test names only
// what it is about.
import type { Startable } from "../../app/types/settings.ts";
import type { AsleepTab, DeviceGroup, FilesTab, LocalGroup, LocalTab, RemoteTab, ServerTab } from "../../app/types/state.ts";

export const shell = (id: string, over: Partial<LocalTab> = {}): LocalTab =>
  ({ id, sessionId: id, name: "shell", cwd: "~/src", state: "idle", ...over });
export const agent = (id: string, over: Partial<LocalTab> = {}): LocalTab => shell(id, { name: "Rabbit", renamed: true,
  run: { key: "agent\nclaude\n1", agent: "claude", name: "Rabbit", command: "claude", cwd: null, sandbox: null }, ...over });
export const runTab = (id: string, over: Partial<LocalTab> = {}): LocalTab => shell(id, { name: "dev", renamed: true,
  run: { key: "k", name: "dev", command: "npm run dev", cwd: "/p", sandbox: null }, ...over });
export const server = (id: string, over: Partial<ServerTab> = {}): ServerTab =>
  ({ id, sessionId: id, name: "web", renamed: true, cwd: "", state: "idle", server: { id: "s7", name: "web", where: "me@box" }, ...over });
export const remote = (id: string, over: Partial<RemoteTab> = {}): RemoteTab =>
  ({ id, name: "shell", cwd: "", state: "idle", device: "pin", sid: 2, ...over });
export const files = (id: string, over: Partial<FilesTab> = {}): FilesTab =>
  ({ id, kind: "files", fid: 1, name: "Files", rel: "app", cwd: "", state: "idle", ...over });
export const asleep = (id: string, sleep: Startable): AsleepTab =>
  ({ id, kind: "asleep", name: sleep.name, cwd: "", state: "idle", sleep });

export const group = (id: string, over: Partial<LocalGroup> = {}): LocalGroup => ({ id, name: id, space: "", tabs: [], ...over });
export const laptop = (): DeviceGroup => ({ name: "laptop", device: "pin", tabs: [] });
