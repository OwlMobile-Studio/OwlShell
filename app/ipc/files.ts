// Files on this computer: those named in a tab, those in a group's folder, and
// an image that is pasted.
import { shell } from "electron";
import * as files from "../files.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

export function wireFiles({ ipcMain, sessions, net, findGroup }: Context): void {
  // Looking at a file in a LOCAL tab. Same code path the host runs for a peer,
  // so the sandbox rule cannot differ between the two.
  // A name printed by a server is a file there, not here.
  const hereOnly = (id: string) => {
    const s = sessions.get(id);
    if (s?.server || sessions.lost.has(id)) throw new Error("that file is on the server");
    return s;
  };
  ipcMain.handle("files:stat", (_e, id, p) => {
    try { return files.stat(hereOnly(id), p); }
    catch { return { exists: false }; }
  });
  ipcMain.handle("files:where", attempt((id, p) => files.where(hereOnly(id), p)));
  // Without a width a picture comes as it is, to be zoomed.
  ipcMain.handle("files:preview", attempt((id, p, width) => files.preview(hereOnly(id), p, { width, whole: !width })));

  // Editing happens here or nowhere: hereOnly already refuses a session on an
  // SSH server, and a session on another device never reaches these handlers
  // at all -- it goes through remote.*, which has no write message.
  ipcMain.handle("files:read", attempt((id, p) => files.readText(hereOnly(id), p)));
  ipcMain.handle("files:save", attempt((id, p, text, mtime) => files.writeText(hereOnly(id), p, text, mtime)));

  // ---- the group file explorer -------------------------------------------
  const inGroup = (id: string) => {
    const found = findGroup(id);
    if (!found) throw new Error("no such group");
    return { root: found.root, sandboxed: !!found.group.sandbox };
  };
  ipcMain.handle("files:list", attempt((group, rel) => {
    const { root, sandboxed } = inGroup(group);
    return { ...files.list(root, rel), sandboxed };
  }));

  ipcMain.handle("files:whereIn", attempt((group, rel) => files.whereUnder(inGroup(group).root, rel)));
  // What is under a folder, before it is copied anywhere: the size is said
  // first, as a worktree says its own before it is made.
  ipcMain.handle("files:measure", attempt((group, rel) => files.measureUnder(inGroup(group).root, rel)));

  // What was typed in the address bar. Text goes in, and a path inside the
  // group's folder comes out, or a refusal.
  ipcMain.handle("files:locate", attempt((group, cur, typed) => {
    const { root, sandboxed } = inGroup(group);
    return files.locate(root, cur, typed, { sandboxed });
  }));

  // Writing is already what a group's folder is for, so a sandboxed one is no
  // different here: the sandbox is about not running this computer's software
  // on the contents, which is why openNative is the one that refuses. Writing
  // the bytes someone typed is the same kind of act as previewing them, and
  // pasting an image already writes into a sandboxed folder.
  ipcMain.handle("files:createIn", attempt((group, rel, name) => files.createUnder(inGroup(group).root, rel, name)));
  ipcMain.handle("files:renameIn", attempt((group, rel, name) => files.renameUnder(inGroup(group).root, rel, name)));
  ipcMain.handle("files:removeIn", attempt((group, rel) => files.removeUnder(inGroup(group).root, rel)));
  ipcMain.handle("files:previewIn", attempt((group, rel, width) => files.previewUnder(inGroup(group).root, rel, { width, whole: !width })));
  ipcMain.handle("files:readIn", attempt((group, rel) => files.readTextUnder(inGroup(group).root, rel)));
  ipcMain.handle("files:saveIn", attempt((group, rel, text, mtime) =>
    files.writeTextUnder(inGroup(group).root, rel, text, mtime)));

  // Opening with the desktop's own application is a HOST action, so it is
  // refused for a sandboxed group: the whole point of that sandbox is that
  // host software does not touch the contents. Preview still works there.
  ipcMain.handle("files:openNative", attempt(async (group, rel) => {
    const { root, sandboxed } = inGroup(group);
    if (sandboxed) {
      throw new Error("This group is sandboxed, so its files are not opened with apps on this computer. Use preview instead.");
    }
    const problem = await shell.openPath(files.resolveUnder(root, rel).abs);
    if (problem) throw new Error(problem);
    return { ok: true };
  }));

  // The system's file manager, on a folder or at a file. Refused for a
  // sandboxed group as above: it reads what it shows, to draw thumbnails.
  ipcMain.handle("files:showNative", attempt(async (group, rel) => {
    const { root, sandboxed } = inGroup(group);
    if (sandboxed) throw new Error("This group is sandboxed, so its files are not opened with apps on this computer.");
    const { abs, open } = files.howToShow(root, rel);
    if (!open) shell.showItemInFolder(abs);
    else {
      const problem = await shell.openPath(abs);
      if (problem) throw new Error(problem);
    }
    return { ok: true };
  }));

  // A web address clicked in the terminal, for the default browser. What a
  // program prints is not trusted, so nothing but the web is ever opened:
  // other schemes can start other applications.
  ipcMain.handle("url:open", attempt(async url => {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("not a web address");
    await shell.openExternal(u.href);
    return { ok: true };
  }));

  // Pasting an image. The clipboard is always on THIS machine, so for a remote
  // tab the bytes have to travel before a path on that machine can mean
  // anything. The renderer does not need to know which case it is in.
  ipcMain.handle("paste:image", attempt(async (ref, bytes, ext) => {
    // The renderer reads the clipboard, because that is plain Chromium and
    // works the same on both platforms. Electron 45's main-process clipboard
    // is the async web API here and has no image accessor at all.
    if (!bytes?.byteLength) return { empty: true };
    const png = Buffer.from(bytes);
    if (ref.device !== undefined) {
      const r = await net.putRemote(ref.device, ref.sid, png, ext || "png");
      if (r.error !== undefined) return { error: r.error };
      return { path: r.path, bytes: r.bytes, remote: true };
    }
    const s = sessions.get(ref.id);
    if (s?.server) return { error: "Images cannot be pasted to an SSH server yet." };
    return files.writeImage(s, png, ext || "png");
  }));
}
