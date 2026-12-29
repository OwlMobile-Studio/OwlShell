// The same processes as in the app, started by Node and not by Electron. Bytes go
// between them as bytes, as they do there.
import { fork } from "node:child_process";
import { cleanEnv, type Spawn } from "../../app/child.ts";

export const pids: number[] = [];
export const forked = <In, Out>(file: string): Spawn<In, Out> => async () => {
  const p = fork(file, { stdio: ["ignore", "ignore", "ignore", "ipc"], env: cleanEnv(), serialization: "advanced" });
  pids.push(p.pid!);
  p.on("error", () => {});
  return { send: m => { if (p.connected) p.send(m as object); }, kill: () => { p.kill(); },
           onMessage: on => { p.on("message", m => on(m as Out)); }, onExit: on => { p.once("exit", () => on()); } };
};
export const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
