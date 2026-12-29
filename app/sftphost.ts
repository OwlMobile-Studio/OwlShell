// Files on servers, as the rest of the app sees them. Each server's connection
// runs in a process of its own, sftpworker.ts, started when its files are first
// wanted and gone with the connection, after five idle minutes at the latest.
// What is saved for the server is looked up here, and handed over at the start.
import path from "node:path";
import { utility, type Child, type Spawn } from "./child.ts";
import type { Sftp } from "./sftp.ts";
import type { SignIn } from "./sshclient.ts";

// A method of Sftp without the server's id, which each process has only one of.
type Rest<F> = F extends (id: string, ...a: infer A) => unknown ? A : never;
type Simple = "list" | "read" | "preview" | "write" | "stat" | "create" | "rename" | "remove";
export type Progress = { job: number; done: number; total: number };
type Asked = { [K in Simple]: { ask: K; args: Rest<Sftp[K]> } }[Simple]
  | { ask: "download" | "upload" | "uploadTree"; args: [job: number, from: string, to: string, fresh?: boolean] };
export type ToFiles = { signIn: SignIn; idle?: number } | { cancel: number } | ({ n: number } & Asked);
export type FromFiles = { n: number; value: unknown } | { n: number; error: string; code?: unknown } | { progress: Progress } | { closed: true };
export const WORKER = path.join(import.meta.dirname, "sftpworker.ts");

const GONE = "The connection to the server was closed.";

interface Wait { ok: (v: unknown) => void; no: (e: Error) => void }
class Files {
  child: Child<ToFiles, FromFiles>;
  waits = new Map<number, Wait>();
  progress = new Map<number, (p: Progress) => void>();    // by job
  next = 0;
  over = false;                      // no more work for it: it goes when it is done
  constructor(child: Child<ToFiles, FromFiles>, onOver: () => void) {
    this.child = child;
    child.onExit(() => { this.over = true; onOver(); this.#drop(GONE); });
    child.onMessage(m => {
      if ("progress" in m) return this.progress.get(m.progress.job)?.(m.progress);
      if ("closed" in m) { this.over = true; onOver(); return this.#endIfDone(); }
      const wait = this.waits.get(m.n);
      this.waits.delete(m.n);
      if ("error" in m) wait?.no(Object.assign(new Error(m.error), m.code === undefined ? {} : { code: m.code }));
      else wait?.ok(m.value);
      this.#endIfDone();
    });
  }
  ask(what: Asked): Promise<unknown> {
    if (this.over) return Promise.reject(new Error(GONE));
    const n = ++this.next;
    return new Promise((ok, no) => { this.waits.set(n, { ok, no }); this.child.send({ n, ...what }); });
  }
  #endIfDone() { if (this.over && !this.waits.size) this.child.kill(); }
  #drop(why: string) { for (const w of this.waits.values()) w.no(new Error(why)); this.waits.clear(); }
  stop() { this.over = true; this.child.kill(); this.#drop(GONE); }
}

interface Options {
  signIn: (id: string) => Promise<SignIn>;
  spawn?: Spawn<ToFiles, FromFiles>;
  idle?: number;
}
type Done<K extends "download" | "upload" | "uploadTree" | Simple> = ReturnType<Sftp[K]>;

export class SftpHost {
  o: Options;
  live = new Map<string, Promise<Files>>();
  jobs = new Map<number, Files>();
  constructor(o: Options) { this.o = o; }

  // Two calls racing to start one must not start two.
  #files(id: string): Promise<Files> {
    const have = this.live.get(id);
    if (have) return have;
    const now = () => this.live.get(id) === mine;
    const mine: Promise<Files> = this.#start(id, now, () => { if (now()) this.live.delete(id); });
    this.live.set(id, mine);
    mine.catch(() => { if (now()) this.live.delete(id); });
    return mine;
  }
  async #start(id: string, wanted: () => boolean, onOver: () => void): Promise<Files> {
    const signIn = await this.o.signIn(id);
    const f = new Files(await (this.o.spawn || utility<ToFiles, FromFiles>(WORKER, "OwlShell server files"))(), onOver);
    if (!wanted()) { f.stop(); throw new Error(GONE); }          // closed while it was starting
    f.child.send({ signIn, idle: this.o.idle });
    return f;
  }
  async #ask<K extends Simple>(id: string, ask: K, ...args: Rest<Sftp[K]>): Promise<Awaited<Done<K>>> {
    return await (await this.#files(id)).ask({ ask, args } as Asked) as Awaited<Done<K>>;
  }
  async #carry(ask: "download" | "upload" | "uploadTree", job: number, id: string, from: string, to: string, on?: (p: Progress) => void, fresh?: boolean): Promise<Awaited<Done<"upload">>> {
    const f = await this.#files(id);
    this.jobs.set(job, f);
    if (on) f.progress.set(job, on);
    try { return await f.ask({ ask, args: [job, from, to, fresh] }) as Awaited<Done<"upload">>; }
    finally { this.jobs.delete(job); f.progress.delete(job); }
  }

  list(id: string, dir: string) { return this.#ask(id, "list", dir); }
  read(id: string, p: string) { return this.#ask(id, "read", p); }
  preview(id: string, p: string) { return this.#ask(id, "preview", p); }
  write(id: string, p: string, text: string, mtime?: number | null) { return this.#ask(id, "write", p, text, mtime); }
  stat(id: string, p: string) { return this.#ask(id, "stat", p); }
  create(id: string, dir: string, name: string) { return this.#ask(id, "create", dir, name); }
  rename(id: string, p: string, name: string) { return this.#ask(id, "rename", p, name); }
  remove(id: string, p: string) { return this.#ask(id, "remove", p); }
  download(job: number, id: string, remote: string, into: string, on?: (p: Progress) => void, fresh?: boolean) { return this.#carry("download", job, id, remote, into, on, fresh); }
  upload(job: number, id: string, local: string, dir: string, on?: (p: Progress) => void) { return this.#carry("upload", job, id, local, dir, on); }
  uploadTree(job: number, id: string, local: string, dir: string, on?: (p: Progress) => void) { return this.#carry("uploadTree", job, id, local, dir, on); }

  // Whoever started it may stop it. One that has finished is not an error.
  cancel(job: number): { ok: true; stopped: boolean } {
    const f = this.jobs.get(job);
    f?.child.send({ cancel: job });
    return { ok: true, stopped: !!f };
  }

  close(id: string): void {
    const f = this.live.get(id);
    this.live.delete(id);
    f?.then(x => x.stop()).catch(() => { /* it never started */ });
  }
  closeAll(): void { for (const id of [...this.live.keys()]) this.close(id); }
}
