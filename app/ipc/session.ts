// The shells: opening one, typing into it, and what it says.
import * as suggest from "../suggest.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

export function wireSessions({ ipcMain, sessions, send }: Context): void {
  sessions.on("data", (id, data) => send("session:data", id, data));
  sessions.on("state", (id, state, code) => send("session:state", id, state, code));
  sessions.on("known", id => send("session:known", id));
  sessions.on("cwd", (id, cwd) => send("session:cwd", id, cwd));
  sessions.on("exit", (id, info) => send("session:exit", id, info));

  // A bad sandbox profile is a user mistake, not a crash.
  // The mark is how the renderer knows this shell's prompt from a lookalike.
  // It is not in info(), which also goes to other machines.
  ipcMain.handle("session:create", attempt(opts => {
    const info = sessions.create(opts || {});
    return { ...info, mark: sessions.get(info.id)?.mark };
  }));
  ipcMain.handle("session:busy", (_e, ids) => sessions.busyIn(Array.isArray(ids) ? ids : []));
  ipcMain.on("session:close", (_e, id) => sessions.close(id));
  ipcMain.on("session:write", (_e, id, d) => sessions.write(id, d));
  ipcMain.on("session:resize", (_e, id, c, r) => sessions.resize(id, c, r));
  ipcMain.on("session:interrupt", (_e, id) => sessions.interrupt(id));
  ipcMain.on("session:active", (_e, ids) => sessions.setActive(ids));

  // While typing at a prompt. The folder is the shell's own, never one the
  // renderer names. A container's history and folder are not this computer's.
  ipcMain.handle("suggest:sources", async (_e, id) => {
    const s = sessions.get(id);
    if (!s || s.container || s.server) return { commands: [], history: [] };
    return suggest.sources(sessions.cwdOf(id) ?? s.cwd);
  });
}
