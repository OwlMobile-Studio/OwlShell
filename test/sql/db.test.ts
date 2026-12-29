// Connecting, against servers made up here: ones that should not be trusted,
// ones that say nothing, and a lock that falls while all this goes on. What
// real servers do is in db.live.test.ts.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { readCert, tlsOptions } from "../../app/db/cert.ts";
import { plain } from "../../app/db/plain.ts";
import { alive, connections, forked, pids } from "../helpers/databases.ts";
import { FOREIGN } from "../helpers/certs.ts";
import { start } from "../helpers/sftpserver.ts";
import { tmp } from "../helpers/tmp.ts";
import type { Server } from "../../app/types/settings.ts";

const open: net.Server[] = [];
after(() => { for (const s of open) s.close(); });
const listen = (on: (c: net.Socket) => void) => new Promise<number>(ok => {
  const s = net.createServer(c => { c.on("error", () => {}); on(c); });
  open.push(s);
  s.listen(0, "127.0.0.1", () => ok((s.address() as net.AddressInfo).port));
});
const given = { password: "hunter2", remember: false };

// What a server sends first: its version, a salt and what it can do.
function greeting(version: string): Buffer {
  const caps = 0x200 | 0x800 | 0x8000 | 0x80000 | 0x8 | 0x200000;
  const body = Buffer.concat([Buffer.from([10]), Buffer.from(version + "\0"), Buffer.from([1, 0, 0, 0]), Buffer.from("12345678\0"),
    Buffer.from([caps & 255, (caps >> 8) & 255, 45, 2, 0, (caps >> 16) & 255, (caps >> 24) & 255, 21]), Buffer.alloc(10),
    Buffer.from("123456789012\0"), Buffer.from("mysql_clear_password\0")]);
  return Buffer.concat([Buffer.from([body.length, 0, 0, 0]), body]);
}
// Takes the connection into TLS with a certificate of its own, and keeps
// whatever is said to it in there.
const SSL_REQUEST = { postgres: 8, mariadb: 36 };
function impostor(engine: keyof typeof SSL_REQUEST, first: Buffer | null, reply: Buffer | null, heard: Buffer[]) {
  return listen(c => {
    if (first) c.write(first);
    c.once("data", d => {
      c.pause();
      if (d.length > SSL_REQUEST[engine]) c.unshift(d.subarray(SSL_REQUEST[engine]));   // TLS has begun already
      if (reply) c.write(reply);
      const t = new tls.TLSSocket(c, { isServer: true, key: FOREIGN.key, cert: FOREIGN.cert });
      t.on("error", () => {});
      t.on("data", d => heard.push(d));
    });
  });
}

test("a server that is not trusted never hears the user or the password", async () => {
  for (const [engine, first, reply] of [
    ["postgres", null, Buffer.from("S")],
    ["mariadb", greeting("8.4.0"), null],
    // For this one the driver would sign in first and look afterwards.
    ["mariadb", greeting("5.5.5-11.4.2-MariaDB"), null],
  ] as const) {
    const heard: Buffer[] = [];
    const port = await impostor(engine, first, reply, heard);
    const { links } = connections({ engine, port, tls: "verify" });
    const r = await links.connect("g", given);
    assert.ok(r.need === "certificate", JSON.stringify(r));
    assert.equal(r.cert.subject, "self");
    await new Promise(ok => setTimeout(ok, 50));
    assert.equal(Buffer.concat(heard).toString("latin1"), "", `${engine} ${first?.toString("latin1").slice(5, 20)}`);
  }
});

test("a server without TLS is not signed in to when it is required", async () => {
  const heard: Buffer[] = [];
  const port = await listen(c => { c.on("data", d => heard.push(d)); c.once("data", () => c.write("N")); });
  const { links } = connections({ port, tls: "verify" });
  const r = await links.connect("g", given);
  assert.match(r.error || "", /does not offer encryption/);
  assert.equal(Buffer.concat(heard).length, 8);                      // the question whether it has it
});

test("one that says nothing is given up on, and the socket with it", async () => {
  let gone = false;
  const port = await listen(c => { c.resume().on("close", () => { gone = true; }); });
  const { links } = connections({ port }, { timeout: 1500 });
  assert.match((await links.connect("g", given)).error || "", /did not answer in time/);
  await new Promise(ok => setTimeout(ok, 50));
  assert.ok(gone);
});

test("locking ends a connection that is on its way, and forgets what was typed", async () => {
  let gone = false, met = false;
  const port = await listen(c => { met = true; c.resume().on("close", () => { gone = true; }); });
  const { links } = connections({ port });
  links.typed.set("g", { about: "x", password: "x", remember: false });
  const wait = links.connect("g", given);
  while (!met) await new Promise(ok => setTimeout(ok, 20));
  links.closeAll();
  assert.equal((await wait).error, "Stopped.");
  await new Promise(ok => setTimeout(ok, 50));
  assert.ok(gone);
  assert.equal(links.typed.size + links.open.size + links.children.size, 0);
});

test("a certificate that is trusted stays with its server", () => {
  const c = connections({ host: "db.example.com", tls: "verify" });
  c.databases.setCert("g", { kind: "pin", pem: FOREIGN.cert });
  assert.equal(c.save({ user: "anna", database: "other" }).cert?.kind, "pin");
  assert.equal(c.save({ port: "5432" }).cert?.kind, "pin");          // the same as none
  // What the window says of one is not listened to.
  assert.equal(c.databases.save("n", { ...c.databases.find("g"), cert: { kind: "ca", pem: FOREIGN.cert } }).cert, undefined);
  assert.equal(c.save({ host: "db2.example.com" }).cert, undefined);
});

test("a file is a certificate or it is refused", () => {
  assert.equal(readCert({ kind: "ca", pem: `${FOREIGN.cert}\n${FOREIGN.cert}` }).kind, "ca");
  for (const bad of [null, {}, { kind: "ca", pem: "hello" }, { kind: "ca", pem: FOREIGN.key }, { kind: "later", pem: FOREIGN.cert },
    { kind: "pin", pem: FOREIGN.cert + FOREIGN.cert }, { kind: "ca", pem: "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----" }])
    assert.throws(() => readCert(bad), Error, JSON.stringify(bad)?.slice(0, 40));
});

test("a check can never be left out", () => {
  for (const cert of [undefined, { kind: "pin", pem: FOREIGN.cert }, { kind: "ca", pem: FOREIGN.cert }] as const) {
    const o = tlsOptions("db.example.com", cert);
    assert.equal(o.rejectUnauthorized, true);
    assert.ok(Array.isArray(o.ca) && o.ca.length);
    assert.equal(o.servername, "db.example.com");
  }
  assert.equal(tlsOptions("10.0.0.8", undefined).servername, undefined);
});

test("what went wrong is said in plain words, with the server's own beside it", () => {
  const d = { host: "db", port: null, user: "shop", database: "shop" };
  const err = (code: string) => plain(Object.assign(new Error("raw words"), { code }), d, 5432);
  assert.deepEqual(err("ECONNREFUSED"), { error: "Nothing is listening at db, port 5432.", detail: "raw words" });
  assert.match(err("3D000").error, /no database called shop/);
  assert.match(err("whatever").error, /Could not connect/);
  // A name with two addresses fails with both at once.
  assert.match(plain(new AggregateError([Object.assign(new Error("x"), { code: "ECONNREFUSED" })]), d, 1).error, /Nothing is listening/);
});

test("a try that fails leaves no process, and one that crashes is only a failed try", async () => {
  const port = await listen(c => c.destroy());
  const { links } = connections({ port });
  assert.ok((await links.connect("g", given)).error);
  const crash = connections({ port }, { spawn: async () => {
    const c = await forked();
    return { ...c, send: () => c.kill() };
  } });
  assert.match(JSON.stringify(await crash.links.connect("g", given)), /ended by itself/);
  await new Promise(ok => setTimeout(ok, 100));
  assert.deepEqual(pids.filter(alive), []);
});

// ---- through an SSH server ---------------------------------------------------
async function behind({ met = true, forward = true, jump = null as string | null, saved = true } = {}) {
  const srv = await start({ password: "ssh-secret", forward });
  const known = path.join(tmp("kh"), "known_hosts");
  fs.writeFileSync(known, met ? srv.knownHosts() + "\n" : "");
  const login: Server = { id: "s1", name: "web", host: "127.0.0.1", port: srv.port, user: "me", auth: "password", keyFile: null, folder: null, jump, used: 0 };
  return { srv, ssh: { login, knownHosts: [known], ...(saved ? { password: "ssh-secret" } : {}) } };
}

test("the way there goes through the SSH server, and ends with the connection", async () => {
  const { srv, ssh } = await behind();
  let met = 0, gone = false;
  const port = await listen(c => { met++; c.resume().on("close", () => { gone = true; }); });
  const c = connections({ port, host: "127.0.0.1", via: "s1" }, { ssh, timeout: 8000 });
  await c.ready;
  const wait = c.links.connect("g", given);
  for (let i = 0; !met && i < 300; i++) await new Promise(ok => setTimeout(ok, 20));
  assert.equal(met, 1);
  c.links.close("g");
  await wait;
  await new Promise(ok => setTimeout(ok, 150));
  assert.ok(gone);
  assert.deepEqual(c.pids.filter(alive), []);
  await srv.stop();
});

test("which half failed is said: the SSH server, or what is behind it", async () => {
  const closed = await new Promise<number>(ok => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => ok(port)); }); });
  const go = async (o: Parameters<typeof behind>[0], port = closed) => {
    const { srv, ssh } = await behind(o);
    const c = connections({ port, via: "s1" }, { ssh });
    await c.ready;
    const r = await c.links.connect("g", given);
    await srv.stop();
    assert.ok(r.error !== undefined, JSON.stringify(r));
    return `${r.error} ${r.detail}`;
  };
  const [unmet, unsaved, jump, refused, nothing] = await Promise.all([
    go({ met: false }), go({ saved: false }), go({ jump: "gate" }), go({ forward: false }), go({})]);
  assert.match(unmet, /^Could not sign in to the SSH server web\. .*has not seen/s);
  assert.match(unsaved, /^Could not sign in to the SSH server web\. OwlShell has no password saved/);
  assert.match(jump, /jump host/);
  assert.match(refused, /^The SSH server web (does not let|could not reach)/);
  assert.match(nothing, /^The SSH server web could not reach 127\.0\.0\.1/);
  // One that was taken out of the list.
  const none = connections({ via: "gone" });
  assert.match((await none.links.connect("g", given)).error || "", /SSH server/);
});
