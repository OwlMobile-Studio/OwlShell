#!/usr/bin/env node
// OwlShell relay. Runs on your VPS. Moves opaque frames between your devices.
//
// It is UNTRUSTED by design: it terminates the outer TLS and never the inner
// one, so it sees ciphertext and routing metadata, never terminal content.
// If this process ever needs to parse a payload, the design has gone wrong.
// See docs/remote-control.md §2 and §5.
"use strict";
const https = require("node:https");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PORT = +(process.env.OWL_RELAY_PORT || 8443);
const DIR = process.env.OWL_RELAY_DIR || __dirname;
const MAX_FRAME = 64 * 1024;
const IDLE_MS = 90_000;
const RATE_FRAMES = 200;      // per device
const RATE_WINDOW_MS = 10_000;

const log = (...a) => console.log(new Date().toISOString(), ...a);

const pinOf = certPem => crypto.createHash("sha256")
  .update(new crypto.X509Certificate(certPem).publicKey.export({ type: "spki", format: "der" }))
  .digest("base64url").slice(0, 26);

// Allowlist: one pin per line, # comments. Abuse control, NOT the security
// boundary -- that is the devices' own pinning of each other.
function loadAllowlist() {
  const file = path.join(DIR, "allowlist.txt");
  try {
    const pins = new Set(fs.readFileSync(file, "utf8").split("\n")
      .map(l => l.split("#")[0].trim()).filter(Boolean));
    log(`allowlist: ${pins.size} device(s)`);
    return pins;
  } catch {
    log(`allowlist: ${file} missing -- refusing every connection`);
    return new Set();
  }
}
let allow = loadAllowlist();
process.on("SIGHUP", () => { allow = loadAllowlist(); });

// ---- minimal RFC 6455 server frame handling (no dependency)
const MAGIC = "258EAFA5-E914-47DA-95CA-5AB0DC85B11C";
const accept = k => crypto.createHash("sha1").update(k + MAGIC).digest("base64");

function encode(payload) {
  const data = Buffer.from(payload);
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x81; // FIN + text
  return Buffer.concat([head, data]);
}

function* decode(buf) {
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off + 1];
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f, p = off + 2;
    if (len === 126) { if (p + 2 > buf.length) return yield { need: off }; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (p + 8 > buf.length) return yield { need: off }; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    if (len > MAX_FRAME) return yield { oversize: true };
    const mask = masked ? buf.subarray(p, p + 4) : null;
    if (masked) p += 4;
    if (p + len > buf.length) return yield { need: off };
    const data = Buffer.from(buf.subarray(p, p + len));
    if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
    yield { opcode: buf[off] & 0x0f, data };
    off = p + len;
  }
  yield { need: off };
}

// ---- state: one map, nothing else
const peers = new Map();  // pin -> socket

function announce(pin, online) {
  const msg = encode(JSON.stringify({ t: "PEER", pin, online }));
  for (const [p, sock] of peers) if (p !== pin) sock.write(msg);
}

const identity = {
  key: fs.readFileSync(path.join(DIR, "relay.key")),
  cert: fs.readFileSync(path.join(DIR, "relay.crt")),
};

const server = https.createServer({
  ...identity,
  requestCert: true,        // devices authenticate with their own certificate
  rejectUnauthorized: false, // no CA: we pin against the allowlist instead
});

server.on("upgrade", (req, socket) => {
  const cert = socket.getPeerX509Certificate?.();
  const pin = cert ? pinOf(cert.toString()) : null;
  const bail = why => {
    log(`refused (${why})${pin ? " pin=" + pin : ""} from ${socket.remoteAddress}`);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  };
  if (!pin) return bail("no client certificate");
  if (!allow.has(pin)) return bail("not in allowlist");
  if (peers.has(pin)) return bail("already connected");

  const key = req.headers["sec-websocket-key"];
  if (!key) return bail("bad upgrade");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n" +
               "Connection: Upgrade\r\nSec-WebSocket-Accept: " + accept(key) + "\r\n\r\n");

  peers.set(pin, socket);
  log(`connected pin=${pin} (${peers.size} online)`);
  socket.write(encode(JSON.stringify({ t: "READY", peers_online: [...peers.keys()].filter(p => p !== pin) })));
  announce(pin, true);

  let buf = Buffer.alloc(0);
  let count = 0, windowStart = Date.now();
  socket.setTimeout(IDLE_MS, () => socket.destroy());

  socket.on("data", chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (const f of decode(buf)) {
      if (f.oversize) { log(`pin=${pin} oversize frame`); return socket.destroy(); }
      if (f.need !== undefined) { buf = buf.subarray(f.need); break; }
      if (f.opcode === 0x8) return socket.destroy();
      if (f.opcode === 0x9) { socket.write(Buffer.from([0x8a, 0])); continue; }
      if (f.opcode !== 0x1 && f.opcode !== 0x2) continue;

      const now = Date.now();
      if (now - windowStart > RATE_WINDOW_MS) { windowStart = now; count = 0; }
      if (++count > RATE_FRAMES) { log(`pin=${pin} rate limited`); return socket.destroy(); }

      let msg;
      try { msg = JSON.parse(f.data.toString()); } catch { continue; }
      if (msg.t !== "FRAME" || typeof msg.to !== "string") continue;
      const target = peers.get(msg.to);
      if (!target) continue;   // offline: the sender retries, we do not queue
      // payload is forwarded untouched and unparsed. This is the whole job.
      target.write(encode(JSON.stringify({ t: "FRAME", from: pin, payload: msg.payload })));
    }
  });

  const gone = () => {
    if (peers.get(pin) === socket) {
      peers.delete(pin);
      log(`disconnected pin=${pin} (${peers.size} online)`);
      announce(pin, false);
    }
  };
  socket.on("close", gone);
  socket.on("error", gone);
});

server.listen(PORT, () => log(`relay listening on :${PORT}`));
