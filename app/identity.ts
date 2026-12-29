// This device's TLS identity, and the pins of devices it trusts.
//
// OwlShell READS an identity; it never creates one. Node cannot make X.509
// certificates, so generating would mean a dependency purely to mint a key.
// Reading keeps crypto out of our threat surface and our dependency list.
// See docs/remote-control.md §3.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { TLSSocket } from "node:tls";

// ECDSA P-256, NOT Ed25519. Electron's TLS is BoringSSL, which does not accept
// Ed25519 certificates: the relay handshake fails with alert 40. Node's OpenSSL
// does accept them, so this only shows up in the real app.
export const PEM_HINT = `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \\
  -days 3650 -nodes -keyout device.key -out device.crt -subj "/CN=$(hostname)"`;

// SHA-256 over the SubjectPublicKeyInfo: identifies the key, not the
// certificate, so re-issuing a cert for the same key keeps the pin stable.
export function pinOf(certPem: string | Buffer): string {
  const spki = new crypto.X509Certificate(certPem).publicKey
    .export({ type: "spki", format: "der" });
  return crypto.createHash("sha256").update(spki).digest("base64url").slice(0, 26);
}

export class Identity {
  dir: string;
  certPath: string;
  keyPath: string;
  // There once load() has returned.
  cert!: Buffer;
  key!: Buffer;
  pin!: string;
  subject!: string;
  validTo?: Date;
  daysLeft?: number;
  expired?: boolean;
  expiringSoon?: boolean;

  constructor(dir: string) {
    this.dir = dir;
    this.certPath = path.join(dir, "device.crt");
    this.keyPath = path.join(dir, "device.key");
  }

  get missing(): boolean { return !fs.existsSync(this.certPath) || !fs.existsSync(this.keyPath); }

  // Throws with something actionable. Never returns a half-identity, and never
  // lets the caller continue unauthenticated.
  load(): this {
    if (this.missing) {
      throw Object.assign(new Error(
        `No device identity at ${this.dir}\n\nCreate one with:\n\n  ${PEM_HINT}\n\n` +
        `then put device.crt and device.key there (key mode 0600).`), { code: "ENOIDENTITY" });
    }
    this.cert = fs.readFileSync(this.certPath);
    this.key = fs.readFileSync(this.keyPath);

    const x = new crypto.X509Certificate(this.cert);
    this.pin = pinOf(this.cert);
    this.subject = x.subject;
    this.validTo = new Date(x.validTo);

    // A silently expired certificate would break remote control with a
    // confusing error, so say it plainly and early.
    const daysLeft = Math.round((this.validTo.getTime() - Date.now()) / 86400000);
    this.expired = daysLeft < 0;
    this.expiringSoon = !this.expired && daysLeft < 30;
    this.daysLeft = daysLeft;

    try { fs.chmodSync(this.keyPath, 0o600); } catch { /* best effort */ }
    return this;
  }

  describe() {
    return { pin: this.pin, subject: this.subject,
             validTo: this.validTo?.toISOString(), daysLeft: this.daysLeft,
             expired: this.expired, expiringSoon: this.expiringSoon };
  }
}

// Peers we are willing to talk to. Flat, hand-edited, local-first: this IS the
// authorisation state, and no server is consulted about it.
export interface Peer { pin: string; name: string; added?: string }

export class TrustStore {
  file: string;
  peers = new Map<string, Peer>();
  constructor(file: string) { this.file = file; this.load(); }

  load(): this {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as { peers?: Peer[] };
      for (const p of raw.peers || []) this.peers.set(p.pin, p);
    } catch { /* absent or corrupt: start empty rather than refuse to run */ }
    return this;
  }

  save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ peers: [...this.peers.values()] }, null, 2));
  }

  add(pin: string, name: string): void { this.peers.set(pin, { pin, name, added: new Date().toISOString() }); this.save(); }
  remove(pin: string): boolean { const had = this.peers.delete(pin); if (had) this.save(); return had; }
  trusts(pin: string): boolean { return this.peers.has(pin); }
  list(): Peer[] { return [...this.peers.values()]; }
}

// The single chokepoint for peer verification.
//
// TLS here runs WITHOUT a CA: both ends set rejectUnauthorized:false, so this
// check is the entire security boundary. Every connection must pass through
// here, and the negative case must be tested.
export type Verdict = { ok: true; pin: string; reason?: undefined } | { ok: false; reason: string; pin?: string };
export function verifyPeer(tlsSocket: TLSSocket, isTrusted: (pin: string) => boolean): Verdict {
  const cert = tlsSocket.getPeerX509Certificate?.();
  if (!cert) return { ok: false, reason: "peer presented no certificate" };
  const pin = pinOf(cert.toString());
  if (!isTrusted(pin)) return { ok: false, reason: `untrusted key ${pin}`, pin };
  return { ok: true, pin };
}
