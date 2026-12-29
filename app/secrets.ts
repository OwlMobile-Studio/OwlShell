// Passwords and passphrases for servers and databases, encrypted by the system's keyring and
// kept on this device only, in a file apart from the settings.
//
// With a master PIN each one is encrypted a second time, inside the keyring's
// encryption, by a key that is only there while OwlShell is unlocked. Such an
// entry is marked `locked`. See lock.ts.
import fs from "node:fs";
import path from "node:path";
import type { SafeStorage } from "electron";
import { seal, unseal } from "./lock.ts";

const NO_KEYRING = "This computer has no keyring that OwlShell can use, so nothing is saved.";
const OWN_WINDOW = "Only the main window saves passwords.";

export type SecretKind = "password" | "passphrase" | "sql";
type About = Partial<Record<string, string | null>>;    // what each kind is for
interface Entry { for: string; value: string; locked?: true }
type Kinds = Partial<Record<string, Entry>>;
type Keyring = Pick<SafeStorage, "getSelectedStorageBackend" | "encryptStringAsync" | "decryptStringAsync">;
interface KeyHolder { enabled: boolean; key: Buffer | null }

// Tied to its place, so one cannot be moved to stand for another.
const place = (id: string, kind: string, about: string) => JSON.stringify([id, kind, about]);

export class Secrets {
  file: string;
  safe: Keyring;
  platform: NodeJS.Platform;
  lock: KeyHolder;
  cache: Record<string, Kinds> | null = null;
  own: boolean;                      // in a group's own window: read again each time, and never written

  // `lock` is on or off, and has a key only while unlocked.
  constructor({ file, safeStorage, platform = process.platform, lock = { enabled: false, key: null }, own = false }:
    { file: string; safeStorage: Keyring; platform?: NodeJS.Platform; lock?: KeyHolder; own?: boolean }) {
    this.file = file;
    this.safe = safeStorage;
    this.platform = platform;
    this.lock = lock;
    this.own = own;
  }

  // Whether something can be saved.
  status(): { ok: boolean; why: string | null } {
    return this.own ? { ok: false, why: OWN_WINDOW } : this.#usable();
  }
  // Does not open the keyring, which could make the system ask to unlock it.
  #usable(): { ok: boolean; why: string | null } {
    if (this.platform === "linux") {
      let backend: string = "unknown";
      try { backend = this.safe.getSelectedStorageBackend(); } catch { /* as good as none */ }
      // basic_text encrypts with a key that is the same for everyone.
      if (backend === "basic_text" || backend === "unknown") return { ok: false, why: NO_KEYRING };
    }
    return { ok: true, why: null };
  }

  #all(): Record<string, Kinds> {
    if (this.own) this.cache = null;
    if (!this.cache) {
      try { this.cache = JSON.parse(fs.readFileSync(this.file, "utf8")) as Record<string, Kinds> | null; } catch { /* none yet */ }
    }
    return (this.cache ||= {});
  }
  #write(all = this.#all()) {
    if (this.own) return;
    const tmp = `${this.file}.new`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600, flush: true });
    fs.renameSync(tmp, this.file);
    this.cache = all;
  }

  // Whose there is one of this kind, for anything or for one thing.
  ids(kind: SecretKind, about?: string): string[] {
    return Object.entries(this.#all()).filter(([, k]) => k[kind] && (about === undefined || k[kind].for === about)).map(([id]) => id);
  }
  has(id: string, kind?: string): boolean {
    const mine = Object.hasOwn(this.#all(), id) ? this.#all()[id] : {};
    return kind ? !!mine[kind] : Object.keys(mine).length > 0;
  }

  async get(id: string, kind: SecretKind, about: string | null): Promise<string | null> {
    if (!this.#usable().ok || !this.has(id, kind)) return null;
    const entry = this.#all()[id][kind];
    if (!entry || entry.for !== about) return null;
    if (this.lock.enabled && !this.lock.key) return null;
    // A keyring that is locked, or was replaced: ask, as if nothing were saved.
    try { return await this.#open(entry, id, kind, this.lock.key); }
    catch { return null; }
  }

  async #open(entry: Entry, id: string, kind: string, key: Buffer | null): Promise<string> {
    const text = (await this.safe.decryptStringAsync(Buffer.from(entry.value, "base64"))).result;
    if (!entry.locked) return text;
    if (!key) throw new Error("locked");
    return unseal(key, text, place(id, kind, entry.for)).toString("utf8");
  }

  // Null when the keyring would not really encrypt it.
  async #close(plain: string, id: string, kind: string, about: string, key: Buffer | null): Promise<Entry | null> {
    const text = key ? seal(key, plain, place(id, kind, about)) : plain;
    const sealed = await this.safe.encryptStringAsync(text);
    // Chromium's mark for the key everyone has. It can fall back to that
    // when the keyring is there but would not open.
    if (this.platform === "linux" && sealed.subarray(0, 3).toString() === "v10") return null;
    return { for: about, value: sealed.toString("base64"), ...(key ? { locked: true } : {}) };
  }

  async set(id: string, kind: SecretKind, about: string, plain: string): Promise<boolean> {
    const { key, enabled } = this.lock;
    if (!this.status().ok || (enabled && !key)) return false;
    try {
      const entry = await this.#close(plain, id, kind, about, key);
      // Locked, or the lock turned on or off, while the keyring was answering.
      if (!entry || this.lock.key !== key || this.lock.enabled !== enabled) return false;
      const all = this.#all();
      all[id] = { ...all[id], [kind]: entry };
      this.#write();
      return true;
    } catch (e) {
      console.error("could not save something encrypted:", e instanceof Error ? e.message : e);
      return false;
    }
  }

  forget(id: string, kind?: string): void {
    if (!this.has(id, kind)) return;
    const all = this.#all();
    if (kind) delete all[id][kind];
    if (!kind || !Object.keys(all[id]).length) delete all[id];
    this.#write();
  }

  // Puts every saved one behind `key`, or with null takes them out from behind
  // `was`. Taking out is all of them or none, since the key goes next; putting
  // in leaves one that cannot be read as it was. `then` runs straight after
  // the last write, with nothing in between.
  async convert(key: Buffer | null, was = key, then: () => void = () => {}): Promise<void> {
    if (this.own) return then();
    const unreadable = new Set<Entry>();
    const todo = () => Object.entries(this.#all()).flatMap(([id, kinds]) =>
      Object.entries(kinds).flatMap(([kind, entry]) =>
        entry && !!entry.locked !== !!key && !unreadable.has(entry) ? [{ id, kind, entry }] : []));
    // Again if one was saved in the meantime.
    for (let left = todo(); left.length; left = todo()) {
      const done: { id: string; kind: string; entry: Entry; fresh: Entry }[] = [];
      for (const { id, kind, entry } of left) {
        let fresh: Entry | null = null;
        try { fresh = await this.#close(await this.#open(entry, id, kind, was), id, kind, entry.for, key); }
        catch { /* said below */ }
        if (!fresh && key) { unreadable.add(entry); continue; }
        if (!fresh) throw new Error("The system's keyring would not open, so the saved passwords cannot be read. Unlock it and try again.");
        done.push({ id, kind, entry, fresh });
      }
      if (key && this.lock.key !== key) throw new Error("locked again before it was done");
      const all = structuredClone(this.#all());
      for (const { id, kind, entry, fresh } of done) {
        if (this.#all()[id]?.[kind] === entry) all[id][kind] = fresh;     // else it was forgotten or replaced
      }
      this.#write(all);
    }
    then();
  }

  clear(): void {
    if (this.own) return;
    fs.rmSync(this.file, { force: true });
    fs.rmSync(`${this.file}.new`, { force: true });
    this.cache = {};
  }

  // After an edit: drops what was for another address or key.
  keepOnly(id: string, about: About): void {
    for (const kind of Object.keys(this.has(id) ? this.#all()[id] : {})) {
      if (this.#all()[id][kind]?.for !== about[kind]) this.forget(id, kind);
    }
  }
}
