// The connection of one group, in a process of its own. A group is one login,
// and each of its databases that is opened has a place in here (place.ts). The drivers are only
// ever loaded here: what they hold on to goes when the connection does, and
// one that crashes takes nothing else along. process.ts is the other end.
//
// It is told once what to connect to, answers once, and ends with the connection.
import net from "node:net";
import type { Duplex } from "node:stream";
import { parent } from "../child.ts";
import { PORT } from "../databases.ts";
import { messageOf } from "../errors.ts";
import type { SqlEngine } from "../types/settings.ts";
import { look, refusal, tlsOptions } from "./cert.ts";
import type { Ask, OfDocs, Wide, FromWorker, Link, Opening, Order, Said, ToWorker } from "./link.ts";
import { open as mariadb } from "./mariadb.ts";
import { AtServer, docWords, isBadPassword as isBadForMongo, open as mongodb, passage, whyNot, type DocLink } from "./mongo.ts";
import { Place, isGoodbye } from "./place.ts";
import { inWords, isBadPassword, plain, rowOf } from "./plain.ts";
import { open as postgres } from "./postgres.ts";
import { relay, type Relay } from "./relay.ts";
import { hostText, isSql } from "./rules.ts";
import { TunnelError, tunnel } from "./tunnel.ts";

const ENGINE: Record<SqlEngine, (o: Opening) => Promise<Link>> = { postgres, mariadb };

const { say, hear } = parent<ToWorker, FromWorker>();

const direct = (host: string, port: number): Promise<Duplex> => new Promise((resolve, reject) => {
  const s = net.connect({ host, port });
  s.setNoDelay(true);
  s.setKeepAlive(true, 30000);
  s.once("error", reject);
  s.once("connect", () => { s.off("error", reject); s.on("error", () => {}); resolve(s); });
});

// Every database that was asked for, by its name. The first is the connection
// of the group: when it goes, the group is not connected any more.
const places = new Map<string, Place>();
let home = "", link: Link | null = null, docs: DocLink | null = null;
let place: ((name: string) => Place) | null = null;
// For the programs that come with a database. Gone with the connection, like all else here.
const relays = new Map<string, { relay: Relay; why: string | null }>();
let listen: ((path: string, idle: boolean, failed: (err: Error) => void) => Promise<Relay>) | null = null;
const STOP_MS = 2000;                // to stop what is running, on closing
const OPEN_MS = 15000;               // for a database after the first, which main times

// Why a database could not be opened, in the words that a connection gets.
class Unopened extends Error {
  said: Said;
  constructor(said: Said) { super(said.error); this.said = said; }
}
async function inTime(opening: Promise<Link>, late: Said): Promise<Link> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<never>((_ok, no) => { timer = setTimeout(() => { no(new Unopened(late)); opening.then(l => l.close()).catch(() => {}); }, OPEN_MS); });
  try { return await Promise.race([opening, wait]); } finally { clearTimeout(timer); }
}

const saves = new Set<Promise<unknown>>();
// MongoDB. Its driver keeps connections of its own, to all databases at once.
async function connectDocs({ to, password, ssh }: Order): Promise<FromWorker> {
  const port = to.port || PORT[to.engine], tlsFor = (host: string | null) => (to.tls === "off" ? null : tlsOptions(host, to.cert));
  let way: Awaited<ReturnType<typeof passage>> | null = null, blocked: unknown = null;
  let reach: () => Promise<Duplex> = () => direct(to.host, port);
  // A Save that was cut off still knows what it had written, and only it does. So it
  // answers first, unless that takes long.
  const onLost = () => {
    way?.close();
    if (!saves.size) return say({ lost: true });
    Promise.race([Promise.allSettled([...saves]), new Promise(r => setTimeout(r, 2000))]).then(() => setImmediate(() => say({ lost: true })));
  };
  try {
    if (ssh) {
      const t = await tunnel(ssh);
      reach = () => t.reach(to.host, port);
      t.client.on("close", () => { if (docs) onLost(); });
      way = await passage(reach, err => { blocked = err; });
    }
    listen = async (path, idle, failed) => {
      const at = docs!.target();       // of a cluster, whichever takes changes when it begins
      return relay(to.engine, path, to.cluster ? () => direct(at.host, at.port) : reach, tlsFor(at.host), failed, idle);
    };
    docs = await mongodb({ to, port, password, through: way?.path || null, tls: tlsFor(to.cluster ? null : to.host), onLost });
    const { product, version, copyOf } = docs;
    process.once("exit", () => way?.close());
    return { connected: { product, version, ...(copyOf === undefined ? {} : { copyOf }) } };
  } catch (e) {
    way?.close();                    // now: this process is about to be stopped
    const err = blocked || e;
    if (err instanceof TunnelError) return { failed: { said: err.said } };
    const said = whyNot(err, to, port);
    if (isBadForMongo(err)) return { failed: { said, password: true } };
    if (to.cluster && !(err instanceof AtServer)) return { failed: { said } };
    return refused(err, said, err instanceof AtServer ? { to: { ...to, host: err.host }, reach: () => direct(err.host, err.port), at: hostText(err) } : { to, reach });
  }
}
// Why TLS did not trust it, if that is what it was. Nothing was said then, and it is
// asked for its certificate again only to show it.
async function refused(err: unknown, said: Said, { to, reach, at }: { to: Order["to"]; reach: () => Promise<Duplex>; at?: string }): Promise<FromWorker> {
  const why = to.tls === "off" ? null : refusal(err);
  if (!why) return { failed: { said } };
  try { return { failed: { said, cert: { why, pem: await look(to.engine, await reach(), to.host), ...(at ? { at } : {}) } } }; }
  catch { return { failed: { said: { error: "The server's certificate cannot be trusted.", detail: messageOf(err) } } }; }
}

async function connect({ to, password, ssh }: Order): Promise<FromWorker> {
  const { engine } = to, port = to.port || PORT[engine];
  if (!isSql(engine)) return connectDocs({ to, password, ssh });
  // PostgreSQL connects to a database or not at all, and this one is always there.
  home = to.database || (engine === "postgres" ? "postgres" : "");
  const onLost = () => say({ lost: true });
  let reach: () => Promise<Duplex> = () => direct(to.host, port);
  try {
    if (ssh) {
      const t = await tunnel(ssh);
      reach = () => t.reach(to.host, port);
      t.client.on("close", () => { if (link) onLost(); });
    }
    const more = async (database: string, lost: () => void) => ENGINE[engine]({ to: { ...to, database }, password, socket: await reach(), tls: to.tls === "off" ? null : tlsOptions(to.host, to.cert), onLost: lost });
    link = await more(home, onLost);
    const first = link;
    listen = (path, idle, failed) => relay(engine, path, reach, to.tls === "off" ? null : tlsOptions(to.host, to.cert), failed, idle);
    places.set(home, new Place(engine, lost => more(home, lost), async () => first));
    place = name => {
      const have = places.get(name);
      if (have) return have;
      const made = new Place(engine, lost => more(name, lost), async lost => {
        try { return await inTime(more(name, lost), { error: `${to.host}, port ${port} did not answer in time.` }); }
        catch (err) { throw err instanceof Unopened ? err : new Unopened(err instanceof TunnelError ? err.said : plain(err, { ...to, database: name }, port)); }
      });
      places.set(name, made);
      return made;
    };
    return { connected: { product: link.product, version: link.version } };
  } catch (err) {
    if (err instanceof TunnelError) return { failed: { said: err.said } };
    const said = plain(err, { ...to, database: home }, port);
    if (isBadPassword(err)) return { failed: { said, password: true } };
    return refused(err, said, { to, reach });
  }
}

// A socket for a program that comes with the server.
async function wide(a: Wide): Promise<string | null> {
  if (a.what === "relay") {
    const it: { relay: Relay | null; why: string | null } = { relay: null, why: null };
    it.relay = await listen!(a.path, !!a.idle, err => { it.why = err instanceof TunnelError ? err.said.error : messageOf(err); });
    relays.set(a.path, it as { relay: Relay; why: string | null });
    return null;
  }
  const it = relays.get(a.path);
  relays.delete(a.path);
  it?.relay.close();
  return it?.why ?? null;
}
async function answer(name: string | null, a: Ask | Wide | OfDocs): Promise<unknown> {
  if (docs) {
    if ("docs" in a) {
      const p = docs.answer(name ?? "", a.docs);
      if (["apply", "write", "carry", "fileStep", "copyMake", "copyPut", "copyEnd", "copyUndo", "matchStep", "whoRun"].includes(a.docs.what)) { saves.add(p); p.finally(() => saves.delete(p)).catch(() => {}); }
      return p;
    }
    if (a.what === "databases") return docs.databases();
    if (a.what === "relay" || a.what === "unrelay") return wide(a);
    if (a.what === "shut") { await docs.shut(name ?? ""); return null; }
    throw new Error("MongoDB does not take SQL.");
  }
  if ("docs" in a) throw new Error("There are no collections here.");
  if (!place) throw new Error("not connected");
  if (a.what === "relay" || a.what === "unrelay") return wide(a);
  const db = name ?? home;
  if (a.what === "shut" && db !== home) { places.get(db)?.close(); places.delete(db); return null; }
  if (isGoodbye(a) && !places.has(db)) return null;
  return place(db).answer(a);
}

hear(async m => {
  if ("connect" in m) return say(await connect(m.connect));
  if ("ask" in m) {
    try { say({ n: m.n, value: await answer(m.db, m.ask) }); }
    catch (err) { say({ n: m.n, said: err instanceof Unopened ? err.said : docs ? docWords(err, m.db ?? "") : { ...inWords(err), ...(!("docs" in m.ask) && m.ask.what === "put" && rowOf(err) ? { row: rowOf(err) } : {}) } }); }
    return;
  }
  // Not for long: a server that does not answer must not keep this here.
  await Promise.race([Promise.allSettled([docs?.stop(), ...[...places.values()].map(p => p.stop())]), new Promise(r => setTimeout(r, STOP_MS))]);
  await link?.close();
  await docs?.close();
  process.exit();
});
