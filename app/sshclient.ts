// Signing in to a saved server with ssh2: for its files, and for a database
// behind it. Never for a shell, which is the system's own ssh.
//
// Two rules stop this being a second and weaker way in. The host key is checked
// against known_hosts, and a host nobody has vouched for is refused. And
// nothing is ever asked for: only what is already saved is used. The terminal
// tab does both properly, in the place a person is looking.
import fs from "node:fs";
import ssh2 from "ssh2";
import type { Client as Connection, ConnectConfig } from "ssh2";
import { about } from "./askpass/index.ts";
import { messageOf } from "./errors.ts";
import { verify } from "./knownhosts.ts";
import type { Secrets } from "./secrets.ts";
import type { Server } from "./types/settings.ts";

const { Client, utils } = ssh2;

// What it is wanted for, in the words of a refusal.
export type Use = "files" | "database";
const LEFT: Record<Use, { jump: string; asked: string; saved: string }> = {
  files: { jump: "its files that way", asked: "Its files are not available here", saved: "files follow" },
  database: { jump: "a database that way", asked: "Its databases are not available here", saved: "this follows" },
};
export const say = {
  jump: (use: Use) => `This server is reached through a jump host, and OwlShell cannot open ${LEFT[use].jump} yet. The terminal tab still works.`,
  asked: (use: Use) => "This server asked something at sign-in that OwlShell cannot answer without " +
         `a person -- a code, or more than one question. ${LEFT[use].asked}; the terminal tab still works.`,
  refused: (how: string) => `${how === "agent" ? "The SSH agent" : how === "password" ? "That password" : "That key"}` +
    " was refused by the server.",
  agent: "No SSH agent is running, so there is nothing to sign in with.",
  saved: (what: string, use: Use) => `OwlShell has no ${what} saved for this server.\n\n` +
    `Open a terminal tab to it first: the ${what} you type there is remembered, and ${LEFT[use].saved}.`,
};

// All it takes to sign in. Can be handed to another process.
export interface SignIn { login: Server; password?: string; passphrase?: string; use: Use; knownHosts?: string[]; timeout?: number }

// Looks up what is saved. `login` is what Servers.target() gives.
export async function gather(secrets: Pick<Secrets, "get">, id: string, login: Server, use: Use): Promise<SignIn> {
  if (login.jump) throw new Error(say.jump(use));
  const what = about(login);
  if (login.auth === "password") {
    const password = await secrets.get(id, "password", what.password);
    if (!password) throw new Error(say.saved("password", use));
    return { login, password, use };
  }
  const passphrase = login.auth === "key" ? await secrets.get(id, "passphrase", what.passphrase) : null;
  return { login, use, ...(passphrase ? { passphrase } : {}) };
}

function auth({ login, password, passphrase, use }: SignIn): Partial<ConnectConfig> {
  if (login.auth === "agent") {
    // Windows names its agent rather than putting a socket on the filesystem.
    const agent = process.platform === "win32" ? "//./pipe/openssh-ssh-agent" : process.env.SSH_AUTH_SOCK;
    if (!agent) throw new Error(say.agent);
    return { agent };
  }
  // Both, and in that order, because that is what the terminal asks for:
  // sshArgs sets PreferredAuthentications=keyboard-interactive,password.
  // Most servers offer only the first, and a client that knows only the
  // second is told every method failed.
  if (login.auth === "password") return { password, tryKeyboard: true };
  let key: Buffer;
  try { key = fs.readFileSync(login.keyFile ?? ""); }
  catch { throw new Error(`The key file ${login.keyFile} could not be read.`); }
  // Parsed here only to tell "needs a passphrase we do not have" apart from
  // "this file is not a key", which ssh2 would otherwise report the same way.
  const parsed = utils.parseKey(key, passphrase);
  if (parsed instanceof Error) {
    throw new Error(/passphrase|decrypt/i.test(parsed.message)
      ? say.saved("passphrase", use)
      : `That private key could not be read: ${parsed.message}`);
  }
  return { privateKey: key, ...(passphrase ? { passphrase } : {}) };
}

// `knownHosts` names the files to check keys against; the default is the ones
// ssh itself reads.
export async function signIn(s: SignIn): Promise<Connection> {
  const { login, use, knownHosts } = s;
  const port = Number(login.port) || 22;
  // Kept aside: ssh2 only learns that we said no, not why, and the why is
  // the whole of what the person needs to read.
  let refused: string | null = null, asked = false;
  const cfg: ConnectConfig = {
    host: login.host, port, username: login.user,
    readyTimeout: s.timeout || 20_000, keepaliveInterval: 20_000,
    hostVerifier: (key: Buffer) => {
      const r = verify({ host: login.host, port }, key, knownHosts);
      if (!r.ok) refused = r.error;
      return !!r.ok;
    },
    ...auth(s),
  };
  return new Promise<Connection>((ok, no) => {
    const c = new Client();
    c.once("ready", () => ok(c));
    c.once("error", err => no(
      refused ? new Error(refused)
        : asked ? new Error(say.asked(use))
          : /authentication methods failed/i.test(messageOf(err)) ? new Error(say.refused(login.auth))
            : err));
    // The server may ask rather than simply take the password. One hidden
    // question is the password being asked for by another name, and that is
    // answered. Anything else -- a code, a second question -- is a person's
    // to answer, and the saved password is not sprayed at it.
    const typed = login.auth === "password" ? s.password : undefined;
    if (typed) {
      c.on("keyboard-interactive", (_name, _instr, _lang, prompts, finish) => {
        if (prompts.length === 1 && !prompts[0].echo) return finish([typed]);
        asked = true;
        return finish([]);
      });
    }
    c.connect(cfg);
  });
}
