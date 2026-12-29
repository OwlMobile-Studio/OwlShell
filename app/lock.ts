// The master PIN: an optional lock on OwlShell itself. See docs/app-lock.md.
//
// Called `lock` everywhere, never `pin`: there, a pin is already the
// fingerprint of a paired device.
//
// The PIN is never stored. scrypt turns it into a key, and that key only wraps
// another, random one, which is what saved passwords are encrypted with.
// So changing the PIN rewrites one small file and never touches a password,
// and there is no point in between at which a crash could lose one.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { codeOf, messageOf } from "./errors.ts";
import type { IpcMain } from "electron";
import type { Asks, Done, LockKind, LockStatus, Tells } from "./types/ipc.ts";
import type { MainIpc } from "./types/wiring.ts";
import type { Secrets } from "./secrets.ts";

const KINDS: readonly unknown[] = ["digits", "any"];
const IDLE: readonly unknown[] = [0, 5, 15, 60];           // minutes; 0 is never
const MIN = 6, MAX_DIGITS = 12, MAX_ANY = 128;
const FREE = 5;                        // wrong ones before a wait
const FIRST_WAIT = 30_000, MAX_WAIT = 15 * 60_000;
// 128 MB and a third of a second or so for each guess.
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 2 ** 20 };

export const LOCKED = "OwlShell is locked.";
const WRONG = { digits: "That is not the PIN.", any: "That is not the password." };

// The same characters whichever keyboard they were typed on: an é can be one
// character or two.
const same = (text: string) => text.normalize("NFC");

// Why this cannot be the new one, or null.
export function problem(pin: unknown, kind: unknown): string | null {
  if (!KINDS.includes(kind)) return "Choose digits or any characters.";
  if (typeof pin !== "string") return "Type a PIN.";
  const n = [...same(pin)].length;
  if (kind === "digits") {
    return /^[0-9]+$/.test(pin) && n >= MIN && n <= MAX_DIGITS ? null : `A PIN is ${MIN} to ${MAX_DIGITS} digits.`;
  }
  if (/[\u0000-\u001f\u007f]/.test(pin)) return "It has a character that cannot be typed.";
  return n >= MIN && n <= MAX_ANY ? null : `A password is ${MIN} to ${MAX_ANY} characters.`;
}

const derive = (pin: string, salt: Buffer) => new Promise<Buffer>((ok, no) =>
  crypto.scrypt(same(pin), salt, 32, COST, (err, key) => (err ? no(err) : ok(key))));

// AES-256-GCM. `about` is not secret, but it has to be the same to open it.
export function seal(key: Buffer, plain: string | Buffer, about: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(about));
  const body = Buffer.concat([typeof plain === "string" ? c.update(plain, "utf8") : c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
export function unseal(key: Buffer, sealed: string, about: string): Buffer {
  const b = Buffer.from(sealed, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(about)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

export const waitAfter = (fails: number): number => (fails < FREE ? 0 : Math.min(MAX_WAIT, FIRST_WAIT * 2 ** (fails - FREE)));

// The file: what opens it, and how often that went wrong.
interface Wrapped { v: 1; kind: LockKind; salt: string; wrapped: string }
interface Kept extends Wrapped { idle: number; fails: number; until: number; damaged?: undefined }
type Damaged = { damaged: true } & { [K in Exclude<keyof Kept, "damaged">]?: undefined };

const DAMAGED = "The lock's file is damaged, so no PIN can open it.";

export class Lock extends EventEmitter<{ changed: [status: Omit<LockStatus, "theme" | "accent">]; reset: []; asked: [] }> {
  file: string;
  now: () => number;
  key: Buffer | null = null;         // only there while unlocked
  secrets: Secrets | null = null;
  more: Secrets[] = [];              // other files that the key is for
  queue: Promise<unknown> = Promise.resolve();
  saved: Kept | Damaged | null;
  locked: boolean;
  used: number;
  own: boolean;                      // in a group's own window, see ownwindow.ts

  constructor({ file, now = Date.now, own = false }: { file: string; now?: () => number; own?: boolean }) {
    super();
    this.own = own;
    this.file = file;
    this.now = now;
    this.saved = this.#read();
    this.locked = this.enabled;            // asked for on every start
    this.used = now();
  }

  // ---- what is on disk ---------------------------------------------------
  #read(): Kept | Damaged | null {
    let text: string;
    try { text = fs.readFileSync(this.file, "utf8"); }
    catch (err) { return codeOf(err) === "ENOENT" ? null : { damaged: true }; }
    try {
      const s = JSON.parse(text);
      if (s.v !== 1 || !KINDS.includes(s.kind) || typeof s.salt !== "string" || typeof s.wrapped !== "string") throw new Error();
      return { ...s, idle: IDLE.includes(s.idle) ? s.idle : 0, fails: Number(s.fails) || 0, until: Number(s.until) || 0 };
    } catch { return { damaged: true }; }   // not a way in: only Reset is left
  }
  #write(next: Kept): void {
    // Only wrong tries are written there. A file that is gone was removed by the
    // main window, and must not come back.
    if (this.own && !fs.existsSync(this.file)) { this.saved = next; return; }
    const tmp = `${this.file}.new`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flush: true });
    fs.renameSync(tmp, this.file);
    this.saved = next;
  }

  get enabled(): boolean { return !!this.saved; }

  // For the renderer, and all it ever learns.
  status(): Omit<LockStatus, "theme" | "accent"> {
    const s = this.saved;
    return { on: !!s, locked: this.locked, kind: s?.kind || "digits", idle: s?.idle || 0,
             wait: this.#wait(), damaged: !!s?.damaged };
  }
  #changed() { this.emit("changed", this.status()); }

  // Never longer than the longest wait there is, or a clock that was once set
  // wrong could keep its owner out for years.
  #wait(): number {
    const left = (this.saved?.until || 0) - this.now();
    return left > 0 ? Math.min(left, waitAfter(this.saved?.fails ?? 0)) : 0;
  }

  // One at a time: guesses sent together must not all count as the first.
  #next(fn: () => Promise<{ ok: true }>): Promise<Done> {
    const run: Promise<Done> = this.queue.then(fn).catch((err: unknown) => ({ error: messageOf(err) }));
    this.queue = run;
    return run;
  }

  // What another window wrote in the meantime, such as wrong tries.
  #fresh(): void {
    const s = this.#read();
    if (s && !s.damaged) this.saved = s;
  }

  // The random key, for the right PIN. Throws for a wrong one.
  async #open(pin: unknown): Promise<Buffer> {
    this.#fresh();
    const s = this.saved;
    if (!s) throw new Error("The lock is off.");
    if (s.damaged) throw new Error(DAMAGED);
    if (this.#wait()) throw new Error("Too many wrong tries. Wait before the next one.");
    if (typeof pin !== "string" || !pin || pin.length > MAX_ANY * 4) throw new Error(WRONG[s.kind]);
    // Counted before it is checked, so that ending the app halfway through
    // does not make a guess free.
    const fails = s.fails + 1;
    this.#write({ ...s, fails, until: waitAfter(fails) ? this.now() + waitAfter(fails) : 0 });
    const by = await derive(pin, Buffer.from(s.salt, "base64"));
    let key: Buffer;
    try { key = unseal(by, s.wrapped, "owlshell lock"); }
    catch { this.#changed(); throw new Error(WRONG[s.kind]); }
    finally { by.fill(0); }
    this.#write({ ...this.#kept(), fails: 0, until: 0 });
    return key;
  }

  // Asked for only where a PIN was just right, or the lock is open.
  #kept(): Kept {
    this.#fresh();
    if (!this.saved || this.saved.damaged) throw new Error(DAMAGED);
    return this.saved;
  }

  async #wrap(key: Buffer, pin: string, kind: LockKind): Promise<Wrapped> {
    const salt = crypto.randomBytes(16);
    const by = await derive(pin, salt);
    try { return { v: 1, kind, salt: salt.toString("base64"), wrapped: seal(by, key, "owlshell lock") }; }
    finally { by.fill(0); }
  }

  #files(): Secrets[] { return [...(this.secrets ? [this.secrets] : []), ...this.more]; }
  #drop() { this.key?.fill(0); this.key = null; }

  // Passwords saved before the lock, or left by a crash halfway through.
  async #sealSaved() {
    for (const s of this.#files()) {
      try { await s.convert(this.key); }
      catch (err) { console.error("could not lock what is saved yet:", messageOf(err)); }
    }
  }

  // ---- what can be asked of it -------------------------------------------
  enable(pin: string, kind: LockKind): Promise<Done> {
    return this.#next(async () => {
      if (this.enabled) throw new Error("The lock is already on.");
      const bad = problem(pin, kind);
      if (bad) throw new Error(bad);
      const key = crypto.randomBytes(32);
      this.#write({ ...await this.#wrap(key, pin, kind), idle: 0, fails: 0, until: 0 });
      this.key = key;
      this.used = this.now();
      await this.#sealSaved();
      this.#changed();
      return { ok: true };
    });
  }

  change(current: string, pin: string, kind: LockKind): Promise<Done> {
    return this.#next(async () => {
      const bad = problem(pin, kind);
      if (bad) throw new Error(bad);
      const key = await this.#open(current);
      try { this.#write({ ...this.#kept(), ...await this.#wrap(key, pin, kind) }); }
      finally { key.fill(0); }
      this.#changed();
      return { ok: true };
    });
  }

  disable(current: string): Promise<Done> {
    return this.#next(async () => {
      const key = await this.#open(current);
      const off = () => {
        fs.rmSync(this.file, { force: true });
        this.saved = null;
        this.locked = false;
        this.#drop();
      };
      // Passwords first: until every one of them is readable without this key,
      // the key has to stay.
      // A file that is out already when the next one cannot be is put back in on
      // the next unlock.
      const files = this.#files(), last = files.pop();
      try {
        for (const s of files) await s.convert(null, key);
        await (last ? last.convert(null, key, off) : off());
      }
      finally { key.fill(0); }
      this.#changed();
      return { ok: true };
    });
  }

  unlock(pin: string): Promise<Done> {
    return this.#next(async () => {
      if (!this.locked) return { ok: true };
      this.key = await this.#open(pin);
      this.locked = false;
      this.used = this.now();
      await this.#sealSaved();
      this.#changed();
      return { ok: true };
    });
  }

  lock(): void {
    if (!this.enabled || this.locked) return;
    this.locked = true;
    this.#drop();
    this.#changed();
  }

  // Asked for by you, and so for every window.
  lockNow(): void { this.lock(); if (this.enabled) this.emit("asked"); }

  // For a group's own window: the main one has set, changed or removed the PIN.
  // While this one is locked a file that is gone opens nothing: it may have been
  // a PIN that was forgotten, and that is no way in.
  again(): void {
    const s = this.#read();
    if (!s && this.locked) return;
    this.saved = s;
    this.#changed();
  }

  // The PIN was forgotten. What it encrypted goes, because nothing can open it
  // again. main ends every running program too, on "reset": otherwise this
  // would be a way past the lock to whatever was open behind it.
  reset(): Promise<Done> {
    return this.#next(async () => {
      if (!this.locked) throw new Error("OwlShell is not locked.");
      for (const s of this.#files()) s.clear();
      fs.rmSync(this.file, { force: true });
      this.saved = null;
      this.#drop();
      this.emit("reset");
      this.locked = false;
      this.#changed();
      return { ok: true };
    });
  }

  setIdle(minutes: number): Promise<Done> {
    return this.#next(async () => {
      if (!this.enabled || !IDLE.includes(minutes)) throw new Error("That is not a choice.");
      this.#write({ ...this.#kept(), idle: minutes });
      this.touch();
      this.#changed();
      return { ok: true };
    });
  }

  // ---- time without use --------------------------------------------------
  touch(): void { this.used = this.now(); }
  // The clock on the wall, so time spent suspended counts.
  tick(): void {
    const { saved } = this;
    if (saved?.idle && !this.locked && this.now() - this.used >= saved.idle * 60_000) this.lock();
  }

  // Stands in front of every request the renderer can make. Closed unless
  // named in `open`, so a request added later is refused without anyone having
  // to remember the lock.
  guard(ipcMain: Pick<IpcMain, "handle" | "on">, open: ReadonlySet<string>): MainIpc {
    const refused = () => this.locked && { error: LOCKED, locked: true };
    return {
      handle: (channel, fn) => ipcMain.handle(channel, (e, ...args) =>
        (!open.has(channel) && refused()) || fn(e, ...args as Parameters<Asks[typeof channel]>)),
      on: (channel, fn) => {
        ipcMain.on(channel, (e, ...args) => {
          if (open.has(channel) || !this.locked) fn(e, ...args as Parameters<Tells[typeof channel]>);
        });
      },
    };
  }
}
