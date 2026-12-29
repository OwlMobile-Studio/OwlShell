// Talking to the relay, and through it to another device.
//
// Two independent TLS sessions (docs/remote-control.md §5):
//   outer  device <-> relay   so the network sees nothing
//   inner  device <-> device  so the RELAY sees nothing
// Both are TLS 1.3 from Node's standard library. No third-party crypto.
import tls from "node:tls";
import https from "node:https";
import crypto from "node:crypto";
import { Duplex } from "node:stream";
import { EventEmitter } from "node:events";
import { verifyPeer } from "./identity.ts";
import type { Identity, TrustStore } from "./identity.ts";

const MAGIC = "258EAFA5-E914-47DA-95CA-5AB0DC85B11C";

// ---- client-side RFC 6455 framing (client frames must be masked)
function encode(payload: string): Buffer {
  const data = Buffer.from(payload);
  const len = data.length;
  const mask = crypto.randomBytes(4);
  let head: Buffer;
  if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x81;
  const masked = Buffer.from(data);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
  return Buffer.concat([head, mask, masked]);
}

type Frame = { opcode: number; data: Buffer; rest?: undefined } | { rest: number };
function* decode(buf: Buffer): Generator<Frame> {
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off + 1];
    let len = b1 & 0x7f, p = off + 2;
    if (len === 126) { if (p + 2 > buf.length) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (p + 8 > buf.length) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    if ((b1 & 0x80) !== 0) p += 4;               // server must not mask, tolerate it
    if (p + len > buf.length) break;
    yield { opcode: buf[off] & 0x0f, data: Buffer.from(buf.subarray(p, p + len)) };
    off = p + len;
  }
  yield { rest: off };
}

const DEBUG = !!process.env.OWL_DEBUG;
// 32 KiB -> 43.7 KiB of base64, comfortably inside the relay's 64 KiB frame
// limit once the JSON envelope is counted.
const WIRE_CHUNK = 32 * 1024;
const EARLY_MAX = 32;   // opening flight only; not a mailbox

// What the relay says. It is a server, so every part is looked at.
type Said = Partial<Record<"t" | "peers_online" | "pin" | "online" | "from" | "payload", unknown>>;

interface Options {
  host: string;
  port: number;
  identity: Pick<Identity, "cert" | "key">;
  trust: Pick<TrustStore, "trusts">;
  localOnly?: () => boolean;
}
interface Heard {
  ready: [pins: string[]];
  peer: [pin: string, online: boolean];
  unsolicited: [pin: string];
  disconnected: [];
  error: [err: Error];
}

export class RelayClient extends EventEmitter<Heard> {
  host: string;
  port: number;
  identity: Options["identity"];
  trust: Options["trust"];
  localOnly: () => boolean;
  early = new Map<string, Buffer[]>();    // frames received before their tunnel existed
  online = new Set<string>();
  tunnels = new Map<string, { wire: Duplex; secure: tls.TLSSocket }>();   // by the peer's pin
  sock: Duplex | null = null;

  constructor({ host, port, identity, trust, localOnly = () => false }: Options) {
    // Checked at dial time, not stored, so flipping the switch takes effect on
    // the next attempt without wiring up a listener.
    super();
    this.host = host;
    this.port = port;
    this.identity = identity;
    this.trust = trust;
    this.localOnly = localOnly;
  }

  connect(): Promise<this> {
    if (this.localOnly()) {
      return Promise.reject(Object.assign(
        new Error("Local only is on: this device is not connecting to the relay"),
        { code: "ELOCALONLY" }));
    }
    return new Promise((resolve, reject) => {
      const req = https.request({
        host: this.host, port: this.port, path: "/",
        key: this.identity.key, cert: this.identity.cert,
        rejectUnauthorized: false,        // the relay is pinned, not CA-verified
        headers: {
          Connection: "Upgrade", Upgrade: "websocket",
          "Sec-WebSocket-Key": crypto.randomBytes(16).toString("base64"),
          "Sec-WebSocket-Version": "13",
        },
      });
      req.on("upgrade", (_res, socket) => {
        this.sock = socket;
        let buf: Buffer = Buffer.alloc(0);
        socket.on("data", (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          for (const f of decode(buf)) {
            if (f.rest !== undefined) { buf = buf.subarray(f.rest); break; }
            if (f.opcode === 0x8) { socket.destroy(); return; }
            let m: unknown; try { m = JSON.parse(f.data.toString()); } catch { continue; }
            if (m && typeof m === "object") this.#onMessage(m);
          }
        });
        socket.on("close", () => this.emit("disconnected"));
        socket.on("error", e => this.emit("error", e));
        resolve(this);
      });
      req.on("error", reject);
      req.on("response", r => reject(new Error(`relay refused: HTTP ${r.statusCode}`)));
      req.end();
    });
  }

  #onMessage(m: Said): void {
    if (m.t === "READY") {
      const pins: unknown[] = Array.isArray(m.peers_online) ? m.peers_online : [];
      this.online = new Set(pins.filter(p => typeof p === "string"));
      this.emit("ready", [...this.online]);
    }
    else if (m.t === "PEER" && typeof m.pin === "string") {
      m.online ? this.online.add(m.pin) : this.online.delete(m.pin);
      if (!m.online) { this.tunnels.get(m.pin)?.wire.push(null); this.early.delete(m.pin); }
      this.emit("peer", m.pin, !!m.online);
    }
    else if (m.t === "FRAME" && typeof m.from === "string" && typeof m.payload === "string") {
      const t = this.tunnels.get(m.from);
      if (t) { t.wire.push(Buffer.from(m.payload, "base64")); return; }
      // The peer dialled first and its ClientHello got here before we built a
      // tunnel. Dropping it stalls the handshake forever, so hold the opening
      // flight until secureTo() picks it up. Bounded: an unknown peer must not
      // be able to make us buffer.
      const q = this.early.get(m.from) ?? [];
      const first = !this.early.has(m.from);
      if (first) this.early.set(m.from, q);
      if (q.length < EARLY_MAX) q.push(Buffer.from(m.payload, "base64"));
      // Queue BEFORE announcing. The listener calls secureTo() synchronously,
      // which drains this queue -- announce first and it drains an empty one,
      // then the handshake's opening flight lands in a detached array and the
      // connection hangs with no error anywhere.
      if (first) this.emit("unsolicited", m.from);
    }
  }

  #send(obj: object): void { this.sock?.write(encode(JSON.stringify(obj))); }

  // A Duplex whose bytes travel as relay frames. TLS runs on top of this, so
  // the relay carries TLS records it cannot read.
  #wire(peerPin: string): Duplex {
    const self = this;
    return new Duplex({
      read() {},
      write(chunk: Buffer, _enc, cb) {
        if (DEBUG) console.error(`[wire ->${peerPin.slice(0, 6)}] ${chunk.length}b`);
        // The relay drops a connection whose frame exceeds MAX_FRAME, and the
        // frame carries base64 (+1/3) inside a small JSON envelope. One write
        // bigger than that would kill the link, so split here rather than
        // trusting every caller to be small. Terminal chunks never hit this;
        // a file does, and so does `cat` on a large file.
        for (let i = 0; i < chunk.length; i += WIRE_CHUNK) {
          self.#send({ t: "FRAME", to: peerPin,
                       payload: chunk.subarray(i, i + WIRE_CHUNK).toString("base64") });
        }
        cb();
      },
    });
  }

  // Open the inner, end-to-end session. `initiator` picks the TLS role; the
  // two devices must disagree, so the dialling side is the client.
  secureTo(peerPin: string, { initiator = true } = {}): Promise<tls.TLSSocket> {
    return new Promise((resolve, reject) => {
      const wire = this.#wire(peerPin);
      const opts = {
        key: this.identity.key, cert: this.identity.cert,
        rejectUnauthorized: false,            // pinning replaces CA validation
      };
      const secure = initiator
        ? tls.connect({ socket: wire, ...opts, checkServerIdentity: () => undefined })
        : new tls.TLSSocket(wire, { ...opts, isServer: true, requestCert: true, rejectUnauthorized: false });

      this.tunnels.set(peerPin, { wire, secure });

      // Whatever arrived before we were ready belongs to this handshake.
      const early = this.early.get(peerPin);
      if (early) { this.early.delete(peerPin); for (const b of early) wire.push(b); }

      const settle = () => {
        // THE security boundary. Without this the connection is unauthenticated.
        const v = verifyPeer(secure, pin => this.trust.trusts(pin));
        if (!v.ok) { secure.destroy(); this.tunnels.delete(peerPin); return reject(new Error(v.reason)); }
        if (v.pin !== peerPin) {
          secure.destroy(); this.tunnels.delete(peerPin);
          return reject(new Error(`wrong peer: expected ${peerPin}, got ${v.pin}`));
        }
        resolve(secure);
      };

      if (DEBUG) {
        const tag = `${initiator ? "client" : "server"}->${peerPin.slice(0, 6)}`;
        wire.on("data", c => console.error(`[tls ${tag}] out ${c.length}b`));
        secure.on("error", e => console.error(`[tls ${tag}] error ${e.message}`));
        secure.on("secure", () => console.error(`[tls ${tag}] secure`));
        secure.on("secureConnect", () => console.error(`[tls ${tag}] secureConnect`));
      }
      initiator ? secure.once("secureConnect", settle) : secure.once("secure", settle);
      secure.once("error", e => { this.tunnels.delete(peerPin); reject(e); });
      setTimeout(() => reject(new Error("handshake timed out")), 15_000).unref?.();
    });
  }

  close(): void { try { this.sock?.destroy(); } catch {} }
}
