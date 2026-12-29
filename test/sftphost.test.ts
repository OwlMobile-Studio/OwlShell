// Files on a server through a process of their own. First everything that
// sftp.test.ts asks of the connection itself, then what is only true of this.
process.env.OWL_SFTP = "process";
await import("./sftp.test.ts");

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SftpHost, WORKER } from "../app/sftphost.ts";
import type { Server } from "../app/types/settings.ts";
import { alive, forked, pids } from "./helpers/child.ts";
import { start } from "./helpers/sftpserver.ts";
import { tmp } from "./helpers/tmp.ts";

async function bench(idle?: number) {
  const srv = await start({ password: "x" });
  fs.writeFileSync(path.join(srv.root, "a.txt"), "hello");
  const kh = path.join(tmp("kh"), "known_hosts");
  fs.writeFileSync(kh, srv.knownHosts() + "\n");
  const login: Server = { id: "s1", name: "web", host: "127.0.0.1", port: srv.port, user: "me", auth: "password", keyFile: null, folder: null, jump: null, used: 0 };
  let password = "x";
  const host = new SftpHost({ spawn: forked(WORKER), idle, signIn: async () => ({ login, password, use: "files", knownHosts: [kh] }) });
  return { srv, host, use: (p: string) => { password = p; } };
}
const soon = async (what: string, f: () => boolean) => {
  for (let i = 0; i < 150; i++) { if (f()) return; await new Promise(ok => setTimeout(ok, 20)); }
  assert.fail(what);
};

test("one process for a server, and it ends with the connection", async () => {
  const b = await bench();
  const before = pids.length;
  await Promise.all([b.host.list("s1", "/"), b.host.read("s1", "/a.txt"), b.host.stat("s1", "/a.txt")]);
  assert.equal(pids.length, before + 1);
  const mine = pids.at(-1)!;
  b.host.close("s1");
  await soon("it is still there", () => !alive(mine));
  await b.srv.stop();
});

test("nobody using it ends it, and the next one starts afresh", async () => {
  const b = await bench(150);
  await b.host.list("s1", "/");
  const mine = pids.at(-1)!;
  await soon("it outlived its idle time", () => !alive(mine) && !b.host.live.size);
  assert.equal((await b.host.read("s1", "/a.txt")).text, "hello");
  assert.notEqual(pids.at(-1), mine);
  b.host.closeAll();
  await b.srv.stop();
});

test("a sign-in that fails leaves no process, and what is saved is looked up again", async () => {
  const b = await bench();
  b.use("wrong");
  await assert.rejects(() => b.host.list("s1", "/"), /password was refused/);
  const mine = pids.at(-1)!;
  await soon("it is still there", () => !alive(mine) && !b.host.live.size);
  b.use("x");
  assert.equal((await b.host.list("s1", "/")).total, 1);
  b.host.closeAll();
  await b.srv.stop();
});

test("a crash is an error for whoever was waiting, and the next one works", async () => {
  const b = await bench();
  await b.host.list("s1", "/");
  const wait = b.host.read("s1", "/a.txt");
  process.kill(pids.at(-1)!, "SIGKILL");
  await assert.rejects(() => wait, /connection to the server was closed/);
  assert.equal((await b.host.read("s1", "/a.txt")).text, "hello");
  b.host.closeAll();
  await b.srv.stop();
});

test("closing it while it starts leaves nothing behind", async () => {
  const b = await bench();
  const wait = b.host.list("s1", "/");
  b.host.close("s1");
  await assert.rejects(() => wait, /was closed/);
  await soon("something is still there", () => !pids.some(alive));
  await b.srv.stop();
});
