// The shells: opening one, typing into it, and what it says.
import * as suggest from "../suggest.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";
import { canBegin } from "../owltabs/index.ts";
import type { OwlTabs } from "../owltabs/index.ts";

export function wireSessions({ ipcMain, sessions, send }: Context, tabs: OwlTabs): void {
  sessions.on("data", (id, data) => send("session:data", id, data));
  sessions.on("state", (id, state, code) => send("session:state", id, state, code));
  sessions.on("known", id => send("session:known", id));
  sessions.on("cwd", (id, cwd) => send("session:cwd", id, cwd));
  sessions.on("exit", (id, info) => send("session:exit", id, info));

  // A bad sandbox profile is a user mistake, not a crash.
  // The mark is how the renderer knows this shell's prompt from a lookalike.
  // It is not in info(), which also goes to other machines.
  // One that Claude is to be started in can get the tools for other tabs, if its
  // group allows that. It says so, or Claude has to be opened again for them.
  ipcMain.handle("session:create", attempt(opts => {
    const { agent, ...rest } = opts || {};
    const job = agent && !rest.sandbox && canBegin(agent.kind) && tabs.p.allowed(agent.group) ? tabs.begin(agent.group) : null;
    try {
      const info = sessions.create(rest, job ? { env: job.env, ended: job.end } : {});
      job?.started(info.id);
      return { ...info, mark: sessions.get(info.id)?.mark, ...(job ? { tools: true as const } : {}) };
    } catch (err) { job?.end(); throw err; }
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
