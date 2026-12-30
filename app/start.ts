// The app itself: its windows, what locking and closing mean for them, and what
// is started with it. main.js loads this once the settings folder is chosen.
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage } from "electron";
import type { WebContents } from "electron";
import { Askpass } from "./askpass/index.ts";
import { warning } from "./closing.ts";
import { createDiffWindow } from "./diffwindow.ts";
import { findById } from "./groups.ts";
import { TITLE } from "./instance.ts";
import { wire } from "./ipc/index.ts";
import { Limits } from "./limits.ts";
import { Lock } from "./lock.ts";
import { Network } from "./network.ts";
import { OWN, mainOnly, ownFolder, shareLock, sweep } from "./ownwindow.ts";
import { Queries } from "./queries.ts";
import { Secrets } from "./secrets.ts";
import { Sessions, SANDBOX_OK } from "./sessions.ts";
import * as store from "./store.ts";
import type { DiffPayload } from "./types/ipc.ts";
import type { Send } from "./types/wiring.ts";

if (OWN) store.freeze();                 // before anything can save

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

const sessions = new Sessions();
let net: Network | null = null;
let askpass: Askpass | null = null;
let lock: Lock | null = null;
let win: BrowserWindow | null = null;

const send: Send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
};

// OWL_DEV points at Vite's dev server for hot reload; everything else loads
// the built page from disk. Nothing in the shipped app depends on the server
// being there.
const DEV_URL = process.env.OWL_DEV;

function loadRenderer(w: BrowserWindow): void {
  if (DEV_URL) {
    w.loadURL(DEV_URL);
    w.webContents.openDevTools({ mode: "detach" });
    return;
  }
  const built = path.join(import.meta.dirname, "renderer", "dist", "index.html");
  if (!fs.existsSync(built)) {
    // A missing build is a setup mistake, not a crash: say which command fixes it.
    w.loadURL("data:text/html," + encodeURIComponent(
      "<body style=\"font:14px system-ui;background:#171613;color:#ece6d8;padding:40px\">" +
      "<h2>The renderer has not been built.</h2><p>Run <code>npm run build</code>, " +
      "then start OwlShell again.</p></body>"));
    return;
  }
  w.loadFile(built);
}

// A diff opens in a window of its own: resizable, movable, and not in the way
// of the shell you were reading it beside. The payload is kept here and asked
// for by the window once it has loaded, so nothing of it rides in a URL.
const diffJobs = new Map<number, DiffPayload>();     // webContents id -> what that window shows

const openDiffWindow = (job: DiffPayload) => createDiffWindow(job, diffJobs, { devUrl: DEV_URL });

// Closing the window ends every shell in it, so it asks first if there are any. Not when the system is what wants us gone: a question nobody
// is there to answer would only hold up a shutdown.
const unsaved = { rows: 0, queries: 0 };
let sure = false, asking = false;
async function askToClose(): Promise<void> {
  if (asking || !win) return;
  asking = true;
  const { busy, boxes, idle } = sessions.running();
  const q = warning(busy, boxes, idle, lock?.locked, unsaved.rows, unsaved.queries, OWN ? "this window" : undefined);
  const r = q ? await dialog.showMessageBox(win, q) : { response: 1 };
  asking = false;
  if (r.response !== 1) return;
  sure = true;
  win?.close();
}
function quitWhenTold(): void {
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => { sure = true; app.quit(); });
}

function createWindow(): void {
  const { window: at, groups } = store.load();
  // A little aside, so that it is not taken for the one it came from.
  const aside = (n?: number) => (n === undefined ? undefined : n + 36);
  const bounds = OWN ? { ...at, x: aside(at.x), y: aside(at.y) } : at;
  const w = win = new BrowserWindow({
    ...bounds,
    minWidth: 600, minHeight: 400,
    backgroundColor: "#171613",
    title: OWN ? `${findById(groups, OWN)?.name || "Group"} - ${TITLE}` : TITLE,
    autoHideMenuBar: true,
    // Linux takes it from the .desktop file; Windows would show Electron's.
    ...(process.platform === "win32" ? { icon: path.join(import.meta.dirname, "..", "packaging", "icons", "256x256.png") } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.js"),
      contextIsolation: true,  // renderer never touches Node
      nodeIntegration: false,  // terminal output is hostile input
      spellcheck: false,
      additionalArguments: OWN ? [`--own-group=${OWN}`] : [],
    },
  });

  // Pasting an image needs clipboard-read. Granted only to our own page, and
  // only for that: everything else a page might ask for is refused.
  w.webContents.session.setPermissionRequestHandler((wc, perm, done) => {
    done(wc === w.webContents && (perm === "clipboard-read" || perm === "clipboard-sanitized-write"));
  });

  w.on("page-title-updated", e => e.preventDefault());   // keep ours
  loadRenderer(w);

  const remember = () => { if (!w.isDestroyed() && !w.isMinimized()) store.save({ window: w.getNormalBounds() }); };
  w.on("resize", remember);
  w.on("move", remember);
  w.on("close", e => { if (!sure) { e.preventDefault(); askToClose(); } });
  // Without this window there is no way back to the shells, so a diff left
  // open on its own must not keep them, or the app, going out of sight.
  w.on("closed", () => { win = null; app.quit(); });
}

// What locking means for the windows. The page draws the lock screen; this
// takes away the ways around it. The menu goes because it has the developer
// tools and Reload in it, and a diff, which has no lock screen, goes with its
// window. Programs are not touched.
const LOCK_CHECK_MS = 5000;
function startLock(): Lock {
  const lock = new Lock({ file: path.join(app.getPath("userData"), "lock.json"), own: !!OWN });
  shareLock(lock, app.getPath("userData"), !!OWN);
  const menu = Menu.getApplicationMenu();
  let hidden: BrowserWindow[] = [], was = false;
  const apply = () => {
    if (lock.locked === was) return;
    was = lock.locked;
    Menu.setApplicationMenu(was ? null : menu);
    if (was) {
      if (!DEV_URL) for (const w of BrowserWindow.getAllWindows()) w.webContents.closeDevTools();
      hidden = BrowserWindow.getAllWindows().filter(w => w !== win && w.isVisible());
      for (const w of hidden) w.hide();
    } else {
      for (const w of hidden) if (!w.isDestroyed()) w.showInactive();
      hidden = [];
    }
  };
  lock.on("changed", apply);
  apply();
  // Reset is for a forgotten PIN, and must not be a way in to what was open:
  // the programs end, and the page starts again with nothing from before.
  lock.on("reset", () => {
    sessions.killAll();
    sessions.lost.clear();
    sessions.dead.clear();
    unsaved.rows = unsaved.queries = 0;
    for (const w of BrowserWindow.getAllWindows()) if (w !== win) w.destroy();
    hidden = [];
    win?.webContents.reload();
  });
  // Any key, click or movement in a window of ours counts as use.
  const watch = (wc: WebContents) => wc.on("input-event", () => lock.touch());
  for (const w of BrowserWindow.getAllWindows()) watch(w.webContents);
  app.on("web-contents-created", (_e, wc) => watch(wc));
  setInterval(() => lock.tick(), LOCK_CHECK_MS).unref();
  return lock;
}

function startNetwork(lock: Lock): void {
  // A checkout has a group of its own, as its settings are its own too.
  sessions.limits = new Limits({ slice: app.isPackaged ? "owlshell" : "owlshelldev", limits: store.load().limits });
  // Two with one identity would fight over the relay, so only the main one is on it.
  const settings = OWN ? { ...store.load(), localOnly: true, allowIncoming: false } : store.load();
  net = new Network({ sessions, dir: app.getPath("userData"), settings });
  const secrets = new Secrets({ file: path.join(app.getPath("userData"), "secrets.json"), safeStorage, lock, own: !!OWN });
  const queries = new Queries(new Secrets({ file: path.join(app.getPath("userData"), "queries.json"), safeStorage, lock, own: !!OWN }));
  lock.secrets = secrets;
  lock.more = [queries.vault];
  askpass = new Askpass(secrets);
  wire(OWN ? mainOnly(ipcMain) : ipcMain, { lock, secrets, queries, agentDir: path.join(OWN ? ownFolder() : app.getPath("userData"), "owl-db"), tabsDir: path.join(OWN ? ownFolder() : app.getPath("userData"), "owl-tabs"), askpass, unsaved, openDiff: openDiffWindow, diffJobs, sessions, net, send, store,
                  sandboxAvailable: SANDBOX_OK });
  net.start();
}

// Windows shows no notification for an app without an identity.
if (process.platform === "win32") app.setAppUserModelId("owlshell");

app.whenReady().then(() => {
  sweep();
  if (OWN && !findById(store.load().groups, OWN)) {
    dialog.showErrorBox("OwlShell", "This group is gone, so it has no window.");
    return app.quit();
  }
  createWindow();
  lock = startLock();
  startNetwork(lock);
  quitWhenTold();          // only now: Electron puts its own handlers in first
});
app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
app.on("window-all-closed", () => { net?.stop(); sessions.killAll(); app.quit(); });
// Not before-quit: that comes ahead of the question, and would end the shells
// whatever the answer.
app.on("will-quit", () => { net?.stop(); sessions.killAll(); askpass?.stop(); });
