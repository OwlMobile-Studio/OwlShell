// Which OwlShell this is. The installed one and the one run from a checkout
// are used side by side, so nothing on disk is shared: working on the app must
// not be able to damage the settings of the terminal in daily use.
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { DATA, OWN, ownFolder } from "./ownwindow.ts";

const DEV = !app.isPackaged;
export const TITLE = DEV ? "OwlShell (dev)" : "OwlShell";

export function claim(): boolean {
  if (OWN && DATA) {
    app.setPath("userData", DATA);
    app.setPath("sessionData", ownFolder());
    named();
    return true;                     // beside the main one, whose settings it only reads
  }
  const base = app.getPath("appData");
  const daily = path.join(base, "owlshell");
  // Something that chose a folder of its own before loading us keeps it.
  const chosen = app.getPath("userData");
  const ours = [app.getName(), "owlshell", "OwlShell", "Electron"].some(n => chosen === path.join(base, n));
  if (ours) {
    const dir = DEV ? path.join(base, "owlshell-dev") : daily;
    // The first time, a checkout starts from the settings in daily use. Only
    // those: a device identity belongs to one running app, and two answering
    // to the same key would fight over the relay.
    if (DEV && !fs.existsSync(dir)) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(daily, "settings.json"), "utf8")) as object;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "settings.json"),
          JSON.stringify({ ...s, localOnly: true, allowIncoming: false }, null, 2));
      } catch { /* nothing to start from */ }
    }
    app.setPath("userData", dir);
  }
  named();
  // Two of the same kind would overwrite each other's settings.
  return app.requestSingleInstanceLock();
}

// What the desktop matches a window to its launcher by. The name for the
// installed one is in package.json, and must be that of its .desktop file.
function named(): void {
  if (DEV && process.platform === "linux") app.setDesktopName?.("owlshell-dev.desktop");
}
