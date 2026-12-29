// Processes of our own, for work that must not leak into the main one or take it
// down: a database connection, and the files of a server. This has both ends.
import type { UtilityProcess } from "electron";

export interface Child<In, Out> {
  send(m: In): void;
  kill(): void;
  onMessage(on: (m: Out) => void): void;
  onExit(on: () => void): void;
}
export type Spawn<In, Out> = () => Promise<Child<In, Out>>;

// Without your PG* settings, which a database driver would read behind our back.
export const cleanEnv = (): Record<string, string> =>
  Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !e[0].startsWith("PG")));

export const utility = <In, Out>(file: string, serviceName: string): Spawn<In, Out> => async () => {
  const { utilityProcess } = await import("electron");       // here, so that the rest can be tested without it
  const p: UtilityProcess = utilityProcess.fork(file, [], { serviceName, stdio: "ignore", env: cleanEnv() });
  return { send: m => p.postMessage(m), kill: () => { p.kill(); },
           onMessage: on => { p.on("message", on); }, onExit: on => { p.once("exit", on); } };
};

// ---- inside one ------------------------------------------------------------
// Electron's way to the parent, or Node's when a test started this.
export function parent<In, Out>(): { say: (m: Out) => void; hear: (on: (m: In) => void) => void } {
  const port = process.parentPort;
  return {
    say: m => { if (port) port.postMessage(m); else process.send?.(m); },
    hear: on => {
      if (port) return void port.on("message", e => on(e.data as In));
      process.on("message", m => on(m as In));
      process.on("disconnect", () => process.exit());
    },
  };
}
