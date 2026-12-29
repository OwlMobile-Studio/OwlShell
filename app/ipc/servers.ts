// SSH servers, and their files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import type { OpenDialogOptions, SaveDialogOptions, WebContents } from "electron";
import { about } from "../askpass/index.ts";
import { codeOf, messageOf, STOPPED } from "../errors.ts";
import { fixKey, keyAccess } from "../keyfile.ts";
import { expandHome } from "../paths.ts";
import * as files from "../files.ts";
import { Servers, where } from "../servers.ts";
import { SftpHost } from "../sftphost.ts";
import { gather } from "../sshclient.ts";
import type { Done, Job, KeyAccess, ShownServer, Transfer } from "../types/ipc.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

const askOpen = (from: WebContents, opts: OpenDialogOptions) => {
  const w = BrowserWindow.fromWebContents(from);
  return w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts);
};
const askSave = (from: WebContents, opts: SaveDialogOptions) => {
  const w = BrowserWindow.fromWebContents(from);
  return w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts);
};

// For the settings, the servers as they may be shown; and for databases that are
// reached through one, what they need of them.
export interface WiredServers { shown: () => ShownServer[]; servers: Servers; addressOf: (id: string) => string | null; onChange: (on: (id: string) => void) => void }
export function wireServers({ ipcMain, lock, secrets, askpass, sessions, send, store, findGroup }: Context): WiredServers {
  const servers = new Servers(store);
  const heard: ((id: string) => void)[] = [];
  const tell = (id: string) => { for (const on of heard) on(id); };
  // The renderer learns that something is saved, never what.
  const shown = () => servers.list().map(s => ({ ...s, saved: secrets.has(s.id) }));
  const changed = (): Done => { send("servers:changed", shown()); return { ok: true }; };
  askpass.onSaved = changed;
  const connect = (id: string, opts?: { again: string; cols: number; rows: number }) => {
    const t = servers.target(id);
    const ask = askpass.begin(t.login);
    try { return sessions.connect({ ...t, ask }, opts); }
    catch (err) { ask?.ended(); throw err; }
  };
  ipcMain.handle("servers:save", attempt(s => {
    servers.save(s);
    for (const x of servers.list()) secrets.keepOnly(x.id, about({ ...x, keyFile: expandHome(x.keyFile) }));
    // The address, or the way in, may have changed under an open connection.
    if (s?.id) { sftp.close(s.id); tell(s.id); }
    return changed();
  }));
  ipcMain.handle("servers:forget", attempt(id => { secrets.forget(id); sftp.close(id); return changed(); }));
  ipcMain.handle("servers:remove", attempt(id => {
    servers.remove(id); secrets.forget(id); sftp.close(id); tell(id); return changed();
  }));
  // Only the path comes back. The key itself is never read.
  ipcMain.handle("servers:chooseKey", async e => {
    const home = os.homedir(), dir = path.join(home, ".ssh");
    const r = await askOpen(e.sender, {
      title: "Choose a private key",
      defaultPath: fs.existsSync(dir) ? dir : home,
      properties: ["openFile", "showHiddenFiles"],
    });
    const file = r.canceled ? null : r.filePaths[0];
    if (!file) return null;
    return file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
  });
  // Whether ssh will take the key as it is. Only who may use it is looked at.
  ipcMain.handle("servers:keyAccess", attempt(file => keyAccess(expandHome(String(file ?? "")))));
  // Asked here, not in the window: what the window says is only which file.
  ipcMain.handle("servers:fixKey", async (e, file): Promise<KeyAccess | { error: string }> => {
    try {
      if (lock.locked) throw new Error("OwlShell is locked.");
      const abs = expandHome(String(file ?? "")), now = await keyAccess(abs);
      if (now.state !== "open") return now;
      const w = BrowserWindow.fromWebContents(e.sender);
      const q = {
        type: "question" as const, buttons: ["Make it yours alone", "Cancel"], defaultId: 0, cancelId: 1, noLink: true,
        title: "The key can be used by others",
        message: `ssh refuses a private key that others can use. Make it yours alone?`,
        detail: `${abs}\n\nNow also: ${now.who.join(", ")}.\n\n` + (process.platform === "win32"
          ? "Only your account will have it, and it no longer takes its permissions from the folder."
          : "Its mode becomes 600: you can read and write it, and nobody else can."),
      };
      const r = w ? await dialog.showMessageBox(w, q) : await dialog.showMessageBox(q);
      if (r.response !== 0 || lock.locked) return now;
      return await fixKey(abs);
    } catch (err) { return { error: messageOf(err) }; }
  });
  ipcMain.handle("servers:open", attempt((group, id) => {
    const found = findGroup(group);
    if (!found) throw new Error("no such group");
    // The connection would run outside the sandbox the group promises.
    if (found.group.sandbox) throw new Error("This group is sandboxed, so servers are not opened from it.");
    const info = connect(id);
    servers.touch(id);
    changed();
    return info;
  }));
  ipcMain.handle("servers:reconnect", attempt((session, id, cols, rows) => {
    if (sessions.lost.get(session)?.id !== id) throw new Error("That tab is not waiting to reconnect.");
    return connect(id, { again: session, cols, rows });
  }));

  // ---- files on a server, over SFTP --------------------------------------
  // A separate door from files:*, which is for this computer only and says so.
  // There is no containment here: the account you signed in as is the fence,
  // and the shell in the tab beside it reaches exactly the same files.
  const sftp = new SftpHost({ signIn: async id => gather(secrets, id, servers.target(id).login, "files") });
  lock.on("reset", () => sftp.closeAll());
  ipcMain.handle("sftp:list", attempt((id, dir) => sftp.list(id, dir)));
  ipcMain.handle("sftp:read", attempt((id, p) => sftp.read(id, p)));
  ipcMain.handle("sftp:preview", attempt((id, p) => sftp.preview(id, p)));
  ipcMain.handle("sftp:save", attempt((id, p, text, mtime) => sftp.write(id, p, text, mtime)));
  ipcMain.handle("sftp:close", attempt(id => { sftp.close(id); return { ok: true }; }));
  ipcMain.handle("sftp:create", attempt((id, dir, name) => sftp.create(id, dir, name)));
  ipcMain.handle("sftp:rename", attempt((id, p, name) => sftp.rename(id, p, name)));
  ipcMain.handle("sftp:remove", attempt((id, p) => sftp.remove(id, p)));
  // Like files:stat: a name that cannot be reached is simply not a link, so
  // this answers rather than fails.
  ipcMain.handle("sftp:stat", async (_e, id, p) => {
    try { return await sftp.stat(id, p); } catch { return { exists: false }; }
  });

  // ---- moving whole files ------------------------------------------------
  // The dialogs live here because only main may open one. Progress goes back
  // as events rather than in the answer: a transfer outlives the click that
  // started it, and the strip showing it wants to appear at once.
  let nextJob = 0;
  type Progress = (p: { done: number; total: number }) => void;
  function begin(server: string, name: string, way: Transfer["way"], work: (job: number, on: Progress) => Promise<unknown>): Job {
    const job = ++nextJob;
    const tell = (what: Pick<Transfer, "state" | "done" | "total" | "error">) =>
      send("sftp:transfer", { job, server, name, way, ...what });
    tell({ done: 0, total: 0, state: "going" });
    work(job, p => tell({ done: p.done, total: p.total, state: "going" }))
      .then(() => tell({ state: "done" }))
      .catch((err: unknown) => {
        // Stopping is something you did, not something that went wrong.
        const why = messageOf(err);
        tell(why === "stopped" ? { state: "stopped", error: null }
          : codeOf(err) === STOPPED ? { state: "stopped", error: why } : { state: "failed", error: why });
      });
    return { job, name };
  }

  ipcMain.handle("sftp:download", async (e, id, p) => {
    const name = path.posix.basename(p);
    // The dialog asks about replacing a file that is already there, so this
    // end does not ask again. The server end does, which is another matter:
    // there it is someone else's machine.
    const r = await askSave(e.sender, {
      title: `Save ${name}`,
      defaultPath: path.join(app.getPath("downloads"), name),
    });
    // It can have locked with the dialog open.
    if (r.canceled || !r.filePath || lock.locked) return { canceled: true };
    return begin(id, name, "down", (job, on) => sftp.download(job, id, p, r.filePath, on));
  });

  // Straight into the Downloads folder, asking nothing, and so never over a
  // file that is there: it gets a name of its own, as in a browser.
  ipcMain.handle("sftp:downloadHere", attempt((id: string, p: string) => {
    const into = files.freeIn(app.getPath("downloads"), path.posix.basename(p));
    return begin(id, path.basename(into), "down", (job, on) => sftp.download(job, id, p, into, on, true));
  }));

  // A file dropped on this computer's half of a two-pane explorer lands in
  // the folder shown there, with no dialog: the drop already said where. The
  // window names a group and a path inside it and never a path of its own,
  // so the same fence files:* uses is what places this.
  ipcMain.handle("sftp:downloadInto", attempt((id: string, p: string, group: string, rel: string) => {
    const found = findGroup(group);
    if (!found) throw new Error("no such group");
    const name = path.posix.basename(p);
    const into = files.placeUnder(found.root, rel, name);
    return begin(id, name, "down", (job, on) => sftp.download(job, id, p, into, on, true));
  }));

  // A whole folder of this computer's, into the folder the other pane is
  // showing. Named by its group and a path inside it, as everything local is.
  ipcMain.handle("sftp:uploadFolder", attempt((id: string, dir: string, group: string, rel: string) => {
    const found = findGroup(group);
    if (!found) throw new Error("no such group");
    const { abs } = files.resolveUnder(found.root, rel);
    return begin(id, path.basename(abs), "up", (job, on) => sftp.uploadTree(job, id, abs, dir, on));
  }));

  // `files` lets a drop skip the picker; without it this asks.
  ipcMain.handle("sftp:upload", async (e, id, dir, files) => {
    let chosen = Array.isArray(files) ? files.filter(f => typeof f === "string" && f) : [];
    if (!chosen.length) {
      const r = await askOpen(e.sender, {
        title: "Upload to the server",
        properties: ["openFile", "multiSelections"],
      });
      if (r.canceled || !r.filePaths.length || lock.locked) return { canceled: true };
      chosen = r.filePaths;
    }
    return { jobs: chosen.map(local =>
      begin(id, path.basename(local), "up", (job, on) => sftp.upload(job, id, local, dir, on))) };
  });

  ipcMain.handle("sftp:cancel", (_e, job) => sftp.cancel(job));

  return { shown, servers, onChange: on => { heard.push(on); },
           addressOf: id => { const s = servers.list().find(x => x.id === id); return s ? where(s) : null; } };
}
