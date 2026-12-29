// Paired devices. Pins, names and session ids cross this line; never a key.
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

export function wireRemote({ ipcMain, net, send, store }: Context): void {
  const persist = () => store.save({
    localOnly: net.settings.localOnly, allowIncoming: net.settings.allowIncoming,
  });

  net.on("changed", () => send("remote:changed", net.describe()));
  net.on("data", (pin, sid, text) => send("remote:data", pin, sid, text));
  net.on("state", (pin, sid, state) => send("remote:state", pin, sid, state));
  net.on("closed", (pin, sid) => send("remote:closed", pin, sid));

  ipcMain.handle("remote:describe", () => net.describe());
  // A mistyped pin is not a crash.
  ipcMain.handle("remote:pair", attempt((pin, name) => { net.pair(pin, name); return { ok: true }; }));
  ipcMain.on("remote:unpair", (_e, pin) => net.unpair(pin));
  ipcMain.on("remote:localOnly", (_e, v) => { net.setLocalOnly(v); persist(); });
  ipcMain.on("remote:setRelay", (_e, host, port) => {
    net.setRelay(host, port);
    store.save({ relay: net.settings.relay });
  });
  ipcMain.on("remote:allowIncoming", (_e, v) => { net.setAllowIncoming(v); persist(); });
  ipcMain.handle("remote:open", attempt((pin, opts) => net.openRemote(pin, opts)));
  ipcMain.on("remote:write", (_e, pin, sid, d) => { try { net.writeRemote(pin, sid, d); } catch {} });
  ipcMain.on("remote:resize", (_e, pin, sid, c, r) => { try { net.resizeRemote(pin, sid, c, r); } catch {} });
  ipcMain.on("remote:interrupt", (_e, pin, sid) => { try { net.interruptRemote(pin, sid); } catch {} });
  ipcMain.on("remote:close", (_e, pin, sid) => { try { net.closeRemote(pin, sid); } catch {} });
  ipcMain.handle("remote:stat", async (_e, pin, sid, p) => {
    try { return await net.statRemote(pin, sid, p); }
    catch { return { exists: false }; }
  });
  ipcMain.handle("remote:preview", attempt((pin, sid, p, width) => net.previewRemote(pin, sid, p, width)));
}
