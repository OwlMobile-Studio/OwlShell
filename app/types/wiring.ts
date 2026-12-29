// Electron's two ends of the bridge, taking only the messages in ipc.ts.
import type { IpcMainEvent, IpcMainInvokeEvent } from "electron";
import type { Answer, Asks, Events, Tells } from "./ipc.ts";

// In main: what answers, what listens, and what speaks.
export interface MainIpc {
  handle<C extends keyof Asks>(channel: C,
    fn: (e: IpcMainInvokeEvent, ...args: Parameters<Asks[C]>) => ReturnType<Asks[C]> | Promise<ReturnType<Asks[C]>>): void;
  on<C extends keyof Tells>(channel: C, fn: (e: IpcMainEvent, ...args: Parameters<Tells[C]>) => void): void;
}
export type Send = <C extends keyof Events>(channel: C, ...args: Parameters<Events[C]>) => void;

// In preload.js.
export interface WindowIpc {
  invoke<C extends keyof Asks>(channel: C, ...args: Parameters<Asks[C]>): Promise<Answer<C>>;
  send<C extends keyof Tells>(channel: C, ...args: Parameters<Tells[C]>): void;
}
export type Listen = <C extends keyof Events>(channel: C, cb: (...args: Parameters<Events[C]>) => void) => void;
