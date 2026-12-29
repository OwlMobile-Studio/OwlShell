// The way to a database through an SSH server. It is a channel inside that
// connection: nothing listens on a port of this computer.
import type { Duplex } from "node:stream";
import type { Client } from "ssh2";
import { codeOf, messageOf } from "../errors.ts";
import { signIn, type SignIn } from "../sshclient.ts";
import type { Said } from "./link.ts";

// So that it is said which half failed.
export class TunnelError extends Error {
  said: Said;
  constructor(said: Said) { super(said.error); this.said = said; }
}

const why = (err: unknown, s: SignIn): string => {
  const at = `${s.login.host}, port ${s.login.port || 22}`;
  switch (codeOf(err)) {
    case "ECONNREFUSED": return `Nothing is listening at ${at}.`;
    case "ENOTFOUND": case "EAI_AGAIN": return `There is no address for ${s.login.host}.`;
    case "ETIMEDOUT": return `${at} did not answer in time.`;
    default: return /Timed out while waiting for handshake/i.test(messageOf(err)) ? `${at} did not answer in time.` : messageOf(err);
  }
};

export async function tunnel(s: SignIn): Promise<{ client: Client; reach: (host: string, port: number) => Promise<Duplex> }> {
  let client: Client;
  try { client = await signIn(s); }
  catch (err) { throw new TunnelError({ error: `Could not sign in to the SSH server ${s.login.name}.`, detail: why(err, s) }); }
  // Always heard: one that nobody listens for ends the process.
  client.on("error", () => {});
  return { client, reach: (host, port) => new Promise((resolve, reject) => {
    client.forwardOut("127.0.0.1", 0, host, port, (err, channel) => {
      if (!err) {
        channel.on("error", () => {});
        // What the drivers set on a socket of their own, and means nothing here.
        const none = () => channel;
        return resolve(Object.assign(channel, { setNoDelay: none, setKeepAlive: none, ref: none, unref: none }));
      }
      const { reason } = err as { reason?: unknown };
      reject(new TunnelError(reason === 1 || reason === "ADMINISTRATIVELY_PROHIBITED"
        ? { error: `The SSH server ${s.login.name} does not let connections through.`, detail: `Its sshd has to allow it, with AllowTcpForwarding.\n${messageOf(err)}` }
        : { error: `The SSH server ${s.login.name} could not reach ${host}, port ${port}.`, detail: messageOf(err) }));
    });
  }) };
}
