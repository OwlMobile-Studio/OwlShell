// A group in a window of its own, the folder of a group, and SQL in a file of your own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BrowserWindow, dialog } from "electron";
import type { WebContents } from "electron";
import { openOwn } from "../ownwindow.ts";
import { expandHome } from "../paths.ts";
import type { SqlFile } from "../types/ipc.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

const MAX = 1024 * 1024;                   // as much as is kept of a tab, see queries.ts
const FILTERS = [{ name: "SQL", extensions: ["sql"] }, { name: "All files", extensions: ["*"] }];
const over = (from: WebContents) => BrowserWindow.fromWebContents(from);

export function wireWindow({ ipcMain, findGroup }: Context): void {
  ipcMain.handle("window:open", attempt(async id => {
    if (!findGroup(id)) throw new Error("This group is gone.");
    await openOwn(id);
    return { ok: true };
  }));
  // Only the path comes back, with ~ for the home folder.
  ipcMain.handle("folder:choose", async (e, from) => {
    const home = os.homedir(), at = expandHome(String(from ?? ""));
    let there = false;
    try { there = path.isAbsolute(at) && fs.statSync(at).isDirectory(); } catch { /* not there, or not yours to read: home */ }
    const w = over(e.sender), opts = { title: "Choose a folder", defaultPath: there ? at : home, properties: ["openDirectory" as const, "createDirectory" as const] };
    const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts)), dir = r.canceled ? null : r.filePaths[0];
    if (!dir) return null;
    if (dir === home) return "~";
    return dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir;
  });
  // Null when you chose none.
  ipcMain.handle("sql:open", (e): Promise<SqlFile> => attempt(async () => {
    const w = over(e.sender), opts = { title: "Open SQL", properties: ["openFile" as const], filters: FILTERS };
    const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts)), file = r.canceled ? null : r.filePaths[0];
    if (!file) return { name: null };
    if (fs.statSync(file).size > MAX) throw new Error("It is larger than 1 MB. Run it from the menu of the database instead.");
    return { name: path.basename(file).replace(/\.sql$/i, ""), text: fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "") };
  })(e));
  ipcMain.handle("sql:save", (e, name, text): Promise<SqlFile> => attempt(async () => {
    const w = over(e.sender), opts = { title: "Save SQL", defaultPath: `${String(name).replace(/[/\\:*?"<>|\u0000-\u001f]/g, " ").trim() || "query"}.sql`, filters: FILTERS };
    const r = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (r.canceled || !r.filePath) return { name: null };
    fs.writeFileSync(r.filePath, String(text));
    return { name: path.basename(r.filePath).replace(/\.sql$/i, ""), text: String(text) };
  })(e));
}
