// Framing for the session protocol, inside the end-to-end TLS session.
//
// Binary rather than CBOR/JSON-only: terminal output is raw bytes, and
// base64-ing every keystroke and every chunk of scrollback would add a third
// again to the traffic. Control messages stay JSON because they are rare.
//
//   [type:1][session:2][length:4][payload...]
import { EventEmitter } from "node:events";
import type { Control } from "./types/protocol.ts";

// Direction is part of the frame type. One TLS stream carries BOTH roles --
// each device hosts its own shells and drives the other's -- so an undirected
// data frame would be ambiguous: the host would feed its own output back into
// the PTY as keystrokes.
export const CONTROL = 1, DATA_IN = 2, DATA_OUT = 3;
const HEAD = 7;
export const MAX_PAYLOAD = 1 << 20;   // 1 MiB: a runaway write should fail, not OOM

export function frame(type: number, session: number, payload: Buffer | string): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const head = Buffer.allocUnsafe(HEAD);
  head.writeUInt8(type, 0);
  head.writeUInt16BE(session & 0xffff, 1);
  head.writeUInt32BE(body.length, 3);
  return Buffer.concat([head, body]);
}

export const control = (msg: Control) => frame(CONTROL, 0, JSON.stringify(msg));
export const dataIn  = (session: number, bytes: Buffer | string) => frame(DATA_IN,  session, bytes);   // keystrokes -> host
export const dataOut = (session: number, bytes: Buffer | string) => frame(DATA_OUT, session, bytes);   // output -> client

// Reads a byte stream and emits whole messages. A terminal stream arrives in
// arbitrary chunks, so partial frames are the normal case, not an edge case.
// A control message is anything at all until whoever gets it has looked.
interface Heard {
  control: [msg: unknown];
  "data-in": [session: number, bytes: Buffer];
  "data-out": [session: number, bytes: Buffer];
  error: [err: Error];
}
export class Parser extends EventEmitter<Heard> {
  buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.buf.length < HEAD) return;
      const len = this.buf.readUInt32BE(3);
      if (len > MAX_PAYLOAD) { this.emit("error", new Error(`frame too large: ${len}`)); return; }
      if (this.buf.length < HEAD + len) return;
      const type = this.buf.readUInt8(0);
      const session = this.buf.readUInt16BE(1);
      const payload = this.buf.subarray(HEAD, HEAD + len);
      if (type === CONTROL) {
        let msg: unknown;
        try { msg = JSON.parse(payload.toString()); }
        catch { this.emit("error", new Error("bad control frame")); return; }
        this.emit("control", msg);
      } else if (type === DATA_IN) {
        this.emit("data-in", session, Buffer.from(payload));
      } else if (type === DATA_OUT) {
        this.emit("data-out", session, Buffer.from(payload));
      }
      this.buf = this.buf.subarray(HEAD + len);
    }
  }
}
