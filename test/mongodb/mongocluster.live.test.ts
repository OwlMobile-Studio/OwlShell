// Clusters of MongoDB on real servers: npm run test:db. A replica set of three with a
// user and TLS, by names that mean the same here and in the container, and a sharded one.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { MongoClient, type Document } from "mongodb";
import { pack } from "../../app/db/docedit.ts";
import { readDoc, writeDoc, type Field } from "../../app/db/bson.ts";
import type { DocPage, DocQuery, DocReview, DocSaved } from "../../app/types/db.ts";
import type { DatabaseForm } from "../../app/types/ipc.ts";
import { FOREIGN, SIGNED } from "../helpers/certs.ts";
import { connections } from "../helpers/databases.ts";
import { MONGO } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 40000) => {
  for (const end = Date.now() + ms; !(await ok()); await new Promise(r => setTimeout(r, 200))) if (Date.now() > end) throw new Error(`waited too long for ${what}`);
};
const free = async (n: number) => {
  const all = await Promise.all(Array.from({ length: n }, () => new Promise<net.Server>(ok => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => ok(s)); })));
  const ports = all.map(s => (s.address() as net.AddressInfo).port);
  await Promise.all(all.map(s => new Promise(r => s.close(r))));
  return ports;
};
const SET = `owlshell-cluster-${process.pid}-set`, SHARDS = `owlshell-cluster-${process.pid}-shards`, PASS = "p@ss: w/ord%", given = { password: PASS, remember: false };
const NAMES = ["db1.owl.localhost", "db2.owl.localhost", "db3.owl.localhost"], CLUSTER = "c0.owl.localhost";
const RUN = ["run", "-d", "--rm", "--network", "host", "-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1", ...NAMES.map(n => `--add-host=${n}:127.0.0.1`)], SMALL = "--bind_ip 127.0.0.1 --wiredTigerCacheSizeGB 0.25";
process.env.XDG_RUNTIME_DIR = tmp("run");
const dir = tmp("cluster");
let ports: number[] = [], mongos = 0, dead = 0, dns: dgram.Socket;
const at = (i: number) => `${NAMES[i]}:${ports[i]}`;
const make = (f: Partial<DatabaseForm> = {}, trusted = true) => {
  const c = connections({ engine: "mongodb", cluster: "set", host: at(0), port: "", user: "root", tls: "verify", database: "shop", ...f });
  if (trusted) c.databases.setCert("g", { kind: "ca", pem: SIGNED.ca });
  return c;
};
type Made = ReturnType<typeof make>;
const query = (collection: string, q: Partial<DocQuery> = {}): DocQuery => ({ collection, filter: "", fields: "", sort: "", page: 0, size: 100, ...q });
const count = async (c: Made) => (await c.links.docs<DocPage>("g", "shop", { what: "find", tab: "t", query: query("things") })).docs.length;
const bytes = (name: string, v: string): string => pack(readDoc(writeDoc([{ name, value: { t: "string", v } } as Field])));
const add = async (c: Made, name: string) => {
  const r = await c.links.docs<DocReview>("g", "shop", { what: "review", tab: "t", changes: { collection: "things", changed: [], added: [{ key: "a", now: bytes("_id", name) }] } });
  return { review: r, saved: await c.links.docs<DocSaved>("g", "shop", { what: "apply", tab: "t", id: r.id }) };
};
// Asked of the servers themselves, and not through OwlShell.
const asked = async <T>(i: number, fn: (c: MongoClient) => Promise<T>): Promise<T> => {
  const c = new MongoClient(`mongodb://${at(i)}/`, { directConnection: true, serverSelectionTimeoutMS: 1500, tls: true, ca: SIGNED.ca, auth: { username: "root", password: PASS } });
  try { return await fn(c); } finally { await c.close(); }
};
const primary = async (): Promise<number> => (await Promise.all(ports.map((_, i) => asked(i, async c => !!(await c.db("admin").command({ hello: 1 })).isWritablePrimary).catch(() => false)))).indexOf(true);
const start = (i: number) => docker("exec", "-d", "-u", "mongodb", SET, "bash", "-c", `exec mongod --replSet rs --port ${ports[i]} --dbpath /tmp/d${i} ${SMALL} --keyFile /tmp/key --tlsMode requireTLS --tlsCertificateKeyFile /c/both.pem --tlsCAFile /c/ca.pem --tlsAllowConnectionsWithoutCertificates >/tmp/log${i}`);
const kill = (i: number) => docker("exec", SET, "bash", "-c", `kill -9 $(cat /tmp/d${i}/mongod.lock)`);

// Answers for the one name: where its servers are, and which database holds the user.
function answers(m: Buffer): Buffer {
  let end = 12;
  const labels: string[] = [];
  while (m[end]) { labels.push(m.subarray(end + 1, end + 1 + m[end]!).toString()); end += m[end]! + 1; }
  const type = m.readUInt16BE(end + 1), name = labels.join("."), wire = (n: string) => Buffer.concat([...n.split(".").map(l => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0])]);
  const data = type === 33 && name === `_mongodb._tcp.${CLUSTER}` ? ports.map((p, i) => Buffer.concat([Buffer.from([0, 0, 0, 0, p >> 8, p & 255]), wire(NAMES[i]!)]))
    : type === 33 && name === "_mongodb._tcp.bad.owl.localhost" ? [Buffer.concat([Buffer.from([0, 0, 0, 0, 1, 1]), wire("db.elsewhere.example")])]
    : type === 16 && name === CLUSTER ? [Buffer.from([16, ...Buffer.from("authSource=admin")])] : [];
  const head = Buffer.from(m.subarray(0, 12)), n = data.length;
  head[2] = 0x84 | (m[2]! & 1); head[3] = n ? 0x80 : 0x83;
  head.writeUInt16BE(n, 6); head.writeUInt16BE(0, 8); head.writeUInt16BE(0, 10);
  return Buffer.concat([head, m.subarray(12, end + 5), ...data.map(d => Buffer.concat([Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 5, d.length >> 8, d.length & 255]), d]))]);
}

describe("MongoDB clusters", { skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, "both.pem"), `${SIGNED.key}\n${SIGNED.cert}\n`, { mode: 0o644 });
    fs.writeFileSync(path.join(dir, "ca.pem"), SIGNED.ca, { mode: 0o644 });
    dns = dgram.createSocket("udp4");
    dns.on("message", (m, r) => dns.send(answers(m), r.port, r.address));
    await new Promise<void>(ok => dns.bind(0, "127.0.0.1", ok));
    // The process of the connection asks this one.
    const file = path.join(dir, "dns.mjs");
    fs.writeFileSync(file, `import dns from "node:dns";\ndns.setServers(["127.0.0.1:${dns.address().port}"]);\n`);
    process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ""} --import ${pathToFileURL(file).href}`.trim();
    const all = await free(7);
    ports = all.slice(0, 3); mongos = all[3]!; dead = all[6]!;
    docker(...RUN, "--name", SET, "-v", `${dir}:/c:ro`, MONGO, "bash", "-c", "echo c2VjcmV0c2VjcmV0 >/tmp/key; mkdir /tmp/d0 /tmp/d1 /tmp/d2; chmod 400 /tmp/key; chown -R mongodb /tmp/key /tmp/d?; exec sleep infinity");
    docker(...RUN, "--name", SHARDS, MONGO, "bash", "-c", `mkdir -p /tmp/a /tmp/b; mongod --configsvr --replSet cf --port ${all[4]} --dbpath /tmp/a ${SMALL} >/dev/null & mongod --shardsvr --replSet sh --port ${all[5]} --dbpath /tmp/b ${SMALL} >/dev/null &
      for i in $(seq 100); do mongosh --quiet --port ${all[4]} --eval 'rs.initiate({_id:"cf",configsvr:true,members:[{_id:0,host:"127.0.0.1:${all[4]}"}]})' && break; sleep .3; done
      for i in $(seq 100); do mongosh --quiet --port ${all[5]} --eval 'rs.initiate({_id:"sh",members:[{_id:0,host:"127.0.0.1:${all[5]}"}]})' && break; sleep .3; done
      exec mongos --configdb cf/127.0.0.1:${all[4]} --port ${mongos} --bind_ip 127.0.0.1`);
    await until("the folders", () => { try { docker("exec", SET, "bash", "-c", "test -d /tmp/d2 && [ $(stat -c %U /tmp/d2) = mongodb ]"); return true; } catch { return false; } });
    for (const i of [0, 1, 2]) start(i);
    const inside = (js: string) => docker("exec", SET, "mongosh", "--quiet", "--tls", "--tlsCAFile", "/c/ca.pem", "--host", "localhost", "--tlsAllowInvalidHostnames", "--port", String(ports[0]), "--eval", js);
    await Promise.all([
      (async () => {
        for (const p of ports) await until("a server of the set", () => new Promise(ok => { const s = net.connect(p, "127.0.0.1", () => { s.destroy(); ok(true); }); s.on("error", () => ok(false)); }));
        inside(`rs.initiate({ _id: "rs", settings: { electionTimeoutMillis: 3000 }, members: [${ports.map((_, i) => `{ _id: ${i}, host: "${at(i)}", priority: ${i ? 1 : 2} }`).join(",")}] })`);
        await until("a primary", () => inside("db.hello().isWritablePrimary") === "true");
        inside(`db.getSiblingDB("admin").createUser({ user: "root", pwd: ${JSON.stringify(PASS)}, roles: ["root"] })`);
        await asked(0, c => c.db("shop").collection<Document>("things").insertOne({ _id: "first" } as Document, { writeConcern: { w: 3 } }));
      })(),
      (async () => {
        const c = new MongoClient(`mongodb://127.0.0.1:${mongos}/`, { serverSelectionTimeoutMS: 1000 });
        await until("mongos", () => c.connect().then(() => true, () => false));
        const a = c.db("admin");
        await until("the shard", () => a.command({ addShard: `sh/127.0.0.1:${all[5]}` }).then(() => true, () => false));
        await c.db("shop").collection<Document>("things").insertMany(Array.from({ length: 300 }, (_, i) => ({ _id: i }) as unknown as Document));
        await c.close();
      })(),
    ]);
  });
  after(() => { dns?.close(); for (const n of [SET, SHARDS]) try { execFileSync("docker", ["rm", "-f", "-v", n], { stdio: "ignore" }); } catch { /* gone already */ } });

  test("from one that only follows it finds the primary, and a change goes there", async () => {
    const c = make({ host: at(1) });
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    const s = c.links.state("g");
    assert.ok(s?.open && s.copyOf === undefined, JSON.stringify(s));
    const { review, saved } = await add(c, "second");
    assert.equal(review.atomic, true);
    assert.ok("saved" in saved && saved.saved === 1, JSON.stringify(saved));
    assert.equal(await count(c), 2);
    c.links.closeAll();
  });

  test("one of the servers that were typed is not there", async () => {
    const c = make({ host: `db1.owl.localhost:${dead}, ${at(2)}` });
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    c.links.closeAll();
    const r = await make({ host: `db1.owl.localhost:${dead}` }).links.connect("g", given);
    assert.match(r.error || "", new RegExp(`Nothing is listening at db1.owl.localhost, port ${dead}`));
  });

  test("a wrong password, and one that is asked for", async () => {
    assert.deepEqual(await make().links.connect("g"), { need: "password" });
    const r = await make().links.connect("g", { password: "no", remember: false });
    assert.ok(r.need === "password" && /refused the password/.test(r.wrong?.error || ""), JSON.stringify(r));
  });

  test("a certificate nobody vouches for: which server, and only an authority will do", async () => {
    const c = make({}, false), r = await c.links.connect("g", given);
    assert.ok(r.need === "certificate" && r.cert.why === "unknown" && r.cert.at === at(0), JSON.stringify(r));
    assert.throws(() => c.links.trust("g", r.cert.fingerprint), /authority/);
    c.databases.setCert("g", { kind: "ca", pem: FOREIGN.cert });
    const other = await c.links.connect("g", given);
    assert.equal(other.need, "certificate", "another authority");
    // Of the right authority, and for another name: 127.0.0.1 is in none of them.
    const n = await make({ host: `127.0.0.1:${ports[0]}` }).links.connect("g", given);
    assert.ok(n.need === "certificate" || n.ok, JSON.stringify(n));
  });

  test("+srv: DNS says which servers there are, and where the user is", async () => {
    const c = make({ cluster: "srv", host: CLUSTER });
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    assert.equal(await count(c), 2);
    c.links.closeAll();
    assert.match((await make({ cluster: "srv", host: "none.owl.localhost" }).links.connect("g", given)).error || "", /DNS has no servers for none/);
    assert.match((await make({ cluster: "srv", host: "bad.owl.localhost" }).links.connect("g", given)).error || "", /cannot be used/);
  });

  test("a backup is from the primary, with its own name checked", async () => {
    const c = make({ host: at(2) }), rooms = [process.env.XDG_RUNTIME_DIR!, tmp("saved")];
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    const file = path.join(rooms[1]!, "x.archive");
    const way = await c.links.way("g", "shop"), sock = path.join(rooms[0]!, "way.sock");
    await way.open(sock, false);
    execFileSync("docker", ["run", "--rm", "--network", "none", "-u", `${process.getuid!()}:${process.getgid!()}`, ...rooms.flatMap(r => ["-v", `${r}:${r}`]), "--entrypoint", "mongodump", MONGO, `--uri=mongodb://root:${encodeURIComponent(PASS)}@${encodeURIComponent(sock)}/?directConnection=true&authSource=admin`, "--db=shop", `--archive=${file}`], { stdio: "ignore" });
    assert.equal(await way.shut(sock), null);
    assert.ok(fs.statSync(file).size > 100);
    c.links.closeAll();
  });

  test("another primary is followed: when it steps down, and when it dies", async () => {
    const c = make({ host: at(0) });
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    const since = (() => { const s = c.links.state("g"); return s?.open ? s.since : 0; })(), was = await primary();
    await asked(was, x => x.db("admin").command({ replSetStepDown: 20, secondaryCatchUpPeriodSecs: 10 })).catch(() => { /* it can close the connection */ });
    await until("another primary", async () => { const p = await primary(); return p >= 0 && p !== was; });
    const third = await add(c, "third");
    assert.ok("saved" in third.saved, JSON.stringify(third));
    const now = await primary();
    kill(now);
    const fourth = await add(c, "fourth");
    assert.ok("saved" in fourth.saved, JSON.stringify(fourth));
    assert.equal(await count(c), 4);
    const s = c.links.state("g");
    assert.ok(s?.open && s.since === since, "never lost");
    // With one left there can be no primary, and it says so.
    const next = await primary();
    kill(next);
    await assert.rejects(add(c, "fifth"), /primary|closed/);
    assert.match((await make({ host: `${at(0)}, ${at(1)}, ${at(2)}` }).links.connect("g", given)).error || "", /none of its servers takes changes/);
    // And with none, it is lost.
    for (const i of [0, 1, 2]) if (i !== now && i !== next) kill(i);
    await until("it to be lost", () => !c.links.state("g")?.open, 15000);
    c.links.closeAll();
  });

  test("a sharded one, through mongos: read, saved as one, and stopped", async () => {
    const c = make({ host: `127.0.0.1:${mongos}`, user: "", tls: "off" }, false);
    assert.deepEqual(await c.links.connect("g"), { ok: true });
    assert.equal(await count(c), 100);
    const r = await add(c, "x");
    assert.ok(r.review.atomic && "saved" in r.saved, JSON.stringify(r));
    c.links.closeAll();
  });
});
