// The server in .env.ssh that the SSH tests try, or null without that file.
// See .env.ssh.example. Read here and handed on, never put in the environment,
// so nothing else this test starts sees a password.
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const FILE = path.join(import.meta.dirname, "..", "..", ".env.ssh");

export interface SshServer {
  host: string;
  port: number;
  password?: { user: string; password: string };
  key?: { user: string; file: string; passphrase: string };
  kbd?: { user: string; password: string };
  jump?: string;
}

export function sshServer(): SshServer | null {
  let text: string;
  try { text = fs.readFileSync(FILE, "utf8"); } catch { return null; }
  const e: Record<string, string | undefined> = parseEnv(text);
  const v = (k: string) => e[`OWL_SSH_${k}`]?.trim() || "";
  if (!v("HOST")) return null;
  const port = Number(v("PORT") || 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`.env.ssh: OWL_SSH_PORT is not a port`);
  return {
    host: v("HOST"),
    port,
    ...(v("USER") && v("PASSWORD") ? { password: { user: v("USER"), password: v("PASSWORD") } } : {}),
    ...(v("KEY_USER") && v("KEY_FILE") ? { key: { user: v("KEY_USER"), file: v("KEY_FILE"), passphrase: v("KEY_PASSPHRASE") } } : {}),
    ...(v("KBD_USER") && v("KBD_PASSWORD") ? { kbd: { user: v("KBD_USER"), password: v("KBD_PASSWORD") } } : {}),
    ...(v("JUMP") ? { jump: v("JUMP") } : {}),
  };
}
