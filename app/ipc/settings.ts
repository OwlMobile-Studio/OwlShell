import os from "node:os";
import { readLimits } from "../limits.ts";
import type { ShownDatabase, ShownServer } from "../types/ipc.ts";
import type { Context } from "./context.ts";

const userName = () => { try { return os.userInfo().username; } catch { return ""; } };

export function wireSettings({ ipcMain, secrets, askpass, sessions, store, sandboxAvailable }: Context, shown: { servers: () => ShownServer[]; databases: () => ShownDatabase[] }): void {
  ipcMain.handle("settings:get", () => ({ ...store.load(), sandboxAvailable, userName: userName(),
                                           limits: readLimits(store.load().limits),
                                           limitsRoom: sessions.limits?.available() ? sessions.limits.room : null,
                                           servers: shown.servers(), databases: shown.databases(),
                                           canSave: secrets.status(), canSaveSsh: askpass.status() }));
  ipcMain.on("settings:set", (_e, patch) => {
    // Those two are checked first, in servers.ts and databases.ts.
    const { servers: _ours, databases: _too, ...rest } = patch || {};
    if (rest.limits !== undefined) {
      rest.limits = readLimits(rest.limits);
      void sessions.limits?.set(rest.limits);
    }
    store.save(rest);
  });
}
