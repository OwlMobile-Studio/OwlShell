// A socket that only you can open, for a small program of ours that something
// else started: the one that answers ssh, and the one that agents ask. One line
// of JSON goes in and one answer comes back. Any program of yours can reach
// it, so what arrives is unknown until it was looked at.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export class LocalSocket {
  answer: (asked: unknown) => Promise<object | null>;
  max: number;
  server: net.Server | null = null;
  dir = "";
  file = "";
  constructor(answer: (asked: unknown) => Promise<object | null>, max = 64 * 1024) { this.answer = answer; this.max = max; }

  // Where it is. Throws when there is nowhere to put it.
  listen(): string {
    if (this.server) return this.file;
    if (process.platform === "win32") {
      // Windows has no socket in a folder, only a named pipe, by a name nobody
      // can guess. Other users may only read one, and nothing is said here
      // until a line was written.
      this.file = `\\\\.\\pipe\\owlshell-${randomBytes(16).toString("hex")}`;
    } else {
      // mkdtemp makes it readable by you alone.
      this.dir = fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), "owlshell-"));
      this.file = path.join(this.dir, "ask");
    }
    this.server = net.createServer(c => {
      let line = "";
      c.setEncoding("utf8");
      c.on("error", () => {});
      c.on("data", async (d: string) => {
        line += d;
        if (line.length > this.max) return c.destroy();
        if (!line.includes("\n")) return;
        c.removeAllListeners("data");
        let reply: object | null = null;
        try { reply = await this.answer(JSON.parse(line)); } catch { /* an empty answer */ }
        c.end(JSON.stringify(reply || {}));
      });
    });
    this.server.on("error", () => {});
    this.server.listen(this.file);
    process.once("exit", () => this.stop());         // nothing is left lying around
    return this.file;
  }
  stop(): void {
    this.server?.close();
    this.server = null;
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
