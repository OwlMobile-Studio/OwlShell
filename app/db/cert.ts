// Which certificate a database server may show. See docs/group-types-build.md.
//
// Checked by the TLS handshake itself, which on every engine comes before the
// password. There is no way to connect without a check.
import net from "node:net";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";
import type { Duplex } from "node:stream";
import { codeOf } from "../errors.ts";
import type { ServerCert } from "../types/ipc.ts";
import type { Certificate, Engine } from "../types/settings.ts";

const split = (pem: string): string[] => pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) || [];
export const fingerprintOf = (pem: string): string => new X509Certificate(pem).fingerprint256;

// One out of the settings file or a file you chose. Throws when it is neither
// one certificate to trust nor a list of authorities.
export function readCert(input: unknown): Certificate {
  const c = input && typeof input === "object" ? input as Partial<Record<keyof Certificate, unknown>> : {};
  const all = typeof c.pem === "string" ? split(c.pem) : [];
  if (!all.length || (c.kind !== "pin" && c.kind !== "ca") || (c.kind === "pin" && all.length > 1)) throw new Error("There is no certificate in that file.");
  for (const pem of all) new X509Certificate(pem);
  return { kind: c.kind, pem: all.join("\n") };
}

let authorities: string[] | null = null;
function known(): string[] {
  if (authorities) return authorities;
  let system: string[] = [];
  try { system = tls.getCACertificates("system"); } catch { /* the ones that come with us will do */ }
  return (authorities = [...new Set([...tls.rootCertificates, ...system])]);
}

// For tls.connect(), through whichever driver. `ca` is always there: without
// it the MariaDB driver turns the check off for any server that says it is
// MariaDB 11.4 or later, and looks at the certificate only after signing in.
export function tlsOptions(host: string | null, cert: Certificate | null | undefined): tls.ConnectionOptions {
  const base = { rejectUnauthorized: true, ...(!host || net.isIP(host) ? {} : { servername: host }) };
  if (cert?.kind !== "pin") return { ...base, ca: cert ? split(cert.pem) : known() };
  const only = fingerprintOf(cert.pem);
  // That one certificate and no other, one it has signed included. Its name
  // does not matter: servers that make their own put in no address.
  return { ...base, ca: [cert.pem], allowPartialTrustChain: true,
           checkServerIdentity: (_host, seen) => (seen.fingerprint256 === only ? undefined
             : Object.assign(new Error("another certificate"), { code: "ERR_TLS_CERT_ALTNAME_INVALID" })) };
}

const WHY: Record<string, ServerCert["why"]> = {
  CERT_HAS_EXPIRED: "expired", CERT_NOT_YET_VALID: "expired",
  ERR_TLS_CERT_ALTNAME_INVALID: "name",
  DEPTH_ZERO_SELF_SIGNED_CERT: "unknown", SELF_SIGNED_CERT_IN_CHAIN: "unknown",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "unknown", UNABLE_TO_GET_ISSUER_CERT: "unknown", UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "unknown",
};
// What was wrong with the certificate, or null when that was not it. Drivers
// wrap the error they were given.
export function refusal(err: unknown): ServerCert["why"] | null {
  for (let e = err, i = 0; e instanceof Error && i < 5; e = e.cause, i++) {
    const why = WHY[String(codeOf(e))];
    if (why) return why;
  }
  return null;
}

// ---- looking at a certificate ----------------------------------------------
// Only asked for once it was refused, to be shown. Says who it is to nobody:
// the connection ends as soon as the certificate is here.

function bytes(socket: Duplex, enough: (got: Buffer) => boolean): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const done = (err?: Error) => {
      socket.off("data", take).off("error", done).off("close", gone);
      socket.pause();
      if (err) reject(err); else resolve(got);
    };
    const gone = () => done(new Error("The server closed the connection."));
    const take = (d: Buffer) => { got = Buffer.concat([got, d]); if (got.length > 1 << 16) done(new Error("too long")); else if (enough(got)) done(); };
    socket.on("data", take).on("error", done).on("close", gone);
    socket.resume();
  });
}

const PG_SSL = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);
// Protocol 4.1, TLS, and a sign-in by plugin.
function mysqlSsl(): Buffer {
  const b = Buffer.alloc(36);
  b.writeUIntLE(32, 0, 3);
  b[3] = 1;                                    // second packet of the exchange
  b.writeUInt32LE(0x200 | 0x800 | 0x8000 | 0x80000, 4);
  b.writeUInt32LE(1 << 24, 8);
  b[12] = 45;
  return b;
}

export async function look(engine: Engine, socket: Duplex, host: string): Promise<string> {
  try {
    if (engine === "postgres") {
      socket.write(PG_SSL);
      if ((await bytes(socket, b => b.length >= 1))[0] !== 83) throw new Error("no TLS");       // "S"
    } else if (engine === "mariadb") {
      await bytes(socket, b => b.length >= 4 && b.length >= 4 + b.readUIntLE(0, 3));
      socket.write(mysqlSsl());
    }                                            // MongoDB is encrypted from the first byte
    return await new Promise((resolve, reject) => {
      const t = tls.connect({ socket, rejectUnauthorized: false, ...(!host || net.isIP(host) ? {} : { servername: host }) }, () => {
        const c = t.getPeerX509Certificate();
        if (c) resolve(c.toString()); else reject(new Error("no certificate"));
      });
      t.on("error", reject).on("close", () => reject(new Error("The server closed the connection.")));
    });
  } finally { socket.destroy(); }
}

const nameIn = (dn: string) => /^CN=(.*)$/m.exec(dn)?.[1] || dn.split("\n").pop() || "nobody";
export function describe(pem: string, why: ServerCert["why"]): ServerCert {
  const c = new X509Certificate(pem);
  return { why, fingerprint: c.fingerprint256, subject: nameIn(c.subject || ""), issuer: nameIn(c.issuer || ""), until: Date.parse(c.validTo) };
}
