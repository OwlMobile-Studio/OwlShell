// Answers ssh's questions with a saved password or passphrase, and learns one
// that was typed and worked. See docs/ssh.md §3.
//
// The trap: ssh sends every question to the helper, a jump host's included.
// Only two are ever answered, and only when they are word for word about the
// server this tab is for. All others go to the person.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { LocalSocket } from "../localsocket.ts";
import type { Server } from "../types/settings.ts";
import type { Secrets } from "../secrets.ts";

type ServerSecret = "password" | "passphrase";

const WIN = process.platform === "win32";
// What ssh starts to ask. Windows runs no shell script, so there it is a small
// program built from askpass.c: see scripts/askpass.js.
const ASKER = path.join(import.meta.dirname, WIN ? "askpass.exe" : "askpass.sh");
const NO_ASKER = "askpass.exe is not built. Run npm run build:askpass, with the C++ tools of Visual Studio.";
// Run once ssh has signed in. Windows' ssh hands it to cmd.exe, which knows
// %VAR% and not $VAR; ssh itself turns %% into %.
const SIGNED_IN = WIN ? '"%%SSH_ASKPASS%%" --signed-in' : '"$SSH_ASKPASS" --signed-in';

// Which saved thing a question is after, or null. ssh cuts long names short.
export function kindOf(prompt: string, { user, host, keyFile, auth }: Pick<Server, "user" | "host" | "keyFile" | "auth">): ServerSecret | null {
  if (auth === "password") {
    const h = host.toLowerCase();
    if (prompt === `${user.slice(0, 30)}@${h.slice(0, 128)}'s password: `) return "password";
    // Through PAM. After the brackets it is the server's own wording, which
    // may be asking for a one-time code.
    const start = `(${user}@${h}) `;
    if (prompt.startsWith(start) && /^password( for [^:]*)?: ?$/i.test(prompt.slice(start.length))) return "password";
  }
  if (auth === "key" && keyFile && prompt === `Enter passphrase for key '${keyFile.slice(0, 100)}': `) return "passphrase";
  return null;
}

// One connection, until it has signed in.
interface Job { target: Server; pid: number | null; given: Set<ServerSecret>; typed: Map<ServerSecret, string> }
// What the helper sends. Any program of yours can reach the socket.
type Asked = Partial<Record<"token" | "asker" | "above" | "prompt" | "typed" | "signedIn", unknown>>;
type Reply = { answer?: string; keep?: true };
// What to add to ssh, and what to tell when it starts and ends.
export interface Ask { args: string[]; env: Record<string, string>; started: (pid: number) => void; ended: () => void }

export class Askpass {
  secrets: Secrets;
  onSaved: () => unknown;
  jobs = new Map<unknown, Job>();    // by token
  socket = new LocalSocket(m => this.answer(m as Asked));

  asker: string;
  constructor(secrets: Secrets, onSaved: () => unknown = () => {}, asker = ASKER) {
    this.secrets = secrets;
    this.onSaved = onSaved;
    this.asker = asker;
  }

  // Whether what is typed for a server can be remembered.
  status(): { ok: boolean; why: string | null } {
    const s = this.secrets.status();
    if (s.ok && !fs.existsSync(this.asker)) return { ok: false, why: NO_ASKER };
    return s;
  }

  // For one connection: what to add to ssh, and hooks for its start and end.
  // Null when there is nothing it could do, so ssh asks in the tab by itself.
  begin(target: Server): Ask | null {
    if (target.auth === "agent" || !this.status().ok) return null;
    let sock: string;
    try { sock = this.socket.listen(); } catch { return null; }
    const token = randomBytes(24).toString("hex");
    const job: Job = { target, pid: null, given: new Set(), typed: new Map() };
    this.jobs.set(token, job);
    const end = () => { this.jobs.delete(token); };
    return {
      // Runs here once ssh has signed in, which is how we know what was typed
      // was right. It takes the place of a LocalCommand in ~/.ssh/config.
      args: ["-o", "PermitLocalCommand=yes", "-o", `LocalCommand=${SIGNED_IN}`],
      env: {
        SSH_ASKPASS: this.asker, SSH_ASKPASS_REQUIRE: "force",
        OWL_ASKPASS_NODE: process.execPath, OWL_ASKPASS_JS: path.join(import.meta.dirname, "helper.js"),
        OWL_ASKPASS_SOCK: sock, OWL_ASKPASS_TOKEN: token,
      },
      started: pid => { job.pid = pid; },
      ended: end,
    };
  }

  async answer({ token, asker, above, prompt, typed, signedIn }: Asked): Promise<Reply> {
    const job = this.jobs.get(token);
    if (!job) return {};
    const { target } = job;
    if (signedIn) {
      if (asker !== job.pid && !this.#under(asker, above, job.pid)) return {};
      this.jobs.delete(token);                 // no question after this is ssh's
      for (const [kind, value] of job.typed) {
        const what = this.#about(target, kind);
        if (what !== null) await this.secrets.set(target.id, kind, what, value);
      }
      if (job.typed.size) this.onSaved();
      return {};
    }
    const kind = kindOf(String(prompt), target);
    // A jump host is a second ssh, and can go by the same name as the server.
    if (!kind || asker !== job.pid) return {};
    if (typeof typed === "string") { job.typed.set(kind, typed); return {}; }

    if (job.given.has(kind)) {
      // Asked again, so what was saved is wrong. Trying it on every connection
      // could get you locked out.
      if (this.secrets.has(target.id, kind)) { this.secrets.forget(target.id, kind); this.onSaved(); }
      return { keep: true };
    }
    const answer = await this.secrets.get(target.id, kind, this.#about(target, kind));
    if (answer === null) return { keep: true };
    job.given.add(kind);
    return { answer };
  }

  // What a secret is for. Edit the server to point elsewhere, and what was
  // saved for the old one is not sent to the new.
  #about(t: Server, kind: ServerSecret): string | null { return about(t)[kind]; }

  // LocalCommand goes through a shell, which may still be there in between.
  // Windows has no /proc, and askpass.exe says what is above the shell, as the
  // helper says its parent everywhere.
  #under(pid: unknown, above: unknown, top: number | null): boolean {
    if (WIN) return top !== null && above === top;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === top;
    } catch { return false; }
  }

  stop(): void {
    this.jobs.clear();
    this.socket.stop();
  }
}

export const about = (t: Pick<Server, "user" | "host" | "port" | "keyFile">): Record<"password", string> & Record<"passphrase", string | null> => ({ password: `${t.user}@${t.host}:${t.port || 22}`, passphrase: t.keyFile });
