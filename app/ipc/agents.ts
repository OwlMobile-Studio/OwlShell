// The agents: which are installed, how much of their limits is used, and that
// one has finished.
import { BrowserWindow, Notification } from "electron";
import * as agents from "../agents.ts";
import { Notifier } from "../notify.ts";
import { defaultShell } from "../sessions.ts";
import { Usage } from "../usage.ts";
import type { Context } from "./context.ts";

export function wireAgents({ ipcMain, lock, sessions, send, store, diffJobs }: Context): void {
  // An agent finished in a tab you are not looking at. A click brings the
  // window forward on that tab; on Wayland the desktop may only flash it.
  let notifier: Notifier | null = null;
  ipcMain.on("notify:show", (e, job) => {
    if (!store.load().notify) return;
    notifier ||= new Notifier({ Notification, onToast: toast => send("notify:toast", toast), onClick: key => {
      const w = BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && x.webContents === e.sender);
      if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
      send("notify:click", key);
    } });
    // Focus on a diff window does not count: the toast is in the main one.
    notifier.show(job, !!BrowserWindow.fromWebContents(e.sender)?.isFocused(), lock.locked, job?.waits ? "An agent needs you" : undefined);
  });

  // A program that was ended for want of memory, or the shell of a tab, whatever
  // tab it was in. A notifier of its own, so that it does not hold back the news
  // that an agent finished.
  let starved: Notifier | null = null;
  const stopped = (id: string, title: string, body: string) => {
    const w = BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && !diffJobs.has(x.webContents.id));
    starved ||= new Notifier({ Notification, onToast: toast => send("notify:toast", toast), onClick: key => {
      if (w && !w.isDestroyed()) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
      send("notify:click", key);
    } });
    starved.show({ key: `L${id}`, title, body }, !!w?.isFocused(), lock.locked, title);
  };
  sessions.on("starved", id => stopped(id, "A program was stopped",
    "The tabs together reached their memory limit. See Settings, Limits."));
  sessions.on("exit", (id, { killed }) => { if (killed) stopped(id, "A tab was killed", "Its memory may have run out."); });

  // Asks the user's shell what is installed. Only when the renderer asks:
  // on a first start, and from Settings.
  ipcMain.handle("agents:detect", () => agents.detect(defaultShell()));

  // How much of each account's limits is used. See usage.ts.
  // The renderer names a tab or an account it was told of, never a command.
  const usage = new Usage({
    enabled: () => store.load().usage !== false,
    agents: () => store.load().agents,
    shell: defaultShell(),
    // What runs in a container or on a server is on accounts of its own.
    sessionPid: id => { const s = sessions.get(id); return s && !s.container && !s.server ? s.pid : null; },
  });
  usage.on("changed", list => send("usage:changed", list));
  ipcMain.handle("usage:start", async () => { await usage.start(); return usage.list(); });
  ipcMain.on("usage:refresh", (_e, id) => { usage.refresh(id); });
  ipcMain.handle("usage:of", (_e, id) => usage.of(id));
  // Allowed while locked, or a turn that ends then is missed. Ids only.
  ipcMain.on("usage:working", (_e, ids) => { if (Array.isArray(ids)) usage.working(ids.slice(0, 500)); });
}
