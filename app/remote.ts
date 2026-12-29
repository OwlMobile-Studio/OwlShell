// The session protocol: driving a shell that lives on another machine.
//
// Every device is BOTH a host (owns PTYs) and a client (drives someone else's).
// There is no server install. See docs/remote-control.md §6.
import { EventEmitter } from "node:events";
import type { Duplex } from "node:stream";
import { messageOf } from "./errors.ts";
import * as proto from "./protocol.ts";
import * as files from "./files.ts";
import type { Sessions } from "./sessions.ts";
import type { SessionInfo, SessionState, Stat } from "./types/ipc.ts";
import type { Control, HostedSession, Opened, Previewed, PutDone, Statted } from "./types/protocol.ts";
import type { TabSandbox } from "./types/settings.ts";

// A message from the other device, which is yours but may run any version. Its
// parts are looked at one by one; one that is not what it should be is as good
// as left out.
type Heard = { [K in "t" | "sid" | "id" | "cwd" | "cols" | "rows" | "name" | "since" | "seq" | "path" | "width" |
  "ext" | "part" | "last" | "data" | "sessions" | "state" | "why" | "error"]?: unknown };
const heard = (msg: unknown): Heard => (msg && typeof msg === "object" ? msg : {});
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export const SCROLLBACK_BYTES = 256 * 1024;  // replayed on reattach
export const WINDOW = 512 * 1024;            // unacked bytes before the host pauses
const PING_MS = 15_000;

// Keeps the tail of a session's output so a client that reconnects can be
// shown what it missed. Sequence numbers count bytes ever emitted.
export class Scrollback {
  limit: number;
  buf: Buffer = Buffer.alloc(0);
  seq = 0;
  constructor(limit = SCROLLBACK_BYTES) { this.limit = limit; }
  // node-pty emits strings, the wire carries bytes. Normalising here keeps the
  // sequence numbers byte-accurate, which reattach depends on.
  push(chunk: Buffer | string): Buffer {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
    this.seq += b.length;
    this.buf = Buffer.concat([this.buf, b]);
    if (this.buf.length > this.limit) this.buf = this.buf.subarray(this.buf.length - this.limit);
    return b;
  }
  get base(): number { return this.seq - this.buf.length; }   // seq of buf[0]
  since(seq: number): Buffer {
    if (seq >= this.seq) return Buffer.alloc(0);
    if (seq <= this.base) return this.buf;            // rolled off: send what we have
    return this.buf.subarray(seq - this.base);
  }
}

// ---------------------------------------------------------------- host side
// What this machine exposes to peers. Lives for the life of the APP, not of a
// connection: a session must keep running, and keep recording, while the
// controlling device is away. That is the whole reason this exists rather than
// SSH. See docs/remote-control.md §6.
interface Hosted { sid: number; localId: string; sb: Scrollback; acked: number; paused: boolean; name: string }
type NewShell = { cwd?: string; cols?: number; rows?: number; name?: string };
interface HostedEvents {
  out: [sid: number, bytes: Buffer];
  state: [sid: number, state: SessionState];
  closed: [sid: number];
}

export class HostedSessions extends EventEmitter<HostedEvents> {
  sessions: Sessions;
  open = new Map<number, Hosted>();
  nextId = 1;
  constructor(sessions: Sessions) { super(); this.sessions = sessions; }

  create(opts: NewShell, sandbox: TabSandbox | null): { sid: number; info: SessionInfo; entry: Hosted } {
    const info = this.sessions.create({ ...opts, sandbox });
    const sid = this.nextId++;
    const entry: Hosted = { sid, localId: info.id, sb: new Scrollback(), acked: 0, paused: false,
                    name: opts.name || "shell" };
    this.open.set(sid, entry);

    // These listeners are NEVER removed while the session lives. Output keeps
    // landing in the scrollback with nobody connected, which is what makes
    // reattach able to show what was missed.
    const onData = (id: string, chunk: string) => {
      if (id !== entry.localId) return;
      const bytes = entry.sb.push(chunk);
      this.emit("out", sid, bytes);
    };
    const onState = (id: string, state: SessionState) => { if (id === entry.localId) this.emit("state", sid, state); };
    const onExit = (id: string) => {
      if (id !== entry.localId) return;
      this.sessions.off("data", onData); this.sessions.off("state", onState); this.sessions.off("exit", onExit);
      this.open.delete(sid);
      this.emit("closed", sid);
    };
    this.sessions.on("data", onData);
    this.sessions.on("state", onState);
    this.sessions.on("exit", onExit);
    return { sid, info, entry };
  }

  list(): HostedSession[] {
    return [...this.open.values()].map(e => {
      const s = this.sessions.get(e.localId);
      return { sid: e.sid, name: e.name, cwd: s?.cwd, state: s?.state, seq: e.sb.seq };
    });
  }
  get(sid: number): Hosted | undefined { return this.open.get(sid); }
}

// One connection's view of HostedSessions. Disposable: when the link drops this
// goes away and the sessions do not.
interface HostOptions {
  hosted: HostedSessions;
  peer: string;                      // its pin
  allow?: boolean;
  sandboxFor?: () => TabSandbox | null;
}
interface HostEvents {
  opened: [{ sid: number; peer: string }];
  pause: [id: string];
  resume: [id: string];
  gone: [];
}

export class RemoteHost extends EventEmitter<HostEvents> {
  stream: Duplex;
  hosted: HostedSessions;
  peer: string;
  allow: boolean;
  sandboxFor: () => TabSandbox | null;
  parser = new proto.Parser();
  puts = new Map<number, Buffer[]>();          // images on their way in
  onOut: (sid: number, bytes: Buffer) => void;
  onState: (sid: number, state: SessionState) => void;
  onClosed: (sid: number) => void;
  timer: NodeJS.Timeout;
  errWindow = 0;
  errCount = 0;
  down = false;

  constructor(stream: Duplex, { hosted, peer, allow = false, sandboxFor = () => null }: HostOptions) {
    super();
    this.stream = stream;
    this.hosted = hosted;
    this.peer = peer;
    this.allow = allow;
    this.sandboxFor = sandboxFor;
    this.parser.on("control", m => this.#onControl(heard(m)));
    this.parser.on("data-in", (sid, bytes) => this.#onData(sid, bytes));
    this.parser.on("error", e => { this.#fail(e.message); try { stream.destroy(); } catch {} });
    stream.on("data", c => this.parser.push(c));
    stream.on("close", () => this.shutdown());

    // forward live output of every hosted session over THIS link
    this.onOut = (sid, bytes) => {
      const e = this.hosted.get(sid);
      if (!e) return;
      try { this.stream.write(proto.dataOut(sid, bytes)); } catch {}
      if (!e.paused && e.sb.seq - e.acked > WINDOW) { e.paused = true; this.emit("pause", e.localId); }
    };
    this.onState = (sid, state) => this.#send({ t: "state", sid, state });
    this.onClosed = sid => this.#send({ t: "closed", sid });
    hosted.on("out", this.onOut);
    hosted.on("state", this.onState);
    hosted.on("closed", this.onClosed);

    this.timer = setInterval(() => this.#send({ t: "ping" }), PING_MS);
    this.timer.unref?.();
  }

  #send(msg: Control): void { try { this.stream.write(proto.control(msg)); } catch {} }

  // Belt and braces after the loop above: however a future bug arrives, a
  // refusal storm must not be able to saturate the relay.
  #fail(why: string, sid?: number): void {
    const now = Date.now();
    if (now - this.errWindow > 10_000) { this.errWindow = now; this.errCount = 0; }
    if (++this.errCount > 20) return;
    this.#send({ t: "error", why, sid });
  }

  #onControl(m: Heard): void {
    // Replies belonging to the client half that shares this stream. Must be
    // dropped BEFORE the allow check: when both devices refuse to host, each
    // answering the other's error with an error loops until the relay rate
    // limits them both off. (It did.)
    switch (m.t) {
      case "opened": case "attached": case "sessions": case "state":
      case "closed": case "error": case "statted": case "previewed":
      case "put-done": return;
    }
    if (!this.allow && m.t !== "ping" && m.t !== "pong") {
      return this.#fail("remote control is disabled on this device");
    }
    const sid = num(m.sid);
    const e = sid !== undefined ? this.hosted.get(sid) : undefined;
    switch (m.t) {
      case "ping": return this.#send({ t: "pong" });
      case "pong": return;
      case "list": return this.#send({ t: "sessions", sessions: this.hosted.list() });
      case "open": {
        let made;
        try { made = this.hosted.create(
          { cwd: str(m.cwd), cols: num(m.cols), rows: num(m.rows), name: str(m.name) }, this.sandboxFor()); }
        catch (err) { return this.#fail(messageOf(err)); }
        this.#send({ t: "opened", sid: made.sid, cwd: made.info.cwd,
                     state: made.info.state, sandbox: made.info.sandbox });
        this.emit("opened", { sid: made.sid, peer: this.peer });
        return;
      }
      case "attach": {
        if (!e) return this.#fail("no such session", sid);
        const since = num(m.since) || 0;
        const missed = e.sb.since(since);
        this.#send({ t: "attached", sid: e.sid, seq: e.sb.seq,
                     replayed: missed.length, truncated: since < e.sb.base });
        if (missed.length) this.stream.write(proto.dataOut(e.sid, missed));
        return;
      }
      case "resize": {
        const cols = num(m.cols), rows = num(m.rows);
        if (e && cols !== undefined && rows !== undefined) this.hosted.sessions.resize(e.localId, cols, rows);
        return;
      }
      case "signal": if (e) this.hosted.sessions.interrupt(e.localId); return;
      case "ack": {
        const seq = num(m.seq);
        if (!e || seq === undefined) return;
        e.acked = seq;
        if (e.paused && e.sb.seq - e.acked < WINDOW) { e.paused = false; this.emit("resume", e.localId); }
        return;
      }
      case "close": if (e) this.hosted.sessions.close(e.localId); return;

      // Looking at a file. No new privilege: a peer that may open a session
      // here can already cat anything this account can read. The sandbox is
      // the real boundary and files.ts enforces it.
      case "stat": {
        if (!e) return this.#fail("no such session", sid);
        const id = num(m.id), path = str(m.path);
        if (id === undefined || path === undefined) return this.#fail("not a request");
        let r: Stat;
        try { r = files.stat(this.hosted.sessions.get(e.localId), path); }
        catch { r = { exists: false }; }   // a hover must never raise an error
        return this.#send({ t: "statted", id, sid: e.sid, path, ...r });
      }
      // Receiving a pasted image. Chunked, because a screenshot of a 4K
      // display is megabytes and one frame will not hold it.
      case "put": {
        if (!e) return this.#fail("no such session", sid);
        const id = num(m.id), data = str(m.data);
        if (id === undefined || data === undefined) return this.#fail("not a request");
        if (m.part === 0) this.puts.set(id, []);
        const parts = this.puts.get(id);
        if (!parts) return this.#send({ t: "put-done", id, error: "upload was interrupted" });
        parts.push(Buffer.from(data, "base64"));
        if (!m.last) return;
        this.puts.delete(id);
        try {
          const r = files.writeImage(this.hosted.sessions.get(e.localId), Buffer.concat(parts), str(m.ext));
          return this.#send({ t: "put-done", id, path: r.path, bytes: r.bytes });
        } catch (err) {
          return this.#send({ t: "put-done", id, error: messageOf(err) });
        }
      }
      case "preview": {
        if (!e) return this.#fail("no such session", sid);
        const id = num(m.id), path = str(m.path);
        if (id === undefined || path === undefined) return this.#fail("not a request");
        try {
          const r = files.preview(this.hosted.sessions.get(e.localId), path, { width: num(m.width) });
          return this.#send({ t: "previewed", id, sid: e.sid, path, ...r });
        } catch (err) {
          return this.#send({ t: "previewed", id, sid: e.sid, path, error: messageOf(err) });
        }
      }
      default: return this.#fail(`unknown message ${m.t}`);
    }
  }

  #onData(sid: number, bytes: Buffer): void {
    if (!this.allow) return;
    const e = this.hosted.get(sid);
    if (e) this.hosted.sessions.write(e.localId, bytes);
  }

  // Drops only this link's wiring. The sessions, and their scrollbacks, carry on.
  shutdown(): void {
    if (this.down) return;
    this.down = true;
    clearInterval(this.timer);
    this.hosted.off("out", this.onOut);
    this.hosted.off("state", this.onState);
    this.hosted.off("closed", this.onClosed);
    this.emit("gone");
  }
}

// -------------------------------------------------------------- client side
// Drives sessions that live on another machine.
interface ClientEvents {
  data: [sid: number, bytes: Buffer];
  state: [sid: number, state: SessionState];
  closed: [sid: number];
  "remote-error": [why: string];
  gone: [];
}
interface Waiting { resolve: (m: Heard) => void; reject: (err: Error) => void }

export class RemoteClient extends EventEmitter<ClientEvents> {
  stream: Duplex;
  seq = new Map<number, number>();     // sid -> bytes received
  reqId = 0;                           // file requests are matched by id, not by path
  pending = new Map<string, Waiting>();
  parser = new proto.Parser();

  constructor(stream: Duplex) {
    super();
    this.stream = stream;
    this.parser.on("control", m => this.#onControl(heard(m)));
    this.parser.on("data-out", (sid, bytes) => {
      const seq = (this.seq.get(sid) || 0) + bytes.length;
      this.seq.set(sid, seq);
      this.emit("data", sid, bytes);
      this.#send({ t: "ack", sid, seq });
    });
    // An oversized or malformed frame must end the link, never take the
    // process with it: Parser emits "error", which is fatal if unhandled.
    this.parser.on("error", e => {
      this.emit("remote-error", e.message);
      try { stream.destroy(); } catch {}
    });
    stream.on("data", c => this.parser.push(c));
    stream.on("close", () => this.emit("gone"));
  }

  #send(msg: Control): void { try { this.stream.write(proto.control(msg)); } catch {} }

  #onControl(m: Heard): void {
    const sid = num(m.sid);
    if (m.t === "ping") return this.#send({ t: "pong" });
    if (m.t === "put-done") {
      const r = this.pending.get(`put:${m.id}`);
      if (r) { this.pending.delete(`put:${m.id}`); m.error ? r.reject(new Error(String(m.error))) : r.resolve(m); }
      return;
    }
    if (m.t === "statted" || m.t === "previewed") {
      const r = this.pending.get(`${m.t}:${m.id}`);
      if (r) { this.pending.delete(`${m.t}:${m.id}`); r.resolve(m); }
      return;
    }
    if (m.t === "opened" || m.t === "attached" || m.t === "sessions") {
      const key = m.t === "sessions" ? "list" : `${m.t}:${sid ?? ""}`;
      const r = this.pending.get(key) || this.pending.get(m.t);
      if (r) { this.pending.delete(key); this.pending.delete(m.t); r.resolve(m); }
      const seq = num(m.seq);
      if (m.t === "attached" && sid !== undefined && seq !== undefined) this.seq.set(sid, seq);
    }
    if (m.t === "error") {
      const why = String(m.why);
      // Session errors must not reject in-flight file requests, which carry
      // their own ids and answer separately.
      for (const [k, r] of this.pending) {
        if (k.startsWith("statted:") || k.startsWith("previewed:") || k.startsWith("put:")) continue;
        this.pending.delete(k); r.reject(new Error(why));
      }
      this.emit("remote-error", why);
    }
    if (sid === undefined) return;
    if (m.t === "state") this.emit("state", sid, m.state as SessionState);     // only drawn, as a dot
    if (m.t === "closed") { this.seq.delete(sid); this.emit("closed", sid); }
  }

  // What comes back is taken to be the answer to what was asked: it is shown,
  // or sent back to the device it came from.
  #ask<T>(key: string, msg: Control | null, ms = 10_000): Promise<T> {
    return new Promise((resolve, reject) => {
      this.pending.set(key, { resolve: m => resolve(m as T), reject });
      if (msg) this.#send(msg);
      setTimeout(() => { if (this.pending.delete(key)) reject(new Error(`${msg ? msg.t : key} timed out`)); }, ms).unref?.();
    });
  }

  async list(): Promise<HostedSession[]> {
    const { sessions } = await this.#ask<Heard>("list", { t: "list" });
    return Array.isArray(sessions) ? sessions.filter(s => num(heard(s).sid) !== undefined) : [];
  }
  stat(sid: number, p: string): Promise<Statted> {
    const id = ++this.reqId;
    return this.#ask(`statted:${id}`, { t: "stat", id, sid, path: p }, 5_000);
  }
  preview(sid: number, p: string, width?: number): Promise<Previewed> {
    const id = ++this.reqId;
    return this.#ask(`previewed:${id}`, { t: "preview", id, sid, path: p, width }, 30_000);
  }
  open(opts: NewShell = {}): Promise<Opened> { return this.#ask("opened", { t: "open", cols: 80, rows: 24, ...opts }); }
  attach(sid: number): Promise<unknown> { return this.#ask(`attached:${sid}`, { t: "attach", sid, since: this.seq.get(sid) || 0 }); }
  write(sid: number, bytes: Buffer): void { this.stream.write(proto.dataIn(sid, bytes)); }

  // Paced on purpose. The relay allows 200 frames per 10 s and DESTROYS the
  // connection past that, so a big paste sent flat out would drop the link
  // mid-upload. Each chunk is ~16 wire frames; one per 900 ms stays under the
  // limit with room left for the terminal itself.
  async put(sid: number, buf: Buffer, ext = "png"): Promise<PutDone> {
    const id = ++this.reqId;
    const CHUNK = 512 * 1024, GAP = 900;
    const total = Math.max(1, Math.ceil(buf.length / CHUNK));
    const done = this.#ask<PutDone>(`put:${id}`, null, 20_000 + total * GAP);
    for (let i = 0; i < total; i++) {
      this.#send({ t: "put", id, sid, ext, part: i, last: i === total - 1,
                      data: buf.subarray(i * CHUNK, (i + 1) * CHUNK).toString("base64") });
      if (i < total - 1) await new Promise(r => setTimeout(r, GAP));
    }
    return done;
  }
  resize(sid: number, cols: number, rows: number): void { this.#send({ t: "resize", sid, cols, rows }); }
  interrupt(sid: number): void { this.#send({ t: "signal", sid, sig: "SIGINT" }); }
  close(sid: number): void { this.#send({ t: "close", sid }); }
}
