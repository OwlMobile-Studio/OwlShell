// The app's end of a connection's process. See worker.ts for the other.
import path from "node:path";
import { utility, type Child, type Spawn } from "../child.ts";
import type { Product } from "../types/ipc.ts";
import type { Ask, OfDocs, Wide, Failure, FromWorker, Order, Said, ToWorker } from "./link.ts";

export const WORKER = path.join(import.meta.dirname, "worker.ts");
const POLITE_MS = 3000;              // to stop what is running, and say goodbye to the server

export type DbChild = Child<ToWorker, FromWorker>;
export type DbSpawn = Spawn<ToWorker, FromWorker>;
export const start: DbSpawn = utility(WORKER, "OwlShell database");

export interface Open { product: Product; version: string; copyOf?: string; close(): void; ask(db: string | null, a: Ask | Wide | OfDocs): Promise<unknown> }
// What the database said to a question, for the window to show.
export class Refusal extends Error {
  said: Said;
  constructor(said: Said) { super(said.error); this.said = said; }
}
export const GONE = { error: "The connection was closed." };
export type Outcome = { link: Open } | { failed: Failure };

// Tells it to connect, and answers once. Whatever the outcome but an open
// connection, the process is gone; with one, it goes when that does.
export function connect(child: DbChild, order: Order, timeout: number, port: number, onLost: () => void): Promise<Outcome> {
  return new Promise(resolve => {
    let state: "opening" | "open" | "over" = "opening";
    const fail = (failed: Failure) => { state = "over"; clearTimeout(timer); child.kill(); resolve({ failed }); };
    const waits = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
    let next = 0;
    const drop = () => { for (const w of waits.values()) w.no(new Refusal(GONE)); waits.clear(); };
    const lost = () => { state = "over"; child.kill(); drop(); onLost(); };
    const timer = setTimeout(() => fail({ said: { error: `${order.to.cluster ? `The cluster at ${order.to.host}` : `${order.to.host}, port ${port}`} did not answer in time${order.ssh ? `, through ${order.ssh.login.name}` : ""}.` } }), timeout);
    child.onExit(() => {
      if (state === "opening") fail({ said: { error: "Could not connect.", detail: "The process of this connection ended by itself." } });
      else if (state === "open") lost();
    });
    child.onMessage(m => {
      if (state === "over") return;
      if ("n" in m) {
        const w = waits.get(m.n);
        waits.delete(m.n);
        return "said" in m ? w?.no(new Refusal(m.said)) : w?.ok(m.value);
      }
      if ("lost" in m) return state === "open" ? lost() : undefined;
      if ("failed" in m) return fail(m.failed);
      state = "open";
      clearTimeout(timer);
      resolve({ link: { ...m.connected, close: () => {
        if (state !== "open") return;
        state = "over";
        drop();
        child.send({ close: true });
        setTimeout(() => child.kill(), POLITE_MS).unref();
      }, ask: (db, a) => new Promise((ok, no) => {
        if (state !== "open") return no(new Refusal(GONE));
        waits.set(++next, { ok, no });
        child.send({ n: next, db, ask: a });
      }) } });
    });
    child.send({ connect: order });
  });
}
