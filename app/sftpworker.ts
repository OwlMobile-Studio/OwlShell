// The files of one server, in a process of their own: sftp.ts, asked from
// afar by sftphost.ts.
import { parent } from "./child.ts";
import { codeOf, messageOf } from "./errors.ts";
import { Sftp } from "./sftp.ts";
import type { FromFiles, ToFiles } from "./sftphost.ts";
import type { SignIn } from "./sshclient.ts";

const { say, hear } = parent<ToFiles, FromFiles>();
const ID = "server";                 // there is only the one
let given: SignIn | null = null;

const sftp = new Sftp({
  signIn: async () => { if (!given) throw new Error("not told how to sign in"); return given; },
  onClosed: () => say({ closed: true }),
});

async function run(m: Extract<ToFiles, { ask: unknown }>): Promise<unknown> {
  const { ask, args } = m;
  switch (ask) {
    case "list": return sftp.list(ID, ...args);
    case "read": return sftp.read(ID, ...args);
    case "preview": return sftp.preview(ID, ...args);
    case "write": return sftp.write(ID, ...args);
    case "stat": return sftp.stat(ID, ...args);
    case "create": return sftp.create(ID, ...args);
    case "rename": return sftp.rename(ID, ...args);
    case "remove": return sftp.remove(ID, ...args);
    case "download": {
      const [job, from, to, fresh] = args;
      return sftp.download(job, ID, from, to, progress => say({ progress }), !!fresh);
    }
    case "upload": case "uploadTree": {
      const [job, from, to] = args;
      return sftp[ask](job, ID, from, to, progress => say({ progress }));
    }
    default: throw ask satisfies never;
  }
}

hear(async m => {
  if ("signIn" in m) { given = m.signIn; if (m.idle !== undefined) sftp.idle = m.idle; return; }
  if ("cancel" in m) return void sftp.cancel(m.cancel);
  try { say({ n: m.n, value: await run(m) }); }
  catch (err) { say({ n: m.n, error: messageOf(err), code: codeOf(err) }); }
  // It could not sign in, or the connection went with this.
  if (!sftp.live.size) say({ closed: true });
});
