// A real SSH server, in this process, backed by a real folder.
//
// There is no sshd on the machines these tests run on, and app/sftp.ts is all
// protocol: host key checking, auth, and the SFTP calls behind reading and
// saving. Testing it against ssh2's own server, over a real socket, exercises
// every one of those for real. The handlers below are a thin shim onto fs, so
// what the client sees is ordinary file behaviour.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import net, { type AddressInfo } from "node:net";
import ssh2, { type FileEntry, type SFTPWrapper } from "ssh2";
import { codeOf } from "../../app/errors.ts";
import { tmp } from "./tmp.ts";

const { Server, utils } = ssh2;
const { STATUS_CODE, OPEN_MODE } = utils.sftp;

// ssh-keygen rather than ssh2's own generator: the keys under test should be
// the shape OpenSSH writes, since that is what people will point OwlShell at.
function keypair(dir: string, name: string, passphrase = "") {
  const file = path.join(dir, name);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", passphrase, "-C", name, "-f", file]);
  return { file, pub: fs.readFileSync(`${file}.pub`, "utf8").trim() };
}

const attrsOf = (st: fs.Stats) => ({
  mode: st.mode, uid: st.uid, gid: st.gid, size: st.size,
  atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000),
});

function longname(name: string, st: fs.Stats) {
  const d = st.isDirectory() ? "d" : st.isSymbolicLink() ? "l" : "-";
  return `${d}rw-r--r-- 1 u g ${String(st.size).padStart(8)} Jan  1 00:00 ${name}`;
}

// `ask` makes the server offer keyboard-interactive and nothing else, the way
// a great many real ones do. `ask: "code"` asks two questions instead of one,
// which is the case a saved password must not be thrown at.
export interface Options { root?: string; authorized?: Buffer; password?: string; ask?: true | "code"; forward?: boolean; closeFails?: boolean }
export async function start({ root, authorized, password, ask, forward = true, closeFails = false }: Options = {}) {
  const dir = tmp("sftp");
  const host = keypair(dir, "hostkey");
  const base = root || tmp("srv");

  const server = new Server({ hostKeys: [fs.readFileSync(host.file)] }, client => {
    // A client that refuses our host key simply leaves, and the server says so.
    // That is the expected shape of those tests, not a fault in them.
    client.on("error", () => {});
    client.on("authentication", ctx => {
      if (ask) {
        if (ctx.method !== "keyboard-interactive") return ctx.reject(["keyboard-interactive"]);
        const questions = ask === "code"
          ? [{ prompt: "Password: ", echo: false }, { prompt: "Verification code: ", echo: false }]
          : [{ prompt: "Password: ", echo: false }];
        return ctx.prompt(questions, answers =>
          (answers[0] === password && answers.length === questions.length
            ? ctx.accept() : ctx.reject()));
      }
      if (ctx.method === "password" && password && ctx.password === password) return ctx.accept();
      if (ctx.method === "publickey" && authorized) {
        const want = utils.parseKey(authorized);
        const mine = Array.isArray(want) ? want[0] : want;
        if (ctx.key.algo === mine.type && ctx.key.data.equals(mine.getPublicSSH())) {
          // The signature check is the real one: ssh2 verifies it for us.
          if (!ctx.signature) return ctx.accept();
          if (mine.verify(ctx.blob, ctx.signature, ctx.hashAlgo)) return ctx.accept();
        }
      }
      return ctx.reject();
    });

    client.on("ready", () => {
      // To a server behind this one, or not when `forward` is off.
      client.on("tcpip", (accept, reject, info) => {
        if (!forward) return reject();
        const s = net.connect(info.destPort, info.destIP, () => { const c = accept(); c.on("error", () => {}); s.pipe(c).pipe(s); });
        s.on("error", () => { try { reject(); } catch { /* accepted already */ } });
      });
      client.on("session", accept => {
        accept().on("sftp", accept => serve(accept(), base, closeFails));
      });
    });
  });

  server.on("error", () => {});
  await new Promise<void>(ok => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  const pubKeyLine = fs.readFileSync(`${host.file}.pub`, "utf8").trim().split(/\s+/);

  return {
    port, dir, root: base,
    // What a known_hosts line for this server looks like.
    knownHosts: (name = "127.0.0.1", p = port) =>
      `${p === 22 ? name : `[${name}]:${p}`} ${pubKeyLine[0]} ${pubKeyLine[1]}`,
    keypair: (name: string, phrase?: string) => keypair(dir, name, phrase),
    stop: () => new Promise(ok => server.close(ok)),
  };
}

function serve(sftp: SFTPWrapper, base: string, closeFails: boolean) {
  interface Open { fd?: number; dir?: string; names?: string[]; sent?: boolean }
  const handles = new Map<number, Open>();
  let next = 0;
  const open = (value: Open) => {
    const id = Buffer.alloc(4);
    id.writeUInt32BE(++next, 0);
    handles.set(next, value);
    return id;
  };
  const got = (h: Buffer) => handles.get(h.readUInt32BE(0));
  const fdOf = (h: Buffer) => got(h)?.fd ?? -1;
  const real = (p: string) => path.join(base, path.posix.normalize("/" + String(p)).slice(1));
  const fail = (id: number, err: unknown) => sftp.status(id,
    codeOf(err) === "ENOENT" ? STATUS_CODE.NO_SUCH_FILE
      : codeOf(err) === "EACCES" ? STATUS_CODE.PERMISSION_DENIED
      : STATUS_CODE.FAILURE);
  const tryTo = (id: number, fn: () => void) => { try { fn(); } catch (err) { fail(id, err); } };

  sftp.on("REALPATH", (id, p) => {
    const abs = p === "." || p === "" ? "/" : path.posix.normalize("/" + p);
    sftp.name(id, [{ filename: abs, longname: abs, attrs: {} } as FileEntry]);
  });

  sftp.on("OPENDIR", (id, p) => tryTo(id, () => {
    const names = fs.readdirSync(real(p));
    sftp.handle(id, open({ dir: real(p), names, sent: false }));
  }));

  sftp.on("READDIR", (id, h) => {
    const state = got(h);
    if (!state?.dir || !state.names || state.sent) return sftp.status(id, STATUS_CODE.EOF);
    state.sent = true;
    const { dir, names } = state;
    const rows = names.map(name => {
      const st = fs.lstatSync(path.join(dir, name));
      return { filename: name, longname: longname(name, st), attrs: attrsOf(st) };
    });
    return rows.length ? sftp.name(id, rows) : sftp.status(id, STATUS_CODE.EOF);
  });

  sftp.on("STAT", (id, p) => tryTo(id, () => sftp.attrs(id, attrsOf(fs.statSync(real(p))))));
  sftp.on("LSTAT", (id, p) => tryTo(id, () => sftp.attrs(id, attrsOf(fs.lstatSync(real(p))))));
  sftp.on("FSTAT", (id, h) => tryTo(id, () => sftp.attrs(id, attrsOf(fs.fstatSync(fdOf(h))))));

  sftp.on("OPEN", (id, p, flags, attrs) => tryTo(id, () => {
    const how = utils.sftp.flagsToString(flags) || "r";
    sftp.handle(id, open({ fd: fs.openSync(real(p), how, attrs?.mode) }));
  }));

  sftp.on("READ", (id, h, offset, length) => tryTo(id, () => {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fdOf(h), buf, 0, length, offset);
    return n === 0 ? sftp.status(id, STATUS_CODE.EOF) : sftp.data(id, buf.subarray(0, n));
  }));

  sftp.on("WRITE", (id, h, offset, data) => tryTo(id, () => {
    fs.writeSync(fdOf(h), data, 0, data.length, offset);
    sftp.status(id, STATUS_CODE.OK);
  }));

  sftp.on("CLOSE", (id, h) => tryTo(id, () => {
    const state = got(h);
    if (state?.fd != null) fs.closeSync(state.fd);
    handles.delete(h.readUInt32BE(0));
    sftp.status(id, closeFails ? STATUS_CODE.FAILURE : STATUS_CODE.OK);
  }));

  sftp.on("REMOVE", (id, p) => tryTo(id, () => { fs.unlinkSync(real(p)); sftp.status(id, STATUS_CODE.OK); }));
  sftp.on("RMDIR", (id, p) => tryTo(id, () => { fs.rmdirSync(real(p)); sftp.status(id, STATUS_CODE.OK); }));
  sftp.on("MKDIR", (id, p) => tryTo(id, () => { fs.mkdirSync(real(p)); sftp.status(id, STATUS_CODE.OK); }));
  sftp.on("SETSTAT", id => sftp.status(id, STATUS_CODE.OK));
  sftp.on("FSETSTAT", id => sftp.status(id, STATUS_CODE.OK));

  // Plain SFTP rename must refuse an existing target: that is the behaviour
  // app/sftp.ts works around, so the fake must have it too or the workaround
  // would never be exercised.
  sftp.on("RENAME", (id, from, to) => tryTo(id, () => {
    if (fs.existsSync(real(to))) return sftp.status(id, STATUS_CODE.FAILURE);
    fs.renameSync(real(from), real(to));
    return sftp.status(id, STATUS_CODE.OK);
  }));
}
