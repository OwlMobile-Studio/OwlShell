// A group in a window of its own is a second OwlShell: a process that shows only
// that group and starts with nothing open. What the two have in common is the
// folder with the settings, and only the main one writes to it. This one reads,
// and what is changed in it is gone when it closes. See docs/workspace.md.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { IpcMain } from "electron";
import type { Lock } from "./lock.ts";
import type { Asks, Tells } from "./types/ipc.ts";

const given = (name: string): string | null => app.commandLine.getSwitchValue(name) || null;
export const OWN = given("group-window");          // the id of its group, or null in the main one
export const DATA = given("owl-data");             // the folder with the settings, as the main one has it

export function openOwn(id: string): Promise<void> {
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--group-window=${id}`, `--owl-data=${app.getPath("userData")}`,
                ...(app.commandLine.hasSwitch("no-sandbox") ? ["--no-sandbox"] : []),
                ...["ozone-platform"].filter(given).map(n => `--${n}=${given(n)}`)];
  // On its own from here: it stays when this one is closed.
  const p = spawn(process.execPath, args, { detached: true, stdio: "ignore" });
  p.unref();
  return new Promise((ok, no) => { p.once("spawn", ok); p.once("error", no); });
}

// ---- its own folder ------------------------------------------------------
// Chromium's files, and what an agent is told: neither can be shared by two that
// run. Named by the process, so that one whose process is gone can be removed.
const windows = () => path.join(app.getPath("userData"), "windows");
export const ownFolder = (): string => path.join(windows(), String(process.pid));
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return e instanceof Error && "code" in e && e.code === "EPERM"; } };
export function sweep(dir = windows()): void {
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return; }      // there never was one
  for (const n of names) {
    if (!/^\d+$/.test(n) || runs(Number(n))) continue;
    try { fs.rmSync(path.join(dir, n), { recursive: true, force: true }); } catch { /* the next time */ }
  }
}

// ---- what only the main one does -------------------------------------------
const ELSEWHERE = "This can only be changed in the main window.";
const MAIN_ONLY = new Set<keyof Asks | keyof Tells>([
  "lock:enable", "lock:change", "lock:disable", "lock:idle", "lock:reset",
  "databases:save", "databases:forget", "databases:remove", "servers:save", "servers:forget", "servers:remove",
  "remote:pair", "remote:open", "remote:unpair", "remote:localOnly", "remote:allowIncoming", "remote:setRelay",
]);
export type Ipc = Pick<IpcMain, "handle" | "on">;
export const mainOnly = (ipc: Ipc): Ipc => {
  const no = (channel: string) => (MAIN_ONLY as ReadonlySet<string>).has(channel);
  return {
    handle: (channel, fn) => ipc.handle(channel, no(channel) ? () => ({ error: ELSEWHERE }) : fn),
    on: (channel, fn) => { if (!no(channel)) ipc.on(channel, fn); return ipc as IpcMain; },
  };
};

// ---- the lock ------------------------------------------------------------
// Locking one locks them all. Each is opened by itself, and each goes by its own
// time without use, or one that nobody looks at would lock the one you are in.
const LOOK_MS = 1000;
export function shareLock(lock: Lock, dir: string, own: boolean, every = LOOK_MS): () => void {
  const file = path.join(dir, "lock-now");
  const at = (f: string) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  let asked = at(file), kept = at(lock.file);
  lock.on("asked", () => {
    try { fs.writeFileSync(file, "", { mode: 0o600 }); fs.utimesSync(file, new Date(), new Date()); asked = at(file); }
    catch (e) { console.error("could not lock the other windows:", e instanceof Error ? e.message : e); }
  });
  const timer = setInterval(() => {
    const now = at(file), then = at(lock.file);
    if (own && then !== kept) lock.again();          // the PIN was set, changed or taken away
    kept = then;
    if (now !== asked) { asked = now; lock.lock(); }
  }, every);
  timer.unref();
  return () => clearInterval(timer);
}
