// Does the key a server offers match the one in known_hosts? ssh2 asks yes or
// no on every connection and, left to itself, takes whatever is offered --
// which is the whole of the protection against a machine in the middle.
//
// What this deliberately does not do is trust on first use. The terminal tab
// already does that, through the real ssh with StrictHostKeyChecking=ask, and
// writes the answer to known_hosts. A second home-made path to the same
// decision is a second chance to get it wrong, so an unknown host is refused
// here and the person is sent to open a tab, which is one keystroke away.
//
// Known gap, and the reason this file exists rather than ssh doing it: ssh
// also matches a host by the address it resolved to, and honours
// UserKnownHostsFile from ~/.ssh/config. Neither is read here. The effect is
// always to refuse a connection ssh would have made, never to allow one it
// would have refused.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";

type Port = number | string | null | undefined;
export interface Entry { marker: string; hosts: string; type: string; key: Buffer }
export type Verdict =
  | { ok: true; error?: undefined }
  | { ok?: undefined; error: string; kind: "unknown" | "revoked" | "ca" | "mismatch" };

export const files = (): string[] => [
  path.join(os.homedir(), ".ssh", "known_hosts"),
  path.join(os.homedir(), ".ssh", "known_hosts2"),
  "/etc/ssh/ssh_known_hosts",
];

// "host", or "[host]:2222" when the port is not the usual one: the form ssh
// itself writes, so the two agree on what to look up.
export const addressOf = (host: string, port?: Port): string =>
  !port || Number(port) === 22 ? String(host) : `[${host}]:${port}`;

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

// An SSH public key carries its own type: a four-byte length, then the name.
// Reading it back says the line holds a key at all, and that the name written
// beside it is the one the bytes themselves claim.
export function keyType(buf: Buffer): string | null {
  if (buf.length < 8) return null;
  const n = buf.readUInt32BE(0);
  if (n < 4 || n > 64 || buf.length < 4 + n) return null;
  const name = buf.subarray(4, 4 + n).toString("latin1");
  return /^[\w.@-]+$/.test(name) ? name : null;
}

export function parse(text: string): Entry[] {
  const out: Entry[] = [];
  for (const raw of String(text).split("\n")) {
    let rest = raw.trim();
    if (!rest || rest.startsWith("#")) continue;
    let marker = "";
    if (rest.startsWith("@")) {
      const sp = rest.indexOf(" ");
      if (sp < 0) continue;                      // a marker and nothing else
      marker = rest.slice(1, sp);
      rest = rest.slice(sp + 1).trim();
    }
    const [hosts, type, b64] = rest.split(/\s+/);
    // Anything malformed is skipped rather than guessed at: a line we cannot
    // read is not a line we may act on.
    if (!hosts || !type || !b64 || !B64.test(b64)) continue;
    const key = Buffer.from(b64, "base64");
    if (keyType(key) !== type) continue;
    out.push({ marker, hosts, type, key });
  }
  return out;
}

// "*" and "?" as ssh means them. Anything else is literal, so a dot in a host
// name cannot stand for any character at all.
export function glob(pattern: string, address: string): boolean {
  if (!/[*?]/.test(pattern)) return pattern.toLowerCase() === address.toLowerCase();
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${re}$`, "i").test(address);
}

const HASHED = /^\|1\|([^|]+)\|(.+)$/;

export function matches(entry: Entry, address: string): boolean {
  const h = HASHED.exec(entry.hosts);
  if (h) {
    const want = Buffer.from(h[2], "base64");
    const got = createHmac("sha1", Buffer.from(h[1], "base64")).update(address).digest();
    return got.length === want.length && timingSafeEqual(got, want);
  }
  let hit = false;
  for (const pattern of entry.hosts.split(",")) {
    if (!pattern) continue;
    const not = pattern.startsWith("!");
    if (!glob(not ? pattern.slice(1) : pattern, address)) continue;
    if (not) return false;                       // one "!" and the line is out
    hit = true;
  }
  return hit;
}

const say = {
  unknown: (a: string) => `OwlShell has not seen ${a} before.\n\n` +
    "Open a terminal tab to this server first. ssh asks there whether to trust its key, " +
    "and remembers the answer; files follow once it has.",
  mismatch: (a: string) => `The key ${a} offered is not the one in known_hosts.\n\n` +
    "Either the server was rebuilt, or something is sitting between you and it. " +
    "Nothing is read or written until you know which.",
  revoked: (a: string) => `The key ${a} offered is marked revoked in known_hosts.`,
  ca: (a: string) => `${a} proves itself with a certificate from an authority, which OwlShell ` +
    "cannot check. Its files are not available here; the terminal tab still works.",
};

// { ok: true }, or { error, kind } saying why not. The caller shows `error` as
// it is: each one says what to do next.
export function check({ host, port }: { host: string; port?: Port }, key: Buffer, text: string): Verdict {
  const address = addressOf(host, port);
  const found = parse(text).filter(e => matches(e, address));
  if (!found.length) return { error: say.unknown(address), kind: "unknown" };

  const same = (e: Entry) => e.key.length === key.length && timingSafeEqual(e.key, key);

  // Before anything else: a key that was withdrawn is not a key.
  if (found.some(e => e.marker === "revoked" && same(e))) {
    return { error: say.revoked(address), kind: "revoked" };
  }
  if (found.some(e => !e.marker && same(e))) return { ok: true };
  // A host that signs with a CA may well offer a key no file lists, so say
  // that rather than cry interception.
  if (found.some(e => e.marker === "cert-authority")) {
    return { error: say.ca(address), kind: "ca" };
  }
  return { error: say.mismatch(address), kind: "mismatch" };
}

export const readAll = (list = files()): string => list
  .map(f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } })
  .join("\n");

export const verify = (who: { host: string; port?: Port }, key: Buffer, list?: string[]): Verdict =>
  check(who, key, readAll(list));
