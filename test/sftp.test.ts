import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { start } from "./helpers/sftpserver.ts";
import type { SecretKind } from "../app/secrets.ts";
import type { Server, ServerAuth } from "../app/types/settings.ts";
import { Sftp, replace } from "../app/sftp.ts";
import { codeOf, messageOf, STOPPED } from "../app/errors.ts";
import { SftpHost, WORKER } from "../app/sftphost.ts";
import { gather } from "../app/sshclient.ts";
import { forked } from "./helpers/child.ts";

// sftphost.test.ts runs all of this once more, through a process.
const Files = process.env.OWL_SFTP === "process" ? class extends SftpHost {
  constructor(o: ConstructorParameters<typeof SftpHost>[0]) { super({ ...o, spawn: forked(WORKER) }); }
} : Sftp;

// A server, a client pointed at it, and a known_hosts file saying they have
// met. Each test gets its own, so nothing leaks between them.
interface Bench {
  vouched?: boolean; auth?: ServerAuth; saved?: Partial<Record<SecretKind, string>>; jump?: string;
  ask?: true | "code"; password?: string; idle?: number; closeFails?: boolean }
async function bench({ vouched = true, auth = "key", saved = {}, jump = "", ask, password, idle, closeFails }: Bench = {}) {
  const srv = await start({});
  const key = srv.keypair("client");
  const srv2 = await start({ root: srv.root, authorized: fs.readFileSync(`${key.file}.pub`),
                             password, ask, closeFails });
  await srv.stop();

  const kh = path.join(srv2.dir, "known_hosts");
  fs.writeFileSync(kh, vouched ? srv2.knownHosts() + "\n" : "");

  const login: Server = { id: "s1", name: "web", folder: null, used: 0, user: os.userInfo().username, host: "127.0.0.1", port: srv2.port,
                  auth, keyFile: key.file, jump };
  const sftp = new Files({
    signIn: async id => ({ ...await gather({ get: async (_id, kind) => saved[kind] ?? null }, id, login, "files"), knownHosts: [kh] }),
    ...(idle == null ? {} : { idle }),
  });
  return { srv: srv2, sftp, key, kh,
           done: async () => { sftp.closeAll(); await srv2.stop(); } };
}

const write = (b: Awaited<ReturnType<typeof bench>>, name: string, text: string) => fs.writeFileSync(path.join(b.srv.root, name), text);

test("a key the file vouches for gets a listing", async () => {
  const b = await bench();
  try {
    write(b, "notes.md", "# hello\n");
    fs.mkdirSync(path.join(b.srv.root, "src"));
    const r = await b.sftp.list("s1", "/");
    const names = r.entries.map(e => e.name);
    assert.ok(names.includes("notes.md"), names.join(","));
    // Folders first, as in the local explorer.
    assert.equal(r.entries[0].name, "src");
    assert.equal(r.entries[0].dir, true);
    assert.equal(r.entries.find(e => e.name === "notes.md")?.bytes, 8);
    assert.equal(r.entries.find(e => e.name === "notes.md")?.kind, "text");
  } finally { await b.done(); }
});

test("a server nobody has vouched for is refused, and says what to do", async () => {
  const b = await bench({ vouched: false });
  try {
    await assert.rejects(() => b.sftp.list("s1", "/"), (err: Error) => {
      assert.match(err.message, /has not seen/);
      assert.match(err.message, /Open a terminal tab/);
      return true;
    });
  } finally { await b.done(); }
});

test("a key that is not the one on file is refused as interference", async () => {
  const b = await bench({ vouched: false });
  try {
    // Someone else's host key, under this server's name and port.
    const other = await start({});
    fs.writeFileSync(b.kh, other.knownHosts("127.0.0.1", b.srv.port) + "\n");
    await other.stop();
    await assert.rejects(() => b.sftp.list("s1", "/"), /not the one in known_hosts/);
  } finally { await b.done(); }
});

test("a file comes back whole, and a folder or binary does not", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "line one\nline two\n");
    fs.writeFileSync(path.join(b.srv.root, "bin.dat"), Buffer.from([0, 1, 2, 0, 255, 0]));
    fs.mkdirSync(path.join(b.srv.root, "dir"));

    const r = await b.sftp.read("s1", "/a.txt");
    assert.equal(r.text, "line one\nline two\n");
    assert.equal(r.bytes, 18);

    await assert.rejects(() => b.sftp.read("s1", "/bin.dat"), /not a text file/);
    await assert.rejects(() => b.sftp.read("s1", "/dir"), /that is a folder/);
    await assert.rejects(() => b.sftp.read("s1", "/nope.txt"), /not there any more/);
  } finally { await b.done(); }
});

test("saving replaces a file that is already there", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "before\n");
    const open = await b.sftp.read("s1", "/a.txt");
    const r = await b.sftp.write("s1", "/a.txt", "after\n", open.mtime);
    assert.equal(r.ok, true);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "a.txt"), "utf8"), "after\n");
    // And nothing is left lying about from the way it got there.
    const left = fs.readdirSync(b.srv.root).filter(n => n.includes("owlshell-save"));
    assert.deepEqual(left, []);
  } finally { await b.done(); }
});

test("a file changed underneath you is not quietly overwritten", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "before\n");
    const open = await b.sftp.read("s1", "/a.txt");
    // Something else writes -- the shell in the tab beside this one, say.
    // Stamped rather than slept for: the point is a different mtime, and SFTP
    // only counts seconds.
    write(b, "a.txt", "theirs\n");
    const when = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(b.srv.root, "a.txt"), when, when);

    const r = await b.sftp.write("s1", "/a.txt", "mine\n", open.mtime);
    assert.equal(r.stale, true);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "a.txt"), "utf8"), "theirs\n");
    // Saving again with what the server now says goes through.
    assert.equal((await b.sftp.write("s1", "/a.txt", "mine\n", r.mtime)).ok, true);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "a.txt"), "utf8"), "mine\n");
  } finally { await b.done(); }
});

test("a relative path is read from the home folder, as at a prompt", async () => {
  const b = await bench();
  try {
    fs.mkdirSync(path.join(b.srv.root, "sub"));
    write(b, "sub/deep.txt", "down here\n");
    assert.equal((await b.sftp.read("s1", "sub/deep.txt")).text, "down here\n");
    assert.equal((await b.sftp.read("s1", "/sub/deep.txt")).text, "down here\n");
  } finally { await b.done(); }
});

test("one connection serves every call, and closing drops it", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "x\n");
    // Several at once must not race into several connections.
    await Promise.all([b.sftp.list("s1", "/"), b.sftp.read("s1", "/a.txt"), b.sftp.stat("s1", "/a.txt")]);
    assert.equal(b.sftp.live.size, 1);
    b.sftp.close("s1");
    assert.equal(b.sftp.live.size, 0);
    // And it comes back on its own when next wanted.
    await b.sftp.list("s1", "/");
    assert.equal(b.sftp.live.size, 1);
  } finally { await b.done(); }
});

test("a password nobody saved means no file access, not a prompt nobody sees", async () => {
  const b = await bench({ auth: "password" });
  try {
    await assert.rejects(() => b.sftp.list("s1", "/"), (err: Error) => {
      assert.match(err.message, /no password saved/);
      assert.match(err.message, /Open a terminal tab/);
      return true;
    });
  } finally { await b.done(); }
});

test("a server behind a jump host says so rather than half-working", async () => {
  const b = await bench({ jump: "gate.example.com" });
  try {
    await assert.rejects(() => b.sftp.list("s1", "/"), /jump host/);
  } finally { await b.done(); }
});

test("stat answers for what is there and what is not", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "x\n");
    const yes = await b.sftp.stat("s1", "/a.txt");
    assert.equal(yes.exists, true);
    assert.equal(yes.name, "a.txt");
    assert.equal(yes.dir, false);
    assert.deepEqual(await b.sftp.stat("s1", "/no.txt"), { exists: false });
  } finally { await b.done(); }
});

// The fake server above cannot advertise posix-rename@openssh.com: ssh2's
// server side sends a fixed version packet with no extensions. So the choice
// between the one-step rename and the fallback is tested on its own, with a
// stub, because the wrong branch destroys the file being saved.
type Live = Parameters<typeof replace>[0];
const stub = (ext: Live["sftp"]["ext_openssh_rename"]) => {
  const did: string[] = [];
  const live: Live = { sftp: {
    ext_openssh_rename: (from, to, cb) => { did.push("ext"); return ext(from, to, cb); },
    unlink: (p, cb) => { did.push(`unlink ${p}`); cb(null); },
    rename: (from, to, cb) => { did.push("rename"); cb(null); },
  } };
  return { did, live };
};

test("a server that has the one-step rename is taken at its word", async () => {
  const s = stub((from, to, cb) => cb(null));
  await replace(s.live, "/tmp/x", "/a.txt");
  assert.deepEqual(s.did, ["ext"]);            // nothing deleted, nothing retried
});

test("a server without the extension falls back, and is asked only once", async () => {
  // ssh2 throws before sending anything when the server never offered it.
  const s = stub(() => { throw new Error("Server does not support this extended request"); });
  await replace(s.live, "/tmp/x", "/a.txt");
  assert.deepEqual(s.did, ["ext", "unlink /a.txt", "rename"]);
  assert.equal(s.live.posixRename, false);

  s.did.length = 0;
  await replace(s.live, "/tmp/y", "/a.txt");
  assert.deepEqual(s.did, ["unlink /a.txt", "rename"]);   // it does not ask again
});

test("a refusal from a server that does have it never deletes the target", async () => {
  const s = stub((from, to, cb) => cb(Object.assign(new Error("denied"), { code: 3 })));
  await assert.rejects(() => replace(s.live, "/tmp/x", "/a.txt"), /would not let you/);
  // The whole point: the file being saved over is still there.
  assert.deepEqual(s.did, ["ext"]);
  assert.notEqual(s.live.posixRename, false);
});

test("a path written with ~ means the home folder, as it does at a prompt", async () => {
  const b = await bench();
  try {
    fs.mkdirSync(path.join(b.srv.root, "sub"));
    write(b, "sub/deep.txt", "down here\n");
    assert.equal((await b.sftp.read("s1", "~/sub/deep.txt")).text, "down here\n");
    // And "~" on its own is the folder itself, not a file called "~".
    assert.equal((await b.sftp.list("s1", "~")).path, "/");
  } finally { await b.done(); }
});

// The bug this covers: a server that offers only keyboard-interactive, which
// is most of them. sshArgs asks the terminal for that method first; the file
// side used to know only "password" and was told every method had failed.
test("a password server that asks rather than takes still lets us in", async () => {
  const b = await bench({ auth: "password", ask: true, password: "hunter2",
                          saved: { password: "hunter2" } });
  try {
    write(b, "a.txt", "over keyboard-interactive\n");
    assert.equal((await b.sftp.read("s1", "/a.txt")).text, "over keyboard-interactive\n");
  } finally { await b.done(); }
});

test("a server that wants a code as well is left to the person", async () => {
  const b = await bench({ auth: "password", ask: "code", password: "hunter2",
                          saved: { password: "hunter2" } });
  try {
    // The saved password must not be fired at every question in turn.
    await assert.rejects(() => b.sftp.list("s1", "/"), /cannot answer without a person/);
  } finally { await b.done(); }
});

test("a wrong saved password says it was refused, not that nothing was tried", async () => {
  const b = await bench({ auth: "password", ask: true, password: "hunter2",
                          saved: { password: "nope" } });
  try {
    await assert.rejects(() => b.sftp.list("s1", "/"), /That password was refused/);
  } finally { await b.done(); }
});

// ---- moving whole files ---------------------------------------------------

test("a file comes down whole, bytes for bytes, with progress along the way", async () => {
  const b = await bench();
  try {
    // Big enough to arrive in several pieces, so progress is really reported.
    const body = Buffer.alloc(300 * 1024, "x");
    fs.writeFileSync(path.join(b.srv.root, "big.bin"), body);
    const into = path.join(b.srv.dir, "got.bin");

    const seen: number[] = [];
    const r = await b.sftp.download(1, "s1", "/big.bin", into, p => seen.push(p.done));
    assert.equal(r.ok, true);
    assert.ok(fs.readFileSync(into).equals(body), "what arrived is what was there");
    assert.ok(seen.length > 1, `progress was reported ${seen.length} times`);
    assert.equal(seen.at(-1), body.length);          // and it finishes at the end
    assert.deepEqual(seen, [...seen].sort((x, y) => x - y));   // never going backwards
  } finally { await b.done(); }
});

test("downloading is for files, not folders", async () => {
  const b = await bench();
  try {
    fs.mkdirSync(path.join(b.srv.root, "dir"));
    await assert.rejects(() => b.sftp.download(1, "s1", "/dir", path.join(b.srv.dir, "x")),
                         /not downloaded, only files|that is a folder/);
  } finally { await b.done(); }
});

// ---- a download that chose a folder and no name --------------------------
// Dropped on this computer's half of a two-pane explorer, the drop said where
// to put it and nothing about replacing anything. See docs/ssh.md section 7a.

test("a name already taken here is refused, never written over", async () => {
  const b = await bench();
  try {
    write(b, "notes.txt", "theirs\n");
    const into = path.join(b.srv.dir, "notes.txt");
    fs.writeFileSync(into, "mine, and older\n");

    await assert.rejects(() => b.sftp.download(8, "s1", "/notes.txt", into, undefined, true),
                         /already something called/);
    // The point of it: what was here is untouched.
    assert.equal(fs.readFileSync(into, "utf8"), "mine, and older\n");
  } finally { await b.done(); }
});

test("without that, the dialog has already asked, so it writes over", async () => {
  const b = await bench();
  try {
    write(b, "notes.txt", "theirs\n");
    const into = path.join(b.srv.dir, "notes.txt");
    fs.writeFileSync(into, "mine\n");

    assert.equal((await b.sftp.download(9, "s1", "/notes.txt", into)).ok, true);
    assert.equal(fs.readFileSync(into, "utf8"), "theirs\n");
  } finally { await b.done(); }
});

test("a dropped download that stops leaves no half file behind", async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.srv.root, "big.bin"), Buffer.alloc(600 * 1024, "y"));
    const into = path.join(b.srv.dir, "half.bin");

    await assert.rejects(() => b.sftp.download(10, "s1", "/big.bin", into, () => b.sftp.cancel(10), true),
                         /stopped/);
    assert.equal(fs.existsSync(into), false, "what it made and did not finish is cleared up");
  } finally { await b.done(); }
});

test("a file goes up whole, and keeps its name", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "send.txt");
    fs.writeFileSync(from, "going up\n");
    const r = await b.sftp.upload(2, "s1", from, "/");
    assert.equal(r.ok, true);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "send.txt"), "utf8"), "going up\n");
  } finally { await b.done(); }
});

test("a name already taken over there is refused, never written over", async () => {
  const b = await bench();
  try {
    write(b, "send.txt", "theirs, and older\n");
    const from = path.join(b.srv.dir, "send.txt");
    fs.writeFileSync(from, "mine\n");

    await assert.rejects(() => b.sftp.upload(3, "s1", from, "/"), /already something called/);
    // The point of it: what was there is untouched.
    assert.equal(fs.readFileSync(path.join(b.srv.root, "send.txt"), "utf8"), "theirs, and older\n");
  } finally { await b.done(); }
});

test("a folder is not uploaded", async () => {
  const b = await bench();
  try {
    const dir = path.join(b.srv.dir, "afolder");
    fs.mkdirSync(dir, { recursive: true });
    await assert.rejects(() => b.sftp.upload(4, "s1", dir, "/"), /not uploaded one at a time/);
  } finally { await b.done(); }
});

// ---- a whole folder, in one job ------------------------------------------

const tree = (root: string) => {
  fs.mkdirSync(path.join(root, "src/deep"), { recursive: true });
  fs.mkdirSync(path.join(root, ".git/objects"), { recursive: true });
  fs.writeFileSync(path.join(root, "read.me"), "top\n");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=1\n");
  fs.writeFileSync(path.join(root, "src/a.ts"), "a\n");
  fs.writeFileSync(path.join(root, "src/deep/b.ts"), "b\n");
  fs.writeFileSync(path.join(root, ".git/objects/pack"), "never\n");
};

test("a folder goes up whole, dotfiles and all, without its .git", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(from, { recursive: true });
    tree(from);

    const r = await b.sftp.uploadTree(20, "s1", from, "/");
    assert.equal(r.ok, true);

    const at = (...p: string[]) => path.join(b.srv.root, "project", ...p);
    assert.equal(fs.readFileSync(at("read.me"), "utf8"), "top\n");
    assert.equal(fs.readFileSync(at("src/deep/b.ts"), "utf8"), "b\n");
    // A name beginning with a dot is content; whether it is shown is a view.
    assert.equal(fs.readFileSync(at(".env"), "utf8"), "SECRET=1\n");
    // git's own storage is not, and neither listing shows it.
    assert.equal(fs.existsSync(at(".git")), false);
  } finally { await b.done(); }
});

test("a symbolic link is counted, never followed out of the folder", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project"), away = path.join(b.srv.dir, "elsewhere");
    fs.mkdirSync(from, { recursive: true });
    fs.mkdirSync(away, { recursive: true });
    fs.writeFileSync(path.join(away, "secret.txt"), "not yours\n");
    fs.writeFileSync(path.join(from, "here.txt"), "mine\n");
    fs.symlinkSync(away, path.join(from, "out"));

    assert.equal((await b.sftp.uploadTree(21, "s1", from, "/")).ok, true);
    const at = (...p: string[]) => path.join(b.srv.root, "project", ...p);
    assert.equal(fs.readFileSync(at("here.txt"), "utf8"), "mine\n");
    assert.equal(fs.existsSync(at("out")), false, "the link did not go");
    assert.equal(fs.existsSync(at("secret.txt")), false, "and nor did what it points at");
  } finally { await b.done(); }
});

test("a folder whose name is taken is refused before anything is written", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, "mine.txt"), "mine\n");
    // Something of that name is already over there, with its own contents.
    fs.mkdirSync(path.join(b.srv.root, "project"));
    fs.writeFileSync(path.join(b.srv.root, "project", "theirs.txt"), "theirs\n");

    await assert.rejects(() => b.sftp.uploadTree(22, "s1", from, "/"), /already something called/);
    // The point of it: nothing was merged into what was there.
    assert.deepEqual(fs.readdirSync(path.join(b.srv.root, "project")), ["theirs.txt"]);
  } finally { await b.done(); }
});

test("a folder that cannot be made says why, and not that the name is taken", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(from, { recursive: true });
    await assert.rejects(() => b.sftp.uploadTree(26, "s1", from, "/nowhere"),
      /"project" could not be made there: /);
  } finally { await b.done(); }
});

test("a script in a folder can still be run once it is there", { skip: process.platform === "win32" }, async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, "run.sh"), "#!/bin/sh\n");
    fs.chmodSync(path.join(from, "run.sh"), 0o700);
    fs.writeFileSync(path.join(from, "plain.txt"), "x\n");
    await b.sftp.uploadTree(27, "s1", from, "/");
    const mode = (n: string) => fs.statSync(path.join(b.srv.root, "project", n)).mode & 0o777;
    assert.equal(mode("run.sh"), 0o700);
    assert.equal(mode("plain.txt") & 0o111, 0);
  } finally { await b.done(); }
});

test("only a folder goes this way", async () => {
  const b = await bench();
  try {
    const one = path.join(b.srv.dir, "one.txt");
    fs.writeFileSync(one, "a file\n");
    await assert.rejects(() => b.sftp.uploadTree(23, "s1", one, "/"), /not a folder/);
  } finally { await b.done(); }
});

test("stopping a folder part way keeps what went, and says where it stopped", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(from, { recursive: true });
    for (const n of ["a", "b", "c", "d"]) {
      fs.writeFileSync(path.join(from, `${n}.bin`), Buffer.alloc(200 * 1024, n));
    }

    let seen = 0;
    await assert.rejects(
      () => b.sftp.uploadTree(24, "s1", from, "/", p => { seen = p.done; if (p.done > 150 * 1024) b.sftp.cancel(24); }),
      // The code is what tells it from a failure, through the worker as well.
      (err: unknown) => /^stopped at "[a-d]\.bin"/.test(messageOf(err)) && codeOf(err) === STOPPED);
    assert.ok(seen > 0, "it had started");

    // There is no undoing a write to a server, so what went is still there --
    // and the folder it went into was made rather than left half-absent.
    const at = path.join(b.srv.root, "project");
    assert.equal(fs.existsSync(at), true);
    assert.ok(fs.readdirSync(at).length < 4, "and it did not finish");

    // And it is no longer something that can be stopped.
    assert.deepEqual(b.sftp.cancel(24), { ok: true, stopped: false });
  } finally { await b.done(); }
});

test("progress counts the whole folder, once, never going backwards", async () => {
  const b = await bench();
  try {
    const from = path.join(b.srv.dir, "project");
    fs.mkdirSync(path.join(from, "sub"), { recursive: true });
    const body = Buffer.alloc(120 * 1024, "z");
    fs.writeFileSync(path.join(from, "one.bin"), body);
    fs.writeFileSync(path.join(from, "sub", "two.bin"), body);

    const seen: { done: number; total: number }[] = [];
    assert.equal((await b.sftp.uploadTree(25, "s1", from, "/", p => seen.push({ done: p.done, total: p.total }))).ok, true);

    assert.ok(seen.length > 1, `progress was reported ${seen.length} times`);
    assert.ok(seen.every(p => p.total === body.length * 2), "the total is the folder's, not a file's");
    assert.deepEqual(seen.map(p => p.done), [...seen.map(p => p.done)].sort((x, y) => x - y));
    assert.equal(seen.at(-1)?.done, body.length * 2);
  } finally { await b.done(); }
});

test("a transfer can be stopped part way", async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.srv.root, "big.bin"), Buffer.alloc(600 * 1024, "y"));
    const into = path.join(b.srv.dir, "half.bin");

    const job = b.sftp.download(5, "s1", "/big.bin", into, () => b.sftp.cancel(5));
    await assert.rejects(() => job, /stopped/);
    // And it is no longer something that can be stopped.
    assert.deepEqual(b.sftp.cancel(5), { ok: true, stopped: false });
  } finally { await b.done(); }
});

test("a stopped transfer says so, also when the server then fails to close the file", async () => {
  const b = await bench({ closeFails: true });
  try {
    fs.writeFileSync(path.join(b.srv.root, "big.bin"), Buffer.alloc(600 * 1024, "y"));
    await assert.rejects(b.sftp.download(5, "s1", "/big.bin", path.join(b.srv.dir, "half.bin"), () => b.sftp.cancel(5)), /stopped/);
    const local = path.join(b.srv.dir, "up.bin");
    fs.writeFileSync(local, Buffer.alloc(600 * 1024, "y"));
    await assert.rejects(b.sftp.upload(7, "s1", local, "/", () => b.sftp.cancel(7)), /stopped/);
  } finally { await b.done(); }
});

test("stopping something already finished is not an error", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "small\n");
    await b.sftp.download(6, "s1", "/a.txt", path.join(b.srv.dir, "a.txt"));
    assert.deepEqual(b.sftp.cancel(6), { ok: true, stopped: false });
  } finally { await b.done(); }
});

test("a quick call finishing does not time out a transfer still running", async () => {
  // The idle clock is counted, not merely reset: with one connection shared,
  // a listing that returns first used to arm it against the upload beside it.
  const b = await bench({ idle: 25 });
  try {
    fs.writeFileSync(path.join(b.srv.root, "big.bin"), Buffer.alloc(3 * 1024 * 1024, "z"));
    const into = path.join(b.srv.dir, "big.out");

    const slow = b.sftp.download(9, "s1", "/big.bin", into);
    // Finishes almost at once, well inside the 25ms idle window.
    await b.sftp.stat("s1", "/big.bin");
    const r = await slow;

    assert.equal(r.ok, true);
    assert.equal(fs.statSync(into).size, 3 * 1024 * 1024);
  } finally { await b.done(); }
});

// ---- changing what is in a folder -----------------------------------------

test("a new file on the server is created empty", async () => {
  const b = await bench();
  try {
    assert.deepEqual(await b.sftp.create("s1", "/", "notes.md"), { ok: true, name: "notes.md" });
    assert.equal(fs.readFileSync(path.join(b.srv.root, "notes.md"), "utf8"), "");
  } finally { await b.done(); }
});

test("the server itself refuses a name in use, with nothing in between", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "mine\n");
    await assert.rejects(() => b.sftp.create("s1", "/", "a.txt"), /already something called/);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "a.txt"), "utf8"), "mine\n");

    write(b, "b.txt", "theirs\n");
    await assert.rejects(() => b.sftp.rename("s1", "/a.txt", "b.txt"), /already something called/);
    assert.equal(fs.readFileSync(path.join(b.srv.root, "b.txt"), "utf8"), "theirs\n");
  } finally { await b.done(); }
});

test("renaming over there works for files and folders, and stays put", async () => {
  const b = await bench();
  try {
    write(b, "x.txt", "x\n");
    await b.sftp.rename("s1", "/x.txt", "y.txt");
    assert.ok(fs.existsSync(path.join(b.srv.root, "y.txt")));
    assert.ok(!fs.existsSync(path.join(b.srv.root, "x.txt")));

    fs.mkdirSync(path.join(b.srv.root, "sub"));
    write(b, "sub/deep.txt", "deep\n");
    await b.sftp.rename("s1", "/sub/deep.txt", "deeper.txt");
    assert.ok(fs.existsSync(path.join(b.srv.root, "sub", "deeper.txt")), "renamed beside itself");
    assert.ok(!fs.existsSync(path.join(b.srv.root, "deeper.txt")), "and not at the root");

    await b.sftp.rename("s1", "/sub", "other");
    assert.equal(fs.readFileSync(path.join(b.srv.root, "other", "deeper.txt"), "utf8"), "deep\n");
  } finally { await b.done(); }
});

test("a file goes, an empty folder goes, a full one stays", async () => {
  const b = await bench();
  try {
    write(b, "a.txt", "a\n");
    await b.sftp.remove("s1", "/a.txt");
    assert.ok(!fs.existsSync(path.join(b.srv.root, "a.txt")));

    fs.mkdirSync(path.join(b.srv.root, "empty"));
    await b.sftp.remove("s1", "/empty");
    assert.ok(!fs.existsSync(path.join(b.srv.root, "empty")));

    fs.mkdirSync(path.join(b.srv.root, "full"));
    write(b, "full/keep.txt", "keep\n");
    await assert.rejects(() => b.sftp.remove("s1", "/full"), /still has 1 item in it/);
    assert.ok(fs.existsSync(path.join(b.srv.root, "full", "keep.txt")));
  } finally { await b.done(); }
});

test("the home folder cannot be renamed or deleted from here", async () => {
  const b = await bench();
  try {
    await assert.rejects(() => b.sftp.remove("s1", "/"), /the folder itself/);
    await assert.rejects(() => b.sftp.rename("s1", "/", "elsewhere"), /the folder itself/);
  } finally { await b.done(); }
});

test("a name that is really a path is refused before anything is sent", async () => {
  const b = await bench();
  try {
    for (const bad of ["a/b", "..", "", "   "]) {
      await assert.rejects(() => b.sftp.create("s1", "/", bad), /not a name a file can have/);
    }
    assert.deepEqual(fs.readdirSync(b.srv.root), []);
  } finally { await b.done(); }
});

test("a picture comes as it is, and other files as text", async () => {
  const b = await bench();
  try {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);
    fs.writeFileSync(path.join(b.srv.root, "a.PNG"), bytes);
    fs.writeFileSync(path.join(b.srv.root, "b.jpg"), bytes);
    write(b, "notes.md", "# hello\n");
    const r = await b.sftp.preview("s1", "/a.PNG");
    assert.deepEqual(r, { kind: "image", name: "a.PNG", bytes: 8, full: true, mime: "image/png", data: bytes.toString("base64") });
    const jpg = await b.sftp.preview("s1", "/b.jpg");
    assert.equal(jpg.kind === "image" && jpg.mime, "image/jpeg");
    const t = await b.sftp.preview("s1", "/notes.md");
    assert.equal(t.kind === "text" && t.text, "# hello\n");
  } finally { await b.done(); }
});

test("a picture too large to show is refused before it is fetched", async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.srv.root, "big.png"), "");
    fs.truncateSync(path.join(b.srv.root, "big.png"), 21 * 1024 * 1024);
    await assert.rejects(() => b.sftp.preview("s1", "/big.png"), /21 MB -- too large/);
  } finally { await b.done(); }
});
