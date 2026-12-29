// The master PIN. See lock.ts. The PIN comes in and never goes back.
import type { LockStatus } from "../types/ipc.ts";
import type { Context } from "./context.ts";

export function wireLock({ ipcMain, lock, send, store }: Context): void {
  // The look is not a secret, and the lock screen should be in it.
  const lockStatus = (): LockStatus => ({ ...lock.status(), theme: store.load().theme, accent: store.load().accent });
  lock.on("changed", () => send("lock:changed", lockStatus()));
  ipcMain.handle("lock:status", lockStatus);
  ipcMain.handle("lock:unlock", (_e, pin) => lock.unlock(pin));
  ipcMain.handle("lock:reset", () => lock.reset());
  ipcMain.handle("lock:enable", (_e, pin, kind) => lock.enable(pin, kind));
  ipcMain.handle("lock:change", (_e, current, pin, kind) => lock.change(current, pin, kind));
  ipcMain.handle("lock:disable", (_e, current) => lock.disable(current));
  ipcMain.handle("lock:idle", (_e, minutes) => lock.setIdle(minutes));
  ipcMain.on("lock:now", () => lock.lockNow());
}
