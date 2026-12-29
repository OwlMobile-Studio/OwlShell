// Opening a diff in a window of its own.
//
// This lives apart from start.ts so the tests drive the same code the app
// does. When it was duplicated in the harness, a crash on closing the window
// was fixed in the copy and left in the app.
import path from "node:path";
import { BrowserWindow } from "electron";
import type { DiffPayload } from "./types/ipc.ts";

export function createDiffWindow(job: DiffPayload, jobs: Map<number, DiffPayload>,
    opts: { show?: boolean; offscreen?: boolean; devUrl?: string } = {}): BrowserWindow {
  const w = new BrowserWindow({
    width: 1180, height: 820, minWidth: 620, minHeight: 360,
    title: job.label || "Diff",
    backgroundColor: "#171613",
    autoHideMenuBar: true,
    show: opts.show !== false,
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: !!opts.offscreen,
    },
  });

  // The id has to be read now. By the time "closed" fires the webContents is
  // destroyed, and touching it there throws in the main process, which
  // Electron puts on screen as a crash dialog over the whole app.
  const id = w.webContents.id;
  jobs.set(id, job);
  w.on("closed", () => jobs.delete(id));

  const page = path.join(import.meta.dirname, "renderer", "dist", "diff.html");
  if (opts.devUrl) w.loadURL(opts.devUrl.replace(/\/?$/, "/") + "diff.html");
  else w.loadFile(page);
  return w;
}
