// The SSH servers you keep, and the command that reaches one.
// See docs/ssh.md. The renderer names a saved server; only this builds what is
// run, and it checks again each time, since settings are a file anyone can edit.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { expandHome } from "./paths.ts";
import type { Server, ServerAuth, SettingsRead } from "./types/settings.ts";
import type { TabServer } from "./types/ipc.ts";

const AUTH: readonly unknown[] = ["key", "agent", "password"];

// Arguments go to ssh as an array, so a shell never sees them. ssh itself
// still reads a leading "-" as an option, and hands the host and user to a
// ProxyCommand from ~/.ssh/config through a shell.
const UNSAFE = /[\s\x00-\x1f\x7f'"`$;&|<>(){}*?!#]/;
const HOST = /^[^@/\\,]+$/;
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function safe(value: string, what: string): string {
  if (!value) throw new Error(`${what} is missing.`);
  if (value.startsWith("-")) throw new Error(`${what} cannot start with "-".`);
  if (UNSAFE.test(value)) throw new Error(`${what} has a character that is not allowed.`);
  return value;
}

export function hostOf(value: string, what: string): string {
  const host = safe(value, what);
  if (host.includes("@")) throw new Error(`${what} should not include the user. Put that in its own field.`);
  if (!HOST.test(host)) throw new Error(`${what} should be a name or an address only.`);
  return host;
}

function userOf(value: string, what: string): string {
  const user = safe(value, what);
  if (/[@/,]|\\$/.test(user)) throw new Error(`${what} has a character that is not allowed.`);
  return user;
}

export function portOf(value: unknown, what: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${what} must be from 1 to 65535.`);
  return n;
}

// [user@]host[:port], several with commas, as ssh -J takes it.
function jumpOf(value: string): string | null {
  if (!value) return null;
  return value.split(",").map(hop => {
    const m = hop.trim().match(/^(?:([^@]+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
    if (!m) throw new Error("Jump host should look like user@host or user@host:22.");
    const user = m[1] ? `${userOf(m[1], "Jump host user")}@` : "";
    const port = portOf(m[3], "Jump host port");
    return user + hostOf(m[2], "Jump host") + (port ? `:${port}` : "");
  }).join(",");
}

export function plainText(value: unknown, what: string): string {
  const v = text(value);
  if (/[\x00-\x1f\x7f]/.test(v)) throw new Error(`${what} has a character that is not allowed.`);
  return v;
}

// A server as it is stored, or an error that says which field is wrong.
export function clean(input: unknown): Server {
  const s: Partial<Record<keyof Server, unknown>> = input && typeof input === "object" ? input : {};
  const auth = AUTH.includes(s.auth) ? s.auth as ServerAuth : "key";
  const host = hostOf(text(s.host), "Host");
  const keyFile = plainText(s.keyFile, "Key file");
  if (auth === "key" && !keyFile) throw new Error("Choose a private key file.");
  return {
    id: text(s.id) || randomUUID(),
    name: plainText(s.name, "Name") || host,
    host,
    user: userOf(text(s.user), "User"),
    port: portOf(s.port, "Port"),
    auth,
    keyFile: auth === "key" ? keyFile : null,
    folder: plainText(s.folder, "Folder") || null,
    jump: jumpOf(text(s.jump)),
    used: typeof s.used === "number" && Number.isFinite(s.used) ? s.used : 0,
  };
}

export const where = (s: Server): string => `${s.user}@${s.host}${s.port && s.port !== 22 ? `:${s.port}` : ""}`;

// This one does go through a shell, on the server.
const quote = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`;
function goTo(folder: string): string {
  const home = folder.match(/^~(?:\/(.*))?$/);
  if (home) return home[1] ? `cd ~/${quote(home[1])}` : "cd ~";
  return `cd ${quote(folder.startsWith("-") ? `./${folder}` : folder)}`;
}

export function sshArgs(server: unknown): string[] {
  const s = clean(server);
  const opt = (k: string, v: string | number) => ["-o", `${k}=${v}`];
  const args = [
    "-l", s.user,
    ...(s.port ? ["-p", String(s.port)] : []),
    // Said here so that ~/.ssh/config cannot turn the check off.
    ...opt("StrictHostKeyChecking", "ask"),
    ...opt("ForwardAgent", "no"),
    // Without these a dead connection looks like a quiet one, for ever.
    ...opt("ServerAliveInterval", 20), ...opt("ServerAliveCountMax", 3),
  ];
  if (s.keyFile) args.push("-i", expandHome(s.keyFile), ...opt("IdentitiesOnly", "yes"));
  // Otherwise every key you own is offered first, and some servers hang up.
  if (s.auth === "password") {
    args.push(...opt("PubkeyAuthentication", "no"),
              ...opt("PreferredAuthentications", "keyboard-interactive,password"));
  }
  if (s.jump) args.push("-J", s.jump);
  if (s.folder) args.push("-t");
  args.push("--", s.host);
  // ";" and not "&&": a folder that has gone should not cost you the shell.
  if (s.folder) args.push(`${goTo(s.folder)}; exec "$SHELL" -l`);
  return args;
}

// ssh only warns about a missing key and then asks for a password, which
// says nothing about what is wrong.
function checkKey(s: Server): void {
  if (!s.keyFile) return;                // only signing in with a key has one
  const file = expandHome(s.keyFile);
  if (/\.pub$/i.test(file)) throw new Error("That is the public key. Choose the private one, without .pub.");
  let ok = false;
  try { ok = fs.statSync(file).isFile(); } catch { /* said below */ }
  if (!ok) throw new Error(`There is no key file at ${s.keyFile}.`);
}

interface Store {
  load(): Pick<SettingsRead, "servers">;
  save(patch: Pick<SettingsRead, "servers">): unknown;
}
export interface Target { args: string[]; login: Server; server: TabServer }

export class Servers {
  store: Store;
  constructor(store: Store) { this.store = store; }

  // As they are in the file, to be shown. Whatever is done with one goes
  // through clean() first.
  list(): Server[] {
    const all = this.store.load().servers;
    return Array.isArray(all) ? all : [];
  }
  #put(servers: Server[]): Server[] { this.store.save({ servers }); return servers; }

  save(input: unknown): Server[] {
    const all = this.list();
    const given: { id?: unknown } = input && typeof input === "object" ? input : {};
    const old = all.find(x => x.id === given.id);
    const s = clean({ ...given, id: old?.id, used: old?.used });
    return this.#put(old ? all.map(x => (x === old ? s : x)) : [...all, s]);
  }
  remove(id: string): Server[] { return this.#put(this.list().filter(x => x.id !== id)); }
  touch(id: string): Server[] { return this.#put(this.list().map(x => (x.id === id ? { ...x, used: Date.now() } : x))); }

  // What sessions.connect() needs.
  target(id: string): Target {
    const found = this.list().find(x => x.id === id);
    if (!found) throw new Error("That server is no longer in your list.");
    const s = clean(found);
    checkKey(s);
    return { args: sshArgs(s),
             login: { ...s, keyFile: expandHome(s.keyFile) },
             server: { id: s.id, name: s.name, where: where(s) } };
  }
}
