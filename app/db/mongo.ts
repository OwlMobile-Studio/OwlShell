// MongoDB, through its driver. Beside the engines that speak SQL and not one of
// them: none of Link fits it, so it has a link of its own. See docs/mongodb.md.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls, { type ConnectionOptions } from "node:tls";
import type { Duplex } from "node:stream";
import { MongoClient, MongoServerError, MongoServerSelectionError, type Document, type ServerDescription } from "mongodb";
import { codeOf, messageOf } from "../errors.ts";
import type { DbName } from "../types/db.ts";
import type { Database } from "../types/settings.ts";
import type { DocAsk, Said } from "./link.ts";
import { Mistyped } from "./mongofind.ts";
import { refusal } from "./cert.ts";
import { DocPlace } from "./docplace.ts";
import { plain } from "./plain.ts";
import { hostText, hostsOf } from "./rules.ts";

export interface DocLink {
  product: "MongoDB";
  version: string;
  copyOf?: string;                   // a member that only follows: where the one is that it follows, or "" when nobody knows
  target(): { host: string; port: number };      // the server that takes changes: of a cluster, the one it is right now
  answer(db: string, a: DocAsk): Promise<unknown>;
  databases(): Promise<DbName[]>;
  shut(db: string): Promise<void>;  // nothing of it is on screen any more
  stop(): Promise<void>;            // all that runs
  close(): Promise<void>;
}
export interface DocOpening {
  to: Database;
  port: number;
  password: string;
  through: string | null;            // the socket that leads there, or null to go by itself
  tls: ConnectionOptions | null;
  onLost: () => void;                // never after close()
}

// Of a cluster: which server it was about. `stray` is one that nobody typed: the cluster named it.
export class AtServer extends Error {
  host: string;
  port: number;
  stray: boolean;
  constructor(cause: unknown, s: { host: string; port: number }, stray: boolean) { super(messageOf(cause), { cause }); this.host = s.host; this.port = s.port; this.stray = stray; }
}
class Headless extends Error {}

// Connecting takes this long at most. Main gives up a little later.
const OPEN_MS = 12000, GONE_MS = 3000;

// The driver opens connections when it likes, and only by an address. So where
// SSH is on the way it is given a socket, which only you can open.
export interface Passage { path: string; close(): void }
export async function passage(reach: () => Promise<Duplex>, failed: (why: unknown) => void): Promise<Passage> {
  const dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), "owlshell-")), file = path.join(dir, "db.sock");      // the driver takes only that ending for a socket
  const all = new Set<Duplex>();
  const server = net.createServer(async near => {
    all.add(near);
    near.on("error", () => {}).on("close", () => all.delete(near));
    try {
      const far = await reach();
      if (near.destroyed) return void far.destroy();
      all.add(far);
      far.on("error", () => near.destroy()).on("close", () => { all.delete(far); near.destroy(); });
      near.on("close", () => far.destroy());
      near.pipe(far).pipe(near);
    } catch (err) { failed(err); near.destroy(); }
  });
  const close = () => { server.close(); for (const s of all) s.destroy(); fs.rmSync(dir, { recursive: true, force: true }); };
  try { await new Promise<void>((ok, no) => { server.once("error", no).listen(file, ok); }); }
  catch (err) { close(); throw err; }
  return { path: file, close };
}

// Said by the server when there is nobody signed in, or it is not allowed.
const isRefused = (err: unknown): boolean => err instanceof MongoServerError && err.code === 13;
export const isBadPassword = (err: unknown): boolean => err instanceof MongoServerError && err.code === 18;
// Which of the errors that the driver wrapped in each other is the one that says something.
function root(err: unknown): unknown {
  let e = err;
  for (let i = 0; i < 6 && e instanceof Error && e.cause instanceof Error; i++) e = e.cause;
  return e;
}

export function whyNot(err: unknown, d: Database, port: number): Said {
  if (err instanceof AtServer) {
    const s = whyNot(err.cause, { ...d, host: err.host }, err.port);
    return err.stray ? { ...s, error: `${s.error} That is a name the cluster gave for one of its servers. If it is not known here, connect to one server alone.` } : s;
  }
  if (err instanceof Headless) return { error: "The cluster answers, but none of its servers takes changes at the moment. It may be choosing a new primary. Try again in some seconds." };
  if (d.cluster === "srv" && /^(ENOTFOUND|ENODATA|ESERVFAIL|ETIMEOUT|ECONNREFUSED)$/.test(String(codeOf(err))) && /query(Srv|Txt)/i.test(messageOf(err)))
    return { error: /ENOTFOUND|ENODATA/.test(String(codeOf(err))) ? `DNS has no servers for ${d.host}. Check the name.` : `DNS did not say which servers ${d.host} has. Check your network.`, detail: messageOf(err) };
  if (d.cluster === "srv" && err instanceof Error && /^Mongo(API|Parse)Error$/.test(err.name)) return { error: `What DNS says about ${d.host} cannot be used, so OwlShell did not connect.`, detail: messageOf(err) };
  const detail = messageOf(err).trim(), said = (error: string): Said => ({ error, ...(detail && detail !== error ? { detail } : {}) });
  if (isBadPassword(err)) return said(`The server refused the password for ${d.user}, or has no such user in the database ${d.authDb || "admin"}.`);
  if (isRefused(err)) return said(d.user ? `${d.user} may not do that.` : "This server wants to know who you are. Fill in a user in the settings.");
  if (err instanceof Error && err.name === "MongoCompatibilityError") return said("This server is too old for OwlShell.");
  const e = root(err), code = String(codeOf(e));
  if (d.tls !== "off" && /EPROTO|WRONG_VERSION/.test(code)) return said("The server does not offer encryption, so OwlShell did not sign in.");
  if (/connection .* closed|ECONNRESET|socket disconnected/i.test(`${messageOf(e)} ${code}`))
    return said(d.tls === "off" ? "The server closed the connection. It may want encryption, which is off in the settings." : "The server closed the connection. It may not offer encryption, so OwlShell did not sign in.");
  return plain(e, d, port);
}
// Of a question that was asked, not of connecting.
export function docWords(err: unknown, db: string, writing = false): Said {
  if (err instanceof Mistyped) return { error: err.message, typed: { part: err.part, at: err.at, ...(err.step === undefined ? {} : { step: err.step }) } };
  if (isRefused(err)) return { error: `This user may not ${writing ? "do" : "read"} that in the database ${db}.`, detail: messageOf(err) };
  if (err instanceof MongoServerSelectionError) return { error: "No server of the cluster takes this at the moment. It may be choosing a new primary. Try again in some seconds.", detail: messageOf(err) };
  if (err instanceof MongoServerError && err.code === 50) return { error: writing ? "That took too long, so it was stopped." : "That took too long, so it was stopped. An index may help.", detail: messageOf(err) };
  if (err instanceof MongoServerError && err.code === 121) return { error: "The rules of this collection do not allow a document like that.", detail: JSON.stringify(err.errInfo?.details ?? messageOf(err), null, 1).slice(0, 3000) };
  if (err instanceof MongoServerError && err.code === 11000) return { error: "There is another document with the same value, where an index allows only one.", detail: messageOf(err) };
  const name = err instanceof MongoServerError ? err.codeName : undefined;
  return { error: messageOf(err).trim() || "That did not work.", ...(typeof name === "string" && name ? { detail: name } : {}) };
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

export async function open({ to, port, password, through, tls: secure, onLost }: DocOpening): Promise<DocLink> {
  const alone = !to.cluster;
  const at = !alone ? hostsOf(to).map(h => hostText({ host: h.host, port: to.cluster === "srv" ? null : h.port || port })).join(",") : through ? encodeURIComponent(through) : `${net.isIPv6(to.host) ? `[${to.host}]` : to.host}:${port}`;
  const client = new MongoClient(`mongodb${to.cluster === "srv" ? "+srv" : ""}://${at}/`, {
    appName: "OwlShell",
    // Unless it is a cluster, this server and no other. One of a replica set names the others by addresses
    // that may mean nothing here.
    ...(alone ? { directConnection: true } : {}),
    serverSelectionTimeoutMS: OPEN_MS, connectTimeoutMS: OPEN_MS,
    ...(to.user ? { auth: { username: to.user, password }, ...(to.authDb || to.cluster !== "srv" ? { authSource: to.authDb || "admin" } : {}) } : {}),      // DNS can say it for +srv
    // The name to check is the one you typed, also when the way there is a socket. In a
    // cluster it is that of each server, which the driver has. +srv is TLS unless told not to.
    ...(!secure ? { tls: false } : { ...(alone ? { checkServerIdentity: (_host: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(to.host, cert) } : {}), ...secure, tls: true }),
  });
  const places = new Map<string, DocPlace>();
  let state: "opening" | "open" | "over" = "opening", fail: (err: unknown) => void = () => {};
  // It would go on trying until its time is up. The first answer is as good.
  const failed = new Promise<never>((_ok, no) => { fail = no; });
  failed.catch(() => {});
  const over = () => { state = "over"; onLost(); };
  // A server of a cluster may go: the driver looks for the next one. It is lost when none has answered for a while.
  let servers: ServerDescription[] = [], alarm: ReturnType<typeof setTimeout> | undefined;
  const typed = new Set(to.cluster === "set" ? hostsOf(to).map(h => `${h.host}:${h.port || port}`.toLowerCase()) : []);
  const failing = (): AtServer | null => {
    const bad = servers.filter(s => s.error), s = bad.find(x => refusal(x.error)) || bad.find(x => typed.has(`${x.host}:${x.port}`)) || bad[0];
    return s ? new AtServer(s.error, s, to.cluster === "set" && !typed.has(`${s.host}:${s.port}`)) : null;
  };
  if (!alone) client.on("topologyDescriptionChanged", e => {
    servers = [...e.newDescription.servers.values()];
    const dead = servers.every(s => s.type === "Unknown");
    if (state === "opening" && servers.length && servers.every(s => s.error)) fail(failing());
    if (!dead) { clearTimeout(alarm); alarm = undefined; }
    else if (state === "open") alarm ||= setTimeout(() => { if (state === "open") over(); }, GONE_MS);
  });
  if (alone) client.on("serverHeartbeatFailed", e => {
    if (state === "opening") fail(e.failure);
    else if (state === "open") over();
  });
  client.on("error", () => {});
  try {
    const opening = (async () => {
      await client.connect();
      const admin = client.db("admin"), ask = (c: Document) => admin.command(c, { timeoutMS: OPEN_MS });
      const hello = await ask({ hello: 1 }), { version } = await ask({ buildInfo: 1 });
      // Connecting without a user works everywhere. Being told something does not.
      if (!to.user) await ask({ listDatabases: 1, nameOnly: true });
      return { hello, version: text(version) };
    })();
    opening.catch(() => {});
    const { hello, version } = await Promise.race([opening, failed]);
    state = "open";
    return {
      product: "MongoDB", version,
      ...(alone && hello.setName && !hello.isWritablePrimary ? { copyOf: text(hello.primary) } : {}),
      // Without the right to list them all, the server gives the ones that this user has something in.
      databases: async () => ((await client.db("admin").command({ listDatabases: 1, nameOnly: true })).databases as Document[]).map(d => ({ name: text(d.name), allowed: true })),
      target: () => {
        const s = alone ? null : servers.find(x => x.type === "RSPrimary") || servers.find(x => x.type !== "Unknown" && !x.type.startsWith("RS"));
        if (!alone && !s) throw new Error("No server of the cluster takes changes at the moment. Try again in some seconds.");
        return s ? { host: s.host, port: s.port } : { host: to.host, port };
      },
      answer: (db, a) => {
        let p = places.get(db);
        if (!p) places.set(db, p = new DocPlace(client, db, err => docWords(err, db, true)));
        return p.answer(a);
      },
      shut: async db => { const p = places.get(db); places.delete(db); await p?.stopAll(); },
      stop: async () => { await Promise.all([...places.values()].map(p => p.stopAll())); },
      close: async () => { state = "over"; clearTimeout(alarm); await client.close(); },
    };
  } catch (err) {
    state = "over";
    clearTimeout(alarm);
    client.close().catch(() => {});
    // It waited for one that takes changes. A certificate that was refused says more than that.
    if (err instanceof MongoServerSelectionError) { const bad = failing(); throw servers.some(s => s.type !== "Unknown") && !(bad && refusal(bad)) ? new Headless() : bad || err; }
    throw err;
  }
}
