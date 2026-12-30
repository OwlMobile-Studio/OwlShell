import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Servers, clean, sshArgs } from "../app/servers.ts";
import { Sessions } from "../app/sessions.ts";
import type { Exit } from "../app/types/ipc.ts";
import { showsText } from "../app/renderer/src/features/servers/text.ts";
import { tmp } from "./helpers/tmp.ts";

const base = { name: "web", host: "10.0.0.5", user: "deploy", auth: "agent" };
const fakeStore = (servers: unknown = []): Servers["store"] => { let s = { servers }; return { load: () => s, save: p => (s = { ...s, ...p }) }; };

test("nothing typed in a field can become an option or a command", () => {
  for (const bad of ["-oProxyCommand=touch /tmp/x", "a b", "a;b", "$(x)", "a\nb", "u@h", "ssh://h", ""]) {
    assert.throws(() => clean({ ...base, host: bad }), Error, `host ${bad}`);
  }
  for (const bad of ["-oProxyCommand=x", "a b", "`x`", "a@b", ""]) {
    assert.throws(() => clean({ ...base, user: bad }), Error, `user ${bad}`);
  }
  for (const bad of ["-oProxyCommand=x", "me@-oX", "a b", "h:99999", "a,-b"]) {
    assert.throws(() => clean({ ...base, jump: bad }), Error, `jump ${bad}`);
  }
  for (const bad of [0, 65536, "x", 1.5]) assert.throws(() => clean({ ...base, port: bad }));
});

test("a server edited by hand in the settings file is checked again", () => {
  const servers = new Servers(fakeStore([{ ...base, id: "1", host: "-oProxyCommand=x" }]));
  assert.throws(() => servers.target("1"), /Host cannot start with/);
});

test("the host comes last, after --, and host keys are always checked", () => {
  const args = sshArgs({ ...base, port: 2222, jump: "me@gate:22, other" });
  assert.deepEqual(args.slice(-2), ["--", "10.0.0.5"]);
  assert.ok(args.includes("StrictHostKeyChecking=ask"));
  assert.ok(args.includes("ForwardAgent=no"));
  assert.equal(args[args.indexOf("-p") + 1], "2222");
  assert.equal(args[args.indexOf("-J") + 1], "me@gate:22,other");
  assert.ok(sshArgs({ ...base, host: "fe80::1" }).includes("fe80::1"));
});

test("each way to sign in", () => {
  const key = sshArgs({ ...base, auth: "key", keyFile: "~/.ssh/id" });
  assert.equal(key[key.indexOf("-i") + 1], path.join(os.homedir(), ".ssh/id"));
  assert.ok(key.includes("IdentitiesOnly=yes"));
  assert.ok(sshArgs({ ...base, auth: "password" }).includes("PubkeyAuthentication=no"));
  assert.ok(!sshArgs(base).includes("-i"));
});

test("the folder is quoted for the server's shell", () => {
  const last = (folder: string) => sshArgs({ ...base, folder }).at(-1);
  assert.equal(last("~/my app"), `cd ~/'my app'; exec "$SHELL" -l`);
  assert.equal(last("/x'; rm -rf /"), `cd '/x'\\''; rm -rf /'; exec "$SHELL" -l`);
  assert.equal(last("-x"), `cd './-x'; exec "$SHELL" -l`);
});

test("the list: add, edit, remove, and a key that is not there", () => {
  const servers = new Servers(fakeStore());
  const [{ id }] = servers.save({ ...base, name: "", auth: "key", keyFile: "/nope/id" });
  assert.equal(servers.list()[0].name, "10.0.0.5");
  assert.throws(() => servers.target(id), /no key file/);
  servers.touch(id);
  servers.save({ ...base, id, name: "new" });
  assert.equal(servers.list().length, 1);
  assert.ok(servers.list()[0].used > 0);
  assert.equal(servers.target(id).server.where, "deploy@10.0.0.5");
  assert.deepEqual(servers.remove(id), []);
});

// A stand-in for ssh that exits with whatever it is told to.
test("cut off keeps the tab and can reconnect; logging out does not", { skip: process.platform === "win32" }, async () => {
  const dir = tmp("ssh");
  fs.writeFileSync(path.join(dir, "ssh"), '#!/bin/sh\necho hello\n[ "$1" = wait ] && exec sleep 30\nexit "$1"\n', { mode: 0o755 });
  const PATH = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${PATH}`;
  const sessions = new Sessions();
  const server = { id: "s", name: "web", where: "deploy@web" };
  const go = (arg: string, opts?: { again: string }) => {
    const info = sessions.connect({ args: [arg], server }, opts);
    return new Promise<Exit & { id: string; made: string }>(r => sessions.once("exit", (id, e) => r({ id, made: info.id, ...e })));
  };
  try {
    const cut = await go("255");
    assert.equal(cut.lost, true);
    const again = await go("0", { again: cut.id });
    assert.equal(again.made, cut.id);
    assert.equal(again.lost, false);
    assert.throws(() => sessions.connect({ args: ["0"], server }, { again: cut.id }), /not waiting/);
    assert.equal((await go("1")).lost, false);

    const closed = go("wait");
    assert.deepEqual(sessions.running().busy, ["web (SSH)"]);
    sessions.close([...sessions.map.keys()][0]);
    assert.equal((await closed).lost, false);

    const { id } = await go("255");
    const gone = new Promise(r => sessions.once("exit", r));
    sessions.close(id);
    assert.equal(await gone, id);
    assert.equal(sessions.lost.size, 0);
  } finally {
    process.env.PATH = PATH;
    sessions.killAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a copy is saved as a second server, not over the one it came from", () => {
  const servers = new Servers(fakeStore());
  servers.save({ ...base, name: "web", folder: "/srv/app" });
  const [original] = servers.list();
  assert.equal(original.used, 0);

  // What the dialog sends for a copy: everything but the id.
  const copy = { ...original, id: undefined, used: 0, name: "web copy" };
  const all = servers.save(copy);

  assert.equal(all.length, 2);
  assert.notEqual(all[1].id, original.id);         // its own id, so its own secret
  assert.equal(all[1].name, "web copy");
  assert.equal(all[1].folder, "/srv/app");         // and everything else carried over
  assert.deepEqual(servers.list()[0], original);   // the original untouched
});

test("a copy saved with the id still on it would replace the original", () => {
  // Which is exactly why the dialog drops the id, so pin the behaviour it
  // relies on: save() keys on the id and nothing else.
  const servers = new Servers(fakeStore());
  servers.save({ ...base, name: "web" });
  const [original] = servers.list();
  const all = servers.save({ ...original, name: "web copy" });
  assert.equal(all.length, 1);
  assert.equal(all[0].name, "web copy");
});

test("a tab is connecting until there is something to read in it", () => {
  for (const no of ["", "\r\n", "  ", "\x1b[?25l\x1b[2J\x1b[m\x1b[H", "\x1b]0;C:\\Windows\\ssh.exe\x07\x1b[?25h", "\x1b]0;ssh\x1b\\", "\x1b(B\x1b="]) assert.equal(showsText(no), false, JSON.stringify(no));
  for (const yes of ["deploy@web:~$ ", "\x1b[1mWelcome\x1b[0m", "Are you sure you want to continue connecting (yes/no)? ", "\x1b[?2004h$ "]) assert.equal(showsText(yes), true, JSON.stringify(yes));
});
