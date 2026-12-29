// A way to the database for a program of its own, such as pg_dump. The program
// connects to a socket in a folder that nobody else can open. From there on it is a
// connection as OwlShell makes them: through SSH where the group has that, and
// with the same check of the certificate, which those programs cannot all do.
// So the one side is plain and the other is TLS, and what they say of that is changed.
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import type { Duplex } from "node:stream";
import type { Engine } from "../types/settings.ts";

const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]), CLIENT_SSL = 0x800, BIG = 1 << 20;

// The first bytes of one side, as messages. `size` says how long the first one is, or 0 while that is not known.
class Reader {
  got = Buffer.alloc(0);
  wake: (() => void) | null = null;
  over: Error | null = null;
  s: Duplex;
  size: (b: Buffer) => number;
  constructor(s: Duplex, size: (b: Buffer) => number) { this.s = s; this.size = size; s.on("data", this.#take).on("close", this.#gone).on("error", this.#gone).resume(); }
  #take = (d: Buffer) => { this.got = Buffer.concat([this.got, d]); this.wake?.(); };
  #gone = () => { this.over ||= new Error("The connection was closed."); this.wake?.(); };
  async next(size = this.size): Promise<Buffer> {
    for (;;) {
      const n = size(this.got);
      if (n > BIG) throw new Error("That is not a database server.");
      if (n && this.got.length >= n) { const m = this.got.subarray(0, n); this.got = this.got.subarray(n); return m; }
      if (this.over) throw this.over;
      await new Promise<void>(r => { this.wake = r; });
      this.wake = null;
    }
  }
  // Nothing more is read here. What came already goes back to the stream.
  leave(): void { this.s.off("data", this.#take).off("close", this.#gone).off("error", this.#gone); this.s.pause(); if (this.got.length) this.s.unshift(this.got); }
}
const pgSize = (b: Buffer) => (b.length < 5 ? 0 : 1 + b.readUInt32BE(1)), mySize = (b: Buffer) => (b.length < 4 ? 0 : 4 + b.readUIntLE(0, 3));

// Whatever comes before TLS was not checked by anything, so nothing of it may be left to be read after.
async function secure(raw: Duplex, first: Reader, options: tls.ConnectionOptions): Promise<Duplex> {
  if (first.got.length) throw new Error("The server said more than it should before the encryption.");
  first.leave();
  return new Promise((ok, no) => { const t = tls.connect({ ...options, socket: raw }, () => { t.off("error", no).on("error", () => {}); ok(t); }); t.once("error", no); });
}

// SCRAM can also tie itself to the TLS below it. The program has none, and gives up on a server that offers that.
export function withoutPlus(m: Buffer): Buffer {
  if (m[0] !== 82 || m.readUInt32BE(5) !== 10) return m;                           // "R", of the kind that lists ways to sign in
  const ways = m.subarray(9).toString("latin1").split("\0").filter(w => w && !w.endsWith("-PLUS")), body = Buffer.from(`${ways.join("\0")}\0\0`, "latin1"), head = Buffer.from(m.subarray(0, 9));
  head.writeUInt32BE(8 + body.length, 1);
  return Buffer.concat([head, body]);
}
async function postgres(app: Duplex, raw: Duplex, options: tls.ConnectionOptions): Promise<Duplex> {
  const first = new Reader(raw, pgSize);
  raw.write(SSL_REQUEST);
  if ((await first.next(b => b.length && 1))[0] !== 83) throw new Error("The server does not offer encryption.");
  const db = await secure(raw, first, options), said = new Reader(db, pgSize), start = new Reader(app, b => (b.length < 4 ? 0 : b.readUInt32BE(0)));
  db.write(await start.next());
  start.leave();
  app.on("data", d => db.write(d)).resume();                                        // it goes on while the first answers are looked at
  try { for (;;) { const m = await said.next(); app.write(withoutPlus(m)); if (m[0] === 82 || m[0] === 69) break; } } finally { app.removeAllListeners("data").pause(); said.leave(); }
  return db;
}
// Packets are numbered, and asking for TLS is one that the program does not know of.
const shifted = (m: Buffer, by: number): Buffer => { const c = Buffer.from(m); c[3] = (c[3] + by) & 255; return c; };
async function mariadb(app: Duplex, raw: Duplex, options: tls.ConnectionOptions): Promise<Duplex> {
  const first = new Reader(raw, mySize), hello = Buffer.from(await first.next());
  if (hello[4] !== 10) { app.write(hello); throw new Error("The server let nobody in."); }
  const flags = hello.indexOf(0, 5) + 14, has = hello.readUInt16LE(flags);
  if (!(has & CLIENT_SSL)) throw new Error("The server does not offer encryption.");
  hello.writeUInt16LE(has & ~CLIENT_SSL, flags);
  app.write(hello);
  const mine = new Reader(app, mySize), reply = Buffer.from(await mine.next());
  reply[5] |= CLIENT_SSL >> 8;
  raw.write(Buffer.concat([Buffer.from([32, 0, 0, reply[3]]), reply.subarray(4, 36)]));
  const db = await secure(raw, first, options), said = new Reader(db, mySize);
  db.write(shifted(reply, 1));
  // Until one is in, or refused. After that each command begins at zero again.
  const up = (async () => { for (;;) db.write(shifted(await mine.next(), 1)); })().catch(() => { /* the end of it, below */ });
  try { for (;;) { const m = await said.next(); app.write(shifted(m, -1)); if (m[4] === 0 || m[4] === 255) break; } }
  finally { mine.over = new Error("done"); mine.wake?.(); await up; mine.leave(); said.leave(); }
  return db;
}

// pg_restore from 17 on begins with this, a server before 17 does not know it, and there is no
// way to do without. Zero means no limit, as it is anyway. In its place goes another that is
// already so by then, as long to the letter. It is one of the first things that are said.
const IDLE = "SET transaction_timeout = 0", SAME = "SET statement_timeout = 0  ";
export function swapped(m: Buffer): Buffer | null {
  return m[0] === 81 && m.length < 60 && m.subarray(5).toString("latin1").replace(/[;\s\0]+$/, "") === IDLE ? Buffer.from(m.toString("latin1").replace(IDLE, SAME), "latin1") : null;
}
async function withoutIdle(app: Duplex, db: Duplex, started: boolean): Promise<void> {
  const said = new Reader(app, pgSize);
  try {
    if (!started) db.write(await said.next(b => (b.length < 4 ? 0 : b.readUInt32BE(0))));
    for (let i = 0; i < 60; i++) { const m = await said.next(), other = swapped(m); db.write(other || m); if (other) break; }
  } finally { said.leave(); }
  app.pipe(db);
}

// MongoDB begins with TLS, so there is nothing to change on the way.
const mongodb = (_app: Duplex, raw: Duplex, options: tls.ConnectionOptions): Promise<Duplex> => secure(raw, new Reader(raw, () => 0), options);
const SECURE: Record<Engine, typeof postgres> = { postgres, mariadb, mongodb };

export interface Relay { close(): void }
// `idle`: leaves out the statement above. `path`: of the socket. `reach` opens a connection to the server.
export async function relay(engine: Engine, path: string, reach: () => Promise<Duplex>, options: tls.ConnectionOptions | null, failed: (why: Error) => void, idle = false): Promise<Relay> {
  const all = new Set<Duplex>();
  const server = net.createServer({ allowHalfOpen: false }, app => {
    const mine: Duplex[] = [app], end = () => { for (const s of mine) { s.destroy(); all.delete(s); } };
    const keep = (s: Duplex) => { mine.push(s); all.add(s); s.on("error", end).on("close", end); return s; };
    all.add(app);
    app.on("error", end).on("close", end);
    app.pause();
    (async () => {
      const raw = keep(await reach()), db = options ? keep(await SECURE[engine](app, raw, options)) : raw;
      if (app.destroyed) return end();
      db.pipe(app);
      if (idle) await withoutIdle(app, db, !!options); else app.pipe(db);
    })().catch(err => { failed(err as Error); app.end(end); });
  });
  await new Promise<void>((ok, no) => { server.once("error", no).listen(path, ok); });
  fs.chmodSync(path, 0o600);
  return { close: () => { server.close(); for (const s of all) s.destroy(); } };
}
