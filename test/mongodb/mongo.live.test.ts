// MongoDB on real servers: npm run test:db. One with users and TLS, which SSH
// leads to as well, and a replica set of two without either.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { OwlDb } from "../../app/owldb/index.ts";
import type { AgentRan, PaneAsk } from "../../app/types/ipc.ts";
import { GONE, Refusal } from "../../app/db/process.ts";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BSON, MongoClient, type Document } from "mongodb";
import pg from "pg";
import type { DocAsk } from "../../app/db/link.ts";
import type { DocMade, DocPlanned, DocWish, DocSample, DocStep, DocWrite, DocChanges, DocDraft, DocReview, DocSaved, DocFields, DocNode, DocObject, DocPage, DocQuery, DocSql } from "../../app/types/db.ts";
import type { DatabaseForm } from "../../app/types/ipc.ts";
import type { Server } from "../../app/types/settings.ts";
import { readDoc, writeDoc, type Field } from "../../app/db/bson.ts";
import { clashOf, pack, planOf, rebase, unpack } from "../../app/db/docedit.ts";
import { mapOf } from "../../app/db/mongofind.ts";
import { readValue, writeValue } from "../../app/db/mongosh.ts";
import { random, someDoc, someEdit } from "../helpers/docs.ts";
import { FOREIGN } from "../helpers/certs.ts";
import { alive, connections } from "../helpers/databases.ts";
import { MONGO, IMAGES } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";
import { tools } from "../helpers/tools.ts";
import { Native } from "../../app/db/native.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const until = async (what: string, ok: () => Promise<boolean> | boolean, ms = 60000) => {
  for (const end = Date.now() + ms; !(await ok()); await new Promise(r => setTimeout(r, 200))) if (Date.now() > end) throw new Error(`waited too long for ${what}`);
};
const portOf = (name: string, inside: number) => Number(docker("port", name, String(inside)).split("\n")[0]!.split(":").pop());
const NET = `owlshell-mongo-${process.pid}`, ONE = `${NET}-one`, SET = `${NET}-set`, SSHD = `${NET}-ssh`, PG = `${NET}-pg`;
// 8 and 9 do not start on Linux 6.19 to 7.0.13 without the first (SERVER-121912).
const SMALL = ["-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1"], CACHE = ["--wiredTigerCacheSizeGB", "0.25"];
const PASS = "p@ss: w/ord%", given = { password: PASS, remember: false };
// Its own, as another run beside this one has sockets too.
process.env.XDG_RUNTIME_DIR = tmp("run");
const ssh = { login: { id: "s1", name: "gate", host: "127.0.0.1", port: 0, user: "me", auth: "password", keyFile: null, folder: null, jump: null, used: 0 } as Server, password: "ssh secret", knownHosts: [] as string[] };
let one = 0, first = 0, second = 0, pgPort = 0;
const make = (f: Partial<DatabaseForm> = {}, over = {}) => connections({ engine: "mongodb", port: one, user: "root", ...f }, over);
const quick = { serverSelectionTimeoutMS: 1000, directConnection: true };

const ODD = new Map<string, unknown>([["_id", new BSON.Int32(1)], ["b", new BSON.Double(5)], ["10", new BSON.Int32(5)], ["2", BSON.Long.fromString("9007199254740993")], ["a.b", BSON.Decimal128.fromString("1.10")], ["$x", null], ["at", new Date(5)],
  ["re", new BSON.BSONRegExp("a/b", "x")], ["bin", new BSON.Binary(Buffer.from("hi"), 128)], ["list", Array.from({ length: 120 }, (_, i) => i)], ["long", "é".repeat(3000)], ["deep", new Map([["7", new Map([["x", new BSON.MinKey()]])]])]]);
const query = (collection: string, q: Partial<DocQuery> = {}): DocQuery => ({ collection, filter: "", fields: "", sort: "", page: 0, size: 100, ...q });
const idOf = (d: DocNode | undefined) => d?.kids?.find(k => k.name === "_id")?.value.text;

describe("MongoDB", { skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    const dir = tmp("mongo");
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, "both.pem"), `${FOREIGN.key}\n${FOREIGN.cert}\n`, { mode: 0o644 });
    docker("network", "create", NET);
    docker("run", "-d", "--rm", "--name", SSHD, "--network", NET, "-p", "127.0.0.1:0:22", IMAGES.PostgreSQL, "sh", "-c",
      "apk add -q openssh-server >/dev/null 2>&1; ssh-keygen -A >/dev/null; adduser -D me; echo 'me:ssh secret' | chpasswd 2>/dev/null; exec /usr/sbin/sshd -D -e -o AllowTcpForwarding=yes");
    docker("run", "-d", "--rm", "--name", ONE, "--network", NET, ...SMALL, "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", `MONGO_INITDB_ROOT_PASSWORD=${PASS}`, "-v", `${dir}:/c:ro`, "-p", "127.0.0.1:0:27017", MONGO,
      "--tlsMode", "preferTLS", "--tlsCertificateKeyFile", "/c/both.pem", "--tlsCAFile", "/c/both.pem", "--tlsAllowConnectionsWithoutCertificates", ...CACHE);
    docker("run", "-d", "--rm", "--name", SET, "--network", NET, ...SMALL, "-p", "127.0.0.1:0:27017", "-p", "127.0.0.1:0:27018", MONGO, "bash", "-c",
      `mkdir -p /tmp/b && chown -R mongodb /tmp/b; mongod --replSet rs --port 27018 --dbpath /tmp/b --bind_ip_all ${CACHE.join(" ")} >/dev/null & exec mongod --replSet rs --bind_ip_all ${CACHE.join(" ")}`);
    docker("run", "-d", "--rm", "--name", PG, "-e", "POSTGRES_PASSWORD=pg", "-p", "127.0.0.1:0:5432", IMAGES.PostgreSQL);
    pgPort = portOf(PG, 5432);
    one = portOf(ONE, 27017); first = portOf(SET, 27017); second = portOf(SET, 27018);
    ssh.login.port = portOf(SSHD, 22);
    ssh.knownHosts = [path.join(dir, "known_hosts")];
    await Promise.all([
      until("PostgreSQL", async () => { const x = new pg.Client({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "pg", database: "postgres" }); x.on("error", () => {}); try { await x.connect(); await x.query("SELECT 1"); return true; } catch { return false; } finally { x.end().catch(() => {}); } }),
      until("ssh", () => {
        try { fs.writeFileSync(ssh.knownHosts[0]!, docker("exec", SSHD, "sh", "-c", "cat /etc/ssh/ssh_host_*_key.pub").split("\n").map(l => `[127.0.0.1]:${ssh.login.port} ${l.split(" ").slice(0, 2).join(" ")}`).join("\n") + "\n"); } catch { return false; }
        return docker("exec", SSHD, "sh", "-c", "netstat -ltn | grep -c ':22 ' || true") !== "0";
      }),
      (async () => {
        const c = new MongoClient(`mongodb://127.0.0.1:${one}/`, { ...quick, auth: { username: "root", password: PASS } });
        await until("the server with users", () => c.connect().then(() => true, () => false));
        const shop = c.db("shop");
        await shop.collection("orders").insertOne({ a: 1 });
        await shop.collection("Notes").insertOne({ a: 1 });
        await shop.createCollection("paid", { viewOn: "orders", pipeline: [] });
        await shop.createCollection("temps", { timeseries: { timeField: "at" } });
        const big = shop.collection<{ _id: unknown }>("big");
        for (let i = 0; i < 200000; i += 40000) await big.insertMany(Array.from({ length: 40000 }, (_, j) => ({ _id: i + j, p: (i + j) % 97, q: (i + j) % 7 })));
        await big.insertMany([{ _id: "text" }, { _id: new Map([["b", 1], ["10", 2]]) }, { _id: true }]);
        await big.createIndex({ p: 1 });
        await shop.collection("types").insertOne(ODD as unknown as Document);
        await shop.collection("heavy").insertMany(Array.from({ length: 6 }, (_, i) => ({ n: i, s: "x".repeat(12_000_000) })));
        await c.db("other").collection("things").insertOne({ a: 1 });
        await shop.command({ createRole: "one", privileges: [{ resource: { db: "shop", collection: "orders" }, actions: ["find"] }], roles: [] });
        await shop.command({ createUser: "anna", pwd: PASS, roles: ["one"] });
        await c.close();
      })(),
      (async () => {
        const c = new MongoClient(`mongodb://127.0.0.1:${first}/`, quick), b = new MongoClient(`mongodb://127.0.0.1:${second}/`, quick);
        await until("the first of the set", () => c.connect().then(() => true, () => false));
        await until("the second of the set", () => b.connect().then(() => true, () => false));
        await c.db("admin").command({ replSetInitiate: { _id: "rs", members: [{ _id: 0, host: "localhost:27017", priority: 2 }, { _id: 1, host: "localhost:27018", priority: 0 }] } });
        await until("the set", async () => !!(await c.db("admin").command({ hello: 1 })).isWritablePrimary && !!(await b.db("admin").command({ hello: 1 })).secondary);
        await c.close(); await b.close();
      })(),
    ]);
  });
  after(() => { for (const a of [["rm", "-f", "-v", ONE, SET, SSHD, PG], ["network", "rm", NET]]) try { execFileSync("docker", a, { stdio: "ignore" }); } catch { /* gone already */ } });

  test("connects, says what it is, and lists what is in a database", async () => {
    const c = make();
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    const state = c.links.state("g");
    assert.ok(state?.open && state.product === "MongoDB" && /^\d+\.\d+/.test(state.version) && state.copyOf === undefined, JSON.stringify(state));
    assert.ok((await c.links.names("g")).some(d => d.name === "other" && d.allowed));
    const want: DocObject[] = [{ name: "Notes", kind: "collection" }, { name: "big", kind: "collection" }, { name: "heavy", kind: "collection" }, { name: "orders", kind: "collection" }, { name: "paid", kind: "view" }, { name: "temps", kind: "timeseries" }, { name: "types", kind: "collection" }];
    assert.deepEqual((await c.links.docs<DocObject[]>("g", "shop", { what: "collections" })).sort((a, b) => (a.name < b.name ? -1 : 1)), want);
    await assert.rejects(c.links.docs("g", "other", { what: "collections" }), /not chosen/);
    await assert.rejects(c.links.ask("g", "shop", { what: "schemas" }), /does not take SQL/);
    const mine = c.pids.at(-1)!;
    c.links.closeAll();
    await until("its process to end", () => !alive(mine), 4000);
  });

  test("a password: asked for, refused, and kept", async () => {
    const c = make();
    assert.deepEqual(await c.links.connect("g"), { need: "password" });
    const wrong = await c.links.connect("g", { password: "no", remember: true });
    assert.ok(wrong.need === "password" && /refused the password for root/.test(wrong.wrong?.error || ""), JSON.stringify(wrong));
    assert.equal(c.secrets.has("db:g"), false);
    assert.deepEqual(await c.links.connect("g", { password: PASS, remember: true }), { ok: true });
    c.links.closeAll();
    assert.deepEqual(await c.links.connect("g"), { ok: true });
    c.links.closeAll();
  });

  test("a user of another database than admin sees only what is theirs", async () => {
    const lost = make({ user: "anna" }), r = await lost.links.connect("g", given);
    assert.ok(r.need === "password" && /in the database admin/.test(r.wrong?.error || ""), JSON.stringify(r));
    const c = make({ user: "anna", authDb: "shop" });
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    assert.deepEqual((await c.links.names("g")).map(d => d.name), ["shop"]);
    assert.deepEqual(await c.links.docs("g", "shop", { what: "collections" }), [{ name: "orders", kind: "collection" }]);
    c.links.closeAll();
  });

  test("without a user: where there are none, and where one is needed", async () => {
    const c = make({ user: "", port: first });
    assert.deepEqual(await c.links.connect("g"), { ok: true });
    c.links.closeAll();
    assert.match((await make({ user: "" }).links.connect("g")).error || "", /wants to know who you are/);
  });

  test("a certificate it made itself is shown, trusted, and then the only one", async () => {
    const c = make({ tls: "verify" }), r = await c.links.connect("g", given);
    assert.ok(r.need === "certificate" && r.cert.why === "unknown", JSON.stringify(r));
    c.links.trust("g", r.cert.fingerprint);
    assert.deepEqual(await c.links.connect("g"), { ok: true });
    c.links.closeAll();
  });

  test("a server without TLS gets no password", async () => {
    const r = await make({ tls: "verify", port: first }).links.connect("g", given);
    assert.match(r.error || "", /not offer encryption/, JSON.stringify(r));
  });

  test("of a replica set: the first by its address here, and a copy says what it is", async () => {
    const a = make({ user: "", port: first }), b = make({ user: "", port: second });
    assert.deepEqual(await a.links.connect("g"), { ok: true });
    assert.deepEqual(await b.links.connect("g"), { ok: true });
    const [x, y] = [a, b].map(c => c.links.state("g"));
    assert.ok(x?.open && x.copyOf === undefined, JSON.stringify(x));
    assert.ok(y?.open && y.copyOf === "localhost:27017", JSON.stringify(y));
    assert.deepEqual(await b.links.docs("g", "shop", { what: "collections" }), []);        // a copy can be read
    // Neither of these has a user, and one is not the first.
    const out = tmp("follower");
    for (const x of [a, b]) {
      const native = new Native(() => [tools(MONGO, ["mongodump"], out, [out, process.env.XDG_RUNTIME_DIR!])]), p = await native.backup("n", await x.links.way("g", "shop"), { from: { group: "g", database: "shop" }, format: "archive", what: "both", gzip: false, drop: false, owners: false, privileges: false });
      assert.ok(!p.no && !p.command.includes("config"), p.no || p.command);
      const r = await native.run("n", p.id, path.join(out, "x.archive"), () => {});
      assert.ok("done" in r, JSON.stringify(r));
    }
    a.links.closeAll(); b.links.closeAll();
  });

  test("through SSH, with and without TLS, and no port is opened here", async () => {
    const room = process.env.XDG_RUNTIME_DIR || "/tmp", rooms = () => fs.readdirSync(room).filter(f => f.startsWith("owlshell-") && fs.existsSync(path.join(room, f, "db.sock"))), were = rooms();
    for (const tls of ["off", "verify"] as const) {
      const c = make({ host: ONE, port: 27017, via: "s1", tls }, { ssh });
      await c.ready;
      let r = await c.links.connect("g", given);
      if (tls === "verify") { assert.ok(r.need === "certificate", JSON.stringify(r)); c.links.trust("g", r.cert.fingerprint); r = await c.links.connect("g"); }
      assert.deepEqual(r, { ok: true });
      assert.equal((await c.links.docs<DocObject[]>("g", "shop", { what: "collections" })).length, 7);
      // The way for a program of its own, which knows of neither SSH nor TLS.
      const w = await c.links.way("g", "shop"), at = path.join(tmp("way"), "db.sock");
      await w.open(at, false);
      const own = new MongoClient(`mongodb://${encodeURIComponent(at)}/`, { ...quick, serverSelectionTimeoutMS: 5000, auth: { username: w.user, password: w.password }, authSource: w.authDb });
      assert.equal(await own.db("shop").collection("orders").countDocuments(), 1);
      assert.equal(fs.statSync(at).mode & 0o777, 0o600);
      await own.close();
      assert.equal(await w.shut(at), null);
      assert.ok(!fs.existsSync(at));
      const mine = c.pids.at(-1)!;
      assert.ok(!execFileSync("ss", ["-ltnp"], { encoding: "utf8" }).includes(`pid=${mine},`), "it listens on a port");
      c.links.closeAll();
      await until("its process to end", () => !alive(mine), 4000);
    }
    const none = make({ host: ONE, port: 9, via: "s1" }, { ssh });
    await none.ready;
    assert.match((await none.links.connect("g", given)).error || "", /SSH server gate could not reach/);
    assert.deepEqual(rooms(), were, "a socket was left behind");
  });

  describe("documents", () => {
    let c: ReturnType<typeof make>;
    const find = (collection: string, q: Partial<DocQuery> = {}, tab = "t") => c.links.docs<DocPage>("g", "shop", { what: "find", tab, query: query(collection, q) });
    before(async () => { c = make(); assert.deepEqual(await c.links.connect("g", given), { ok: true }); });
    after(() => c.links.closeAll());

    test("every type and every name comes back as it is, in its order", async () => {
      const p = await find("types"), d = p.docs[0]!, text = (n: string) => d.kids!.find(k => k.name === n)!.value;
      assert.deepEqual(d.kids!.map(k => k.name), [...ODD.keys()]);
      assert.deepEqual(["b", "10", "2", "a.b", "$x", "re", "bin"].map(n => text(n).text), ["Double(5)", "5", 'NumberLong("9007199254740993")', 'NumberDecimal("1.10")', "null", 'BSONRegExp("a/b", "x")', 'BinData(128, "aGk=")']);
      assert.deepEqual([text("list").size, text("list").kids!.length, text("long").size, text("long").cut], [120, 50, 3000, true]);
      const at = (n: string) => d.kids!.findIndex(k => k.name === n), open = (path: number[], from = 0) => c.links.docs<DocNode>("g", "shop", { what: "open", tab: "t", doc: 0, path, from });
      assert.deepEqual((await open([at("list")], 50)).kids!.map(k => k.name), Array.from({ length: 70 }, (_, i) => String(i + 50)));
      assert.equal((await open([at("long")])).text, "é".repeat(3000));
      const all = await c.links.docs<{ text: string }>("g", "shop", { what: "text", tab: "t", doc: 0, path: [] }), x = readValue(all.text);
      assert.ok(x.t === "object");
      assert.equal(Buffer.from(writeDoc(x.v)).toString("hex"), Buffer.from(BSON.serialize(ODD)).toString("hex"));
      await assert.rejects(open([99]), /not on screen/);
    });

    test("pages by _id never repeat or miss one, and the last is as fast as the first", async () => {
      for (const sort of ["", "{ _id: -1 }"]) {
        const seen: string[] = [], took: number[] = [];
        for (let page = 0, more = true; more; page++) {
          const p = await find("big", { page, size: 2000, sort });
          seen.push(...p.docs.map(d => idOf(d) ?? "none")); took.push(p.ms); ({ more } = p);
          assert.equal(p.from, page * 2000);
        }
        assert.equal(seen.length, 200003); assert.equal(new Set(seen).size, 200003);
        assert.equal(seen[sort ? 200002 : 0], "0");
        const mid = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
        assert.ok(mid(took.slice(-20)) < mid(took.slice(0, 20)) * 2 + 20, `first ${mid(took.slice(0, 20))} ms, last ${mid(took.slice(-20))} ms`);
      }
      const jump = await find("big", { page: 10, filter: "{ q: 3 }" });                // not come to by the pages before
      assert.equal(idOf(jump.docs[0]), String(7 * 1000 + 3));
    });

    test("a filter, fields and a sort, and whether an index helps", async () => {
      const a = await find("big", { filter: "{ p: { $gte: 96 } }", fields: "{ p: 1 }", sort: "{ q: -1 }" });
      assert.deepEqual(a.docs[0]!.kids!.map(k => k.name), ["_id", "p"]);
      assert.equal(a.plan?.index, "p_1"); assert.equal(a.plan.all, false); assert.equal(a.plan.sorts, true);
      assert.equal(a.command, 'db.getCollection("big").find({ p: { $gte: 96 } }, { p: 1 }).sort({ q: -1, _id: 1 }).limit(100)');
      assert.deepEqual((await find("big", { filter: "{ q: 3 }" })).plan, { index: null, all: true, sorts: false });
      assert.equal((await find("big", { filter: "{ _id: 5 }" })).plan?.index, "_id_");
      assert.deepEqual((await find("big")).plan, { index: null, all: false, sorts: false });
      assert.deepEqual(await c.links.docs("g", "shop", { what: "count", tab: "t", query: query("big", { filter: "{ q: 3 }" }) }), { count: 28571 });
      assert.equal((await c.links.docs<Record<string, number>>("g", "shop", { what: "sizes" })).big, 200003);
      assert.equal((await find("paid")).docs.length, 1);
      assert.equal((await find("temps")).docs.length, 0);
    });

    test("the fields of a sample, of a view and a time series too", async () => {
      const fields = (collection: string) => c.links.docs<DocFields>("g", "shop", { what: "fields", tab: "t", collection });
      const big = await fields("big");
      assert.equal(big.docs, 1000);
      assert.deepEqual(big.fields.map(f => f.path[0]).sort(), ["_id", "p", "q"]);
      assert.ok(big.fields.every(f => f.of === 1000 && f.types[0]!.t === "int" && f.values.length === 3), JSON.stringify(big.fields));
      const odd = await fields("types");
      assert.deepEqual(odd.fields.filter(f => f.path.length === 1).map(f => [f.path[0], f.types[0]!.t]).slice(0, 5), [["_id", "int"], ["b", "double"], ["10", "int"], ["2", "long"], ["a.b", "decimal"]]);
      assert.equal((await fields("paid")).docs, 1);
      assert.deepEqual((await fields("temps")).fields, []);
      const heavy = await fields("heavy");
      assert.ok(heavy.docs >= 4 && heavy.docs <= 6);
    });

    // The same rows on both, in PostgreSQL as its columns and here as documents. What is
    // null there is null here in one half of them, and missing in the other.
    test("SQL finds what PostgreSQL finds from the same rows", { timeout: 60000 }, async () => {
      const db = new pg.Client({ host: "127.0.0.1", port: pgPort, user: "postgres", password: "pg", database: "postgres" });
      await db.connect();
      try {
        const some = <T>(all: T[], i: number): T => all[i % all.length]!, words = ["Lamp", "lamp", "La%p", "a_b", "x\ny", "", "Lamp.", "50%"];
        const rows = Array.from({ length: 300 }, (_, i) => ({ _id: i, a: i % 7 ? i % 5 : null, b: i % 4 ? (i % 9) - 4.5 : null, c: i % 6 ? some(words, i * 7) : null, d: i % 5 ? i % 2 === 0 : null, city: i % 3 ? some(["Hue", "Ha Noi"], i >> 1) : null }));
        await db.query('CREATE TABLE same (_id int PRIMARY KEY, a int, b float8, c text COLLATE "C", d bool, city text COLLATE "C")');
        for (const r of rows) await db.query("INSERT INTO same VALUES ($1, $2, $3, $4, $5, $6)", Object.values(r));
        const full = (o: Record<string, unknown>, i: number) => Object.fromEntries(Object.entries(o).filter(([, v]) => i % 2 || v !== null));
        const own = new MongoClient(`mongodb://root:${encodeURIComponent(PASS)}@127.0.0.1:${one}/`, quick);
        try { await own.db("shop").collection<Document>("same").insertMany(rows.map(({ city, ...r }, i) => full({ ...r, address: city === null && i % 2 === 0 ? {} : { city } }, i))); } finally { await own.close(); }
        // The same ones every time, or a mistake could not be found again.
        let seed = 7;
        const any = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n; }, of = <T>(...x: T[]): T => x[any(x.length)]!;
        const text = () => `'${of("Lamp", "La%", "%p", "%a%", "_amp", "a\\_b", "x%y", "%", "50\\%", "Lamp.", "x_y", "")}'`;
        const leaf = (): string => of(
          () => `${of("a", "b")} ${of("=", "<>", "<", "<=", ">", ">=", "!=")} ${of("0", "1", "3", "-0.5", "1.5", "2.0")}`, () => `${of("1", "2")} ${of("=", "<", ">=")} ${of("a", "b")}`,
          () => `${of("a", "b")} ${of("", "not ")}between ${of("-1", "0", "2")} and ${of("1", "3")}`, () => `a ${of("", "not ")}in (${of("1", "0, 2", "1, 3, 4")})`, () => `c ${of("", "not ")}in ('Lamp', '50%')`,
          () => `${of("a", "b", "c", "d", "address.city")} is ${of("", "not ")}null`, () => `c ${of("", "not ")}like ${text()}`, () => `c ${of("=", "<>", "<", ">=")} ${of("'Lamp'", "'a_b'", "''")}`, () => `d ${of("=", "<>")} ${of("true", "false")}`, () => `address.city ${of("=", "<>", "like")} ${of("'Hue'", "'H%'")}`)();
        const cond = (deep: number): string => (!deep || !any(4) ? leaf() : of(() => `${cond(deep - 1)} ${of("and", "or")} ${cond(deep - 1)}`, () => `${cond(deep - 1)} ${of("and", "or")} ${cond(deep - 1)}`, () => `(${cond(deep - 1)})`, () => `not (${cond(deep - 1)})`, () => `not ${leaf()}`)());
        let found = 0;
        const one_ = async (sql: string) => {
          const theirs = (await db.query(sql.replaceAll("address.city", "city"))).rows.map(r => Number(r._id));
          const t = await c.links.docs<DocSql>("g", "shop", { what: "sql", sql, size: 500 });
          const p = await c.links.docs<DocPage>("g", "shop", { what: "find", tab: "sql", query: { collection: t.collection, filter: t.filter, fields: t.fields, sort: t.sort, skip: t.skip, limit: t.limit, page: 0, size: 500 } });
          assert.equal(p.command, t.command);
          assert.deepEqual(p.docs.map(d => Number(idOf(d))), theirs, `${sql}\n${t.command}`);
          found += theirs.length ? 1 : 0;
        };
        for (let i = 0; i < 400; i++) await one_(`select _id, a from same where ${cond(3)} order by ${of("_id", "_id desc", "a nulls first, _id", "c desc nulls last, _id desc", "b desc nulls last, _id")}${of("", "", " limit 20", " limit 7 offset 3", " offset 250")}`);
        assert.ok(found > 150, `only ${found} of them found something`);
        // And what is counted and added up, with each number as it is.
        const near = (x: unknown): unknown => (x === null || typeof x === "boolean" ? x : x !== "" && !Number.isNaN(Number(x)) ? Number(Number(x).toFixed(6)) : x);
        const shown = (n?: DocNode): unknown => (!n || n.t === "null" ? null : n.t === "bool" ? n.text === "true" : near(n.t === "string" ? n.text : n.text.replace(/^\w+\("?([^"]*)"?\)$/, "$1")));
        let groups = 0;
        for (let i = 0; i < 200; i++) {
          const by = of([], ["a"], ["c"], ["address.city"], ["d", "a"], ["address.city", "d"], ["c", "a", "d"]), sums = ["count(*)", "count(b)", "sum(a)", "sum(b)", "avg(b)", "min(b)", "max(a)", "max(c)", "count(c)"], pick = [of(...sums), of(...sums)];
          const sql = `select ${[...by, ...pick.map((x, k) => `${x} as x${k}`)].join(", ")} from same ${of("", `where ${cond(2)}`)} ${by.length ? `group by ${by.join(", ")}` : ""} ${of("", "having count(*) > 3", "having max(b) >= 1 or count(*) = 2", "having not (sum(b) > 0)", ...(by.length ? [`having ${by[0]} is not null`] : []))}`;
          const theirs = (await db.query({ text: sql.replaceAll("address.city", "city").replace(/sum\((\w)\)/g, "coalesce(sum($1), 0)"), rowMode: "array" })).rows as unknown[][];
          const t = await c.links.docs<DocSql>("g", "shop", { what: "sql", sql, size: 500 }), p = await c.links.docs<DocPage>("g", "shop", { what: "steps", tab: "sql", query: { collection: t.collection, steps: t.steps! }, page: 0, size: 500, again: true });
          assert.equal(p.command, t.command);
          const names = [...by, "x0", "x1"], get = (d: DocNode, n: string): DocNode | undefined => n.split(".").reduce<DocNode | undefined>((x, k) => x?.kids?.find(y => y.name === k)?.value, d);
          const mine = p.docs.map(d => JSON.stringify(names.map(n => shown(get(d, n))))).sort(), want = theirs.map(r => JSON.stringify(r.map(near))).sort();
          // With nothing to count, SQL still has a row, which is said beside the query.
          if (!by.length && !mine.length) { assert.match(t.notes.join(), /not a 0/); continue; }
          assert.deepEqual(mine, want, `${sql}\n${t.command}`);
          groups += want.length;
        }
        assert.ok(groups > 400, `only ${groups} groups`);
      } finally { await db.end(); }
    });

    test("SQL over more than one page, counted, and what it says of a collection", async () => {
      const sql = (sql: string) => c.links.docs<DocSql>("g", "shop", { what: "sql", sql, size: 100 });
      const t = await sql("select q as n from shop.big limit 250 offset 1000"), q = (page: number): DocQuery => ({ collection: t.collection, filter: t.filter, fields: t.fields, sort: t.sort, skip: t.skip, limit: t.limit, page, size: 100 });
      assert.equal(t.collection, "big");
      const pages: DocPage[] = [];
      for (const i of [0, 1, 2, 3]) pages.push(await c.links.docs<DocPage>("g", "shop", { what: "find", tab: "p", query: q(i) }));
      assert.deepEqual(pages.map(p => [p.from, p.docs.length, p.more]), [[0, 100, true], [100, 100, true], [200, 50, false], [300, 0, false]]);
      assert.match(pages[2]!.command, /\.skip\(1200\)\.limit\(50\)$/);
      assert.deepEqual(await c.links.docs("g", "shop", { what: "count", tab: "p", query: q(0) }), { count: 250 });
      // Another value under the name _id must not say where a page begins.
      const same = await sql("select q as _id from big limit 150"), ask = (page: number) => c.links.docs<DocPage>("g", "shop", { what: "find", tab: "s", query: { ...q(page), fields: same.fields, skip: 0, limit: 150 } });
      const a = await ask(0), b = await ask(1), real = await find("big", { size: 500, fields: "{ q: 1 }" });
      assert.deepEqual([...a.docs, ...b.docs].map(idOf), real.docs.slice(0, 150).map(d => d.kids!.find(k => k.name === "q")!.value.text));
      // As mongosh has it, and what it says can be typed again.
      const typed = await sql("db.big.find({ q: { $gte: 0 } }, { q: 1 }).sort({ q: -1 }).skip(10).limit(3)"), again = await sql(typed.command);
      assert.equal(again.command, typed.command);
      const three = await c.links.docs<DocPage>("g", "shop", { what: "find", tab: "c", query: { ...typed, page: 0, size: 100 } }), top = await find("big", { sort: "{ q: -1 }" });
      assert.deepEqual([three.docs.map(idOf), three.more, three.command], [top.docs.slice(10, 13).map(idOf), false, typed.command]);
      await assert.rejects(sql("db.big.drop()"), /drop changes something/);
      assert.match((await sql("select * from Big")).notes[0]!, /not in the list.*There is big\./);
      assert.equal((await sql("select * from paid")).command, 'db.getCollection("paid").find().limit(100)');
      await assert.rejects(sql("select upper(q) from big"), (e: unknown) => { assert.deepEqual((e as { said?: { typed?: unknown } }).said?.typed, { part: "sql", at: -1 }); return true; });
    });

    // Each on a server that stands alone and on a replica set, where all of it is one.
    for (const set of [false, true]) describe(set ? "changed, in a replica set" : "changed, on a server alone", () => {
      let e: ReturnType<typeof make>, raw: MongoClient;
      before(async () => {
        e = set ? make({ port: first, user: "" }) : make();
        assert.deepEqual(await e.links.connect("g", set ? { password: "", remember: false } : given), { ok: true });
        raw = new MongoClient(set ? `mongodb://127.0.0.1:${first}/` : `mongodb://root:${encodeURIComponent(PASS)}@127.0.0.1:${one}/`, quick);
      });
      after(async () => { e.links.closeAll(); await raw.close(); });
      const ask = <T>(a: DocAsk) => e.links.docs<T>("g", "shop", a), coll = (name: string) => raw.db("shop").collection<Document>(name);
      const bytes = async (name: string) => { const all: Field[][] = []; for await (const d of coll(name).find({}, { raw: true, sort: { _id: 1 } })) all.push(readDoc(Buffer.from(d as unknown as Buffer))); return all; };
      const fill = async (name: string, docs: Field[][]) => { await coll(name).drop().catch(() => {}); if (docs.length) await coll(name).insertMany(docs.map(d => mapOf(d) as unknown as Document)); };
      const send = async (collection: string, c: Partial<DocChanges>) => { const r = await ask<DocReview>({ what: "review", tab: "t", changes: { collection, changed: [], added: [], ...c } }); assert.equal(r.atomic, set); return ask<DocSaved>({ what: "apply", tab: "t", id: r.id }); };
      const text = (d: Field[]) => writeValue({ t: "object", v: d }), D = (t: string): Field[] => { const x = readValue(t); assert.ok(x.t === "object"); return x.v; };

      test("edits by chance are there to the byte, beside what somebody else did", { timeout: 60000 }, async () => {
        const r = random(set ? 5 : 3), was = Array.from({ length: 300 }, (_, i) => someDoc(r, i)), now = was.map(d => (r(12) ? someEdit(r, d) : null)), theirs = was.map(d => (r(3) ? d : someEdit(r, d)));
        await fill("ed", was);
        assert.deepEqual((await bytes("ed")).map(text), was.map(text));
        // Each by itself, so that one that clashes says nothing of the others.
        await fill("ed", theirs);
        const want: (string | null)[] = [];
        let clashes = 0, whole = 0;
        for (let i = 0; i < was.length; i++) {
          const w = was[i]!, n = now[i]!, t = theirs[i]!;
          if (n && pack(n) === pack(w)) { want.push(text(t)); continue; }
          const a = await send("ed", { changed: [{ key: String(i), was: pack(w), now: n && pack(n) }] }), bad = clashOf(w, n, t);
          if (bad.length) {
            assert.ok("clashes" in a, `${JSON.stringify(a)} ${text(w)}\n${n && text(n)}\n${text(t)}`);
            assert.deepEqual([a.clashes[0]!.was, a.clashes[0]!.paths], [pack(t), bad]);
            want.push(text(t)); clashes++;
          } else {
            assert.deepEqual(a, { saved: 1 }, `${JSON.stringify(a)} ${text(w)}\n${n && text(n)}\n${text(t)}`);
            // Replaced as a whole it is yours exactly, with the order of its fields.
            const all = !!n && "whole" in planOf(w, n);
            if (all) whole++;
            want.push(n && text(all ? n : rebase(w, n, t)));
          }
        }
        assert.deepEqual((await bytes("ed")).map(text), want.filter(x => x !== null));
        assert.ok(clashes > 20 && whole >= 10, `${clashes} clashes, ${whole} whole`);
      });

      test("added, deleted and changed together, and what stays when one is refused", async () => {
        await fill("many", [D("{ _id: 1, a: 1 }"), D("{ _id: 2, a: 2 }"), D("{ _id: 3, a: 3 }")]);
        const change_ = (id: number, a: string) => ({ key: String(id), was: pack(D(`{ _id: ${id}, a: ${id} }`)), now: pack(D(`{ _id: ${id}, a: ${a} }`)) });
        // The second has an _id that is there already.
        const bad = await send("many", { changed: [change_(1, "10")], added: [{ key: "x", now: pack(D("{ _id: 3 }")) }] });
        assert.ok("failed" in bad && /another document/.test(bad.failed.error), JSON.stringify(bad));
        assert.deepEqual(bad.done, set ? [] : ["1"]);
        assert.deepEqual((await bytes("many")).map(text)[0], set ? "{ _id: 1, a: 1 }" : "{ _id: 1, a: 10 }");
        // All are looked at before the first is written, also without a transaction.
        await coll("many").updateOne({ _id: 3 } as Document, { $set: { a: "theirs" } });
        const clash = await send("many", { changed: [change_(2, "20"), change_(3, "30")] });
        assert.ok("clashes" in clash && clash.clashes.length === 1 && clash.done.length === 0, JSON.stringify(clash));
        assert.equal(text(unpack(clash.clashes[0]!.now)), "{ _id: 3, a: 30 }");
        assert.equal(text(unpack(clash.clashes[0]!.was)), '{ _id: 3, a: "theirs" }');
        assert.deepEqual(await send("many", { changed: [change_(2, "20"), { key: "3", was: clash.clashes[0]!.was!, now: null }], added: [{ key: "n", now: pack(D('{ _id: "n", "a.b": 1, $x: { $y: 2 } }')) }] }), { saved: 3 });
        assert.deepEqual((await bytes("many")).map(text).slice(1), ["{ _id: 2, a: 20 }", '{ _id: "n", "a.b": 1, $x: { $y: 2 } }']);
        // An empty timestamp, which the server likes to fill in, stays empty.
        await coll("many").updateOne({ _id: 2 } as Document, [{ $set: { t: { $literal: new BSON.Timestamp({ t: 0, i: 0 }) } } }]);
        const T = "Timestamp({ t: 0, i: 0 })";
        assert.deepEqual(await send("many", { changed: [{ key: "2", was: pack(D(`{ _id: 2, a: 20, t: ${T} }`)), now: pack(D(`{ _id: 2, t: ${T}, a: 20 }`)) }] }), { saved: 1 });
        assert.equal(text((await bytes("many"))[1]!), `{ _id: 2, t: ${T}, a: 20 }`);
        const gone = await send("many", { changed: [{ key: "9", was: pack(D("{ _id: 9 }")), now: pack(D("{ _id: 9, a: 1 }")) }] });
        assert.ok("clashes" in gone && gone.clashes[0]!.was === null && gone.clashes[0]!.now === null);
      });

      test("an _id in capitals is another one, whatever the collection says", async () => {
        await coll("caps").drop().catch(() => {});
        await raw.db("shop").createCollection("caps", { collation: { locale: "en", strength: 1 } });
        await coll("caps").insertOne({ _id: "A", v: "x" } as unknown as Document);
        const was = D('{ _id: "a", v: "x" }');
        assert.ok("clashes" in await send("caps", { changed: [{ key: "1", was: pack(was), now: null }] }));
        assert.equal(await coll("caps").countDocuments(), 1);
      });

      test("what was shown runs once, and only for a collection", async () => {
        await fill("once", [D("{ _id: 1 }")]);
        const r = await ask<DocReview>({ what: "review", tab: "t", changes: { collection: "once", changed: [{ key: "1", was: pack(D("{ _id: 1 }")), now: null }], added: [] } });
        await assert.rejects(ask({ what: "apply", tab: "other", id: r.id }), /not what was shown/);
        assert.deepEqual(await ask({ what: "apply", tab: "t", id: r.id }), { saved: 1 });
        await assert.rejects(ask({ what: "apply", tab: "t", id: r.id }), /not what was shown/);
        if (!set) await assert.rejects(ask({ what: "review", tab: "t", changes: { collection: "paid", changed: [], added: [{ key: "1", now: pack(D("{ _id: 1 }")) }] } }), /Only the documents of a collection/);
      });

      // It goes through, and the answer is lost: the one case in which nobody knows.
      test("cut off while saving: it says that it is not known", async () => {
        await fill("cut", [D("{ _id: 1, a: 1 }")]);
        const word = Buffer.from(set ? "commitTransaction\0" : "insert\0"), socks: net.Socket[] = [];
        const proxy = net.createServer(c => {
          const up = net.connect(set ? first : one, "127.0.0.1");
          let cut = false;
          socks.push(c, up);
          c.on("data", b => { if (b.includes(word)) cut = true; up.write(b); });
          up.on("data", b => { if (cut) { for (const x of socks) x.destroy(); proxy.close(); } else c.write(b); });
          for (const [x, y] of [[c, up], [up, c]] as const) { x.on("error", () => {}); x.on("close", () => y.destroy()); }
        });
        await new Promise<void>(ok => proxy.listen(0, "127.0.0.1", ok));
        const at = proxy.address();
        assert.ok(at && typeof at === "object");
        const f = make(set ? { port: at.port, user: "" } : { port: at.port });
        try {
          assert.deepEqual(await f.links.connect("g", set ? { password: "", remember: false } : given), { ok: true });
          const r = await f.links.docs<DocReview>("g", "shop", { what: "review", tab: "t", changes: { collection: "cut", changed: [{ key: "1", was: pack(D("{ _id: 1, a: 1 }")), now: pack(D("{ _id: 1, a: 2 }")) }], added: [{ key: "2", now: pack(D("{ _id: 2 }")) }] } });
          const a = await f.links.docs<DocSaved>("g", "shop", { what: "apply", tab: "t", id: r.id }).catch((err: unknown): DocSaved => { if (set && err instanceof Refusal && err.said === GONE) return { unsure: GONE.error, done: [] }; throw err; });
          // As one, there is nothing to say of a part. It may also take too long to answer.
          assert.ok("unsure" in a, JSON.stringify(a));
          assert.deepEqual(a.done, set ? [] : ["1"]);
        } finally { f.links.closeAll(); for (const x of socks) x.destroy(); proxy.close(); }
        assert.deepEqual((await bytes("cut")).map(text), ["{ _id: 1, a: 2 }", "{ _id: 2 }"]);
      });

      if (set) test("two that save at the same moment: one of them is told", async () => {
        await fill("race", [D("{ _id: 1, a: 1, b: 1 }")]);
        const s = raw.startSession();
        s.startTransaction();
        await coll("race").updateOne({ _id: 1 } as Document, { $set: { b: 2 } }, { session: s });
        const a = await send("race", { changed: [{ key: "1", was: pack(D("{ _id: 1, a: 1, b: 1 }")), now: pack(D("{ _id: 1, a: 2, b: 1 }")) }] });
        await s.commitTransaction(); await s.endSession();
        assert.ok("failed" in a && /right now/.test(a.failed.error), JSON.stringify(a));
        assert.deepEqual((await bytes("race")).map(text), ["{ _id: 1, a: 1, b: 2 }"]);
      });
      if (set) test("a member that only follows is not written to, and it says where to go", async () => {
        const f = make({ port: second, user: "" });
        try {
          assert.deepEqual(await f.links.connect("g", { password: "", remember: false }), { ok: true });
          await assert.rejects(f.links.docs("g", "shop", { what: "review", tab: "t", changes: { collection: "race", changed: [], added: [{ key: "1", now: pack(D("{ _id: 5 }")) }] } }), /only follows/);
        } finally { f.links.closeAll(); }
      });
      if (!set) test("a read-only group, and the rules of a collection", async () => {
        const f = make({ readOnly: true });
        try {
          assert.deepEqual(await f.links.connect("g", given), { ok: true });
          await assert.rejects(f.links.docs("g", "shop", { what: "review", tab: "t", changes: { collection: "once", changed: [], added: [] } }), /read-only/);
          await assert.rejects(f.links.docs("g", "shop", { what: "apply", tab: "t", id: 1 }), /read-only/);
        } finally { f.links.closeAll(); }
        await coll("ruled").drop().catch(() => {});
        await raw.db("shop").createCollection("ruled", { validator: { a: { $type: "string" } } });
        const a = await send("ruled", { added: [{ key: "1", now: pack(D("{ _id: 1, a: 5 }")) }] });
        assert.ok("failed" in a && /rules of this collection/.test(a.failed.error), JSON.stringify(a));
      });
      if (!set) test("a draft: made from what is on screen, and looked into", async () => {
        const page = await ask<DocPage>({ what: "find", tab: "d", query: query("types") });
        assert.equal(page.keys?.length, page.docs.length);
        assert.equal((await ask<DocPage>({ what: "find", tab: "x", query: query("types", { fields: "{ b: 1 }" }) })).keys, null);
        assert.equal((await ask<DocPage>({ what: "find", tab: "x", query: query("paid") })).keys, null);
        const a = await ask<DocDraft>({ what: "draft", tab: "d", of: { doc: 0 }, op: { do: "set", path: ["deep", "7", "x"], type: "string", text: "y" } });
        assert.deepEqual([a.same, a.id, a.node.kids?.find(k => k.name === "deep")?.value.mark], [false, "1", "in"]);
        const b = await ask<DocDraft>({ what: "draft", tab: "d", of: a, op: { do: "revert", path: ["deep"] } });
        assert.deepEqual([b.same, b.now], [true, b.was]);
        const list = page.docs[0]!.kids!.findIndex(k => k.name === "list"), more = await ask<DocNode>({ what: "peek", was: a.was, now: a.now, path: [list], from: 50 });
        assert.equal(more.kids![0]!.name, "50");
        assert.match((await ask<{ text: string }>({ what: "json", tab: "d", of: a, copy: true })).text, /^\{\n  b: Double\(5\)/);
        assert.match((await ask<{ text: string }>({ what: "json", tab: "d", of: null, copy: false })).text, /^\{/);
      });
    });

    test("steps: paged from what came out once, sampled, and written only when asked", { timeout: 60000 }, async () => {
      const ask = <T>(a: DocAsk) => c.links.docs<T>("g", "shop", a), S = (op: string, text: string, off = false): DocStep => ({ op, text, ...(off ? { off: true as const } : {}) });
      const own = new MongoClient(`mongodb://root:${encodeURIComponent(PASS)}@127.0.0.1:${one}/`, quick), D = own.db("shop");
      try {
        const steps = [S("$match", "{ q: 3 }"), S("$sort", "{ _id: -1 }", true), S("$group", '{ _id: "$p", n: { $sum: 1 } }'), S("$sort", "{ _id: 1 }")], page = (n: number, all = steps, again = false) => ask<DocPage>({ what: "steps", tab: "agg", query: { collection: "big", steps: all }, page: n, size: 100, again });
        const a = await page(0);
        assert.deepEqual([a.docs.length, a.total, a.more, a.keys, a.capped], [97, 97, false, null, undefined]);
        // The second page is of the same, also when the collection has changed since.
        const many = [S("$match", "{ q: 1 }")], x = await page(0, many), at = x.ms;
        const y = await page(1, many);
        assert.deepEqual([x.total, x.capped, x.more, y.from, y.ms], [10000, true, true, 100, at]);
        assert.equal((await ask<{ text: string }>({ what: "text", tab: "agg", doc: 0, path: [0] })).text, idOf(y.docs[0]!));
        // What comes in is limited, but for what is thrown out at the beginning.
        const r = (await ask<{ steps: DocSample[] }>({ what: "sample", tab: "agg", query: { collection: "big", steps: [S("$match", "{ _id: { $gt: 199990 } }"), S("$limit", "5", true), S("$count", '"n"')] } })).steps;
        assert.ok("docs" in r[0]! && r[0].docs.length === 3 && r[0].more && "off" in r[1]!, JSON.stringify(r));
        assert.ok("docs" in r[2]! && r[2].docs[0]!.kids![0]!.value.text === "9", JSON.stringify(r[2]));
        const whole = (await ask<{ steps: DocSample[] }>({ what: "sample", tab: "agg", query: { collection: "big", steps: [S("$count", '"n"')] } })).steps[0]!;
        assert.ok("docs" in whole && whole.docs[0]!.kids![0]!.value.text === "1000");
        const bad = (await ask<{ steps: DocSample[] }>({ what: "sample", tab: "agg", query: { collection: "big", steps: [S("$match", "{ a: }"), S("$limit", "5")] } })).steps;
        assert.ok("error" in bad[0]! && bad[0].at === 5 && "wait" in bad[1]!, JSON.stringify(bad));
        const server = (await ask<{ steps: DocSample[] }>({ what: "sample", tab: "agg", query: { collection: "big", steps: [S("$group", "{ n: 1 }")] } })).steps[0]!;
        assert.ok("error" in server && server.at === -1);
        // Writing: not by running, not by a sample, and not in a read-only group.
        const out = { collection: "big", steps: [S("$match", "{ _id: { $lt: 5 } }"), S("$out", '"made"')] };
        await assert.rejects(page(0, out.steps), /not run from here/);
        assert.ok("writes" in (await ask<{ steps: DocSample[] }>({ what: "sample", tab: "agg", query: out })).steps[1]!);
        assert.equal((await D.listCollections({ name: "made" }).toArray()).length, 0);
        const t = await ask<DocWrite>({ what: "target", tab: "agg", query: out });
        assert.deepEqual([t.database, t.collection, t.how, t.there, t.count], ["shop", "made", "replace", null, null]);
        await assert.rejects(ask({ what: "write", tab: "agg", id: t.id + 1 }), /not what was shown/);
        assert.ok((await ask<{ written: true }>({ what: "write", tab: "agg", id: t.id })).written);
        await assert.rejects(ask({ what: "write", tab: "agg", id: t.id }), /not what was shown/);
        assert.equal(await D.collection("made").countDocuments(), 5);
        const again = await ask<DocWrite>({ what: "target", tab: "agg", query: { collection: "big", steps: [S("$match", "{ _id: { $in: [4, 5] } }"), S("$merge", '{ into: "made", whenMatched: "fail" }')] } });
        assert.deepEqual([again.how, again.matched, again.there, again.count], ["merge", "fail", "collection", 5]);
        await assert.rejects(ask({ what: "write", tab: "agg", id: again.id }), /may be written already/);
        const left = await D.collection("made").countDocuments();
        await assert.rejects(ask({ what: "target", tab: "agg", query: { collection: "big", steps: [S("$out", '"paid"')] } }), /is a view/);
        const ro = make({ readOnly: true });
        try {
          assert.deepEqual(await ro.links.connect("g", given), { ok: true });
          assert.equal((await ro.links.docs<DocPage>("g", "shop", { what: "steps", tab: "t", query: { collection: "big", steps: [S("$limit", "3")] }, page: 0, size: 100, again: true })).docs.length, 3);
          for (const w of [{ what: "target", tab: "t", query: out }, { what: "write", tab: "t", id: 1 }] as const) await assert.rejects(ro.links.docs("g", "shop", w), /read-only/);
          await assert.rejects(ro.links.docs("g", "shop", { what: "steps", tab: "t", query: out, page: 0, size: 100, again: true }), /not run from here/);
        } finally { ro.links.closeAll(); }
        // A slow one is stopped, and the collection it would have replaced is as it was.
        const slow = await ask<DocWrite>({ what: "target", tab: "agg", query: { collection: "big", steps: [S("$lookup", '{ from: "big", localField: "p", foreignField: "q", as: "x" }'), S("$out", '"made"')] } });
        const going = ask({ what: "write", tab: "agg", id: slow.id });
        going.catch(() => {});
        await new Promise(ok => setTimeout(ok, 700));
        await ask({ what: "stop", tab: "agg" });
        await assert.rejects(going, /Stopped\. The collection is as it was/);
        assert.equal(await D.collection("made").countDocuments(), left);
      } finally { await own.close(); }
    });

    test("indexes, rules and collections: what each would do is said first, and it runs once", { timeout: 60000 }, async () => {
      const own = new MongoClient(`mongodb://root:${encodeURIComponent(PASS)}@127.0.0.1:${one}/`, quick), D = own.db("shop"), T = "list";
      const plan = (wish: DocWish, look = true) => c.links.docs<DocPlanned>("g", "shop", { what: "intend", tab: T, wish, look }), made = (collection: string) => c.links.docs<DocMade>("g", "shop", { what: "made", collection });
      const go = async (wish: DocWish) => { const p = await plan(wish); return { p, r: await c.links.docs<{ ms: number; gone?: number }>("g", "shop", { what: "carry", tab: T, id: p.id }) }; };
      const New = (collection: string, x: Partial<Extract<DocWish, { do: "create" }>> = {}): DocWish => ({ do: "create", collection, kind: "collection", mb: "", time: "", meta: "", ...x });
      const Ix = (keys: string, x: Partial<Extract<DocWish, { do: "index" }>> = {}): DocWish => ({ do: "index", collection: "m1", keys, unique: false, expires: null, partial: "", ...x });
      try {
        // Making them. Shown while typing, it can not be run.
        const shown = await plan(New("m1"), false);
        assert.deepEqual([shown.id, shown.command], [0, 'db.createCollection("m1");']);
        await assert.rejects(c.links.docs("g", "shop", { what: "carry", tab: T, id: 0 }), /not what was shown/);
        const first = await go(New("m1"));
        await assert.rejects(c.links.docs("g", "shop", { what: "carry", tab: T, id: first.p.id }), /not what was shown/);
        await go(New("m2", { kind: "capped", mb: "2" })); await go(New("m3", { kind: "timeseries", time: "at", meta: "who" }));
        assert.deepEqual((await D.listCollections({ name: /^m[23]$/ }).toArray()).map(x => [x.name, x.type, (x as Document).options.size ?? (x as Document).options.timeseries.metaField]).sort(), [["m2", "collection", 2097152], ["m3", "timeseries", "who"]]);
        for (const [w, re] of [[New(""), /a name/], [New("m1"), /already/], [New("a$b"), /\$/], [New("system.x"), /system/], [New("x", { kind: "capped" }), /size/], [New("x", { kind: "timeseries" }), /time/]] as const) await assert.rejects(plan(w), re);
        const day = 86400000, docs = Array.from({ length: 100 }, (_, i) => ({ _id: i as unknown as BSON.ObjectId, n: i, twice: i % 50, tags: i < 3 ? ["x", "x"] : [`t${i}`], at: new Date(Date.now() - i * day), ...(i % 10 ? { some: i } : {}) }));
        await D.collection("m1").insertMany(docs);
        // Doubles, as the index would see them: each agrees with what the server then does.
        for (const [keys, partial, want] of [["{ n: 1 }", "", 0], ["{ twice: 1 }", "", 50], ["{ tags: 1 }", "", 1], ["{ some: 1 }", "", 1], ["{ some: 1 }", "{ some: { $exists: true } }", 0], ["{ twice: 1, n: -1 }", "", 0], ["{ twice: 1 }", "{ n: { $lt: 50 } }", 0], ["{ gone: 1 }", "", 1]] as const) {
          const p = await plan(Ix(keys, { unique: true, partial }));
          assert.equal(p.doubles?.count, want, `${keys} ${partial}`);
          const r = c.links.docs("g", "shop", { what: "carry", tab: T, id: p.id });
          if (want) await assert.rejects(r, /./, keys); else { await r; await go({ do: "dropIndex", collection: "m1", name: (await made("m1")).indexes.at(-1)!.name }); }
        }
        assert.deepEqual((await plan(Ix("{ some: 1 }", { unique: true }))).doubles, { count: 1, some: [{ key: "some: null", n: 10 }] });
        const old = await plan(Ix("{ at: 1 }", { expires: 30 * 86400 }), true);
        assert.ok(old.goes === 70 || old.goes === 69, String(old.goes));
        assert.equal(old.command, 'db.getCollection("m1").createIndex({ at: 1 }, { expireAfterSeconds: 2592000 });');
        for (const [w, re] of [[Ix(""), /which fields/], [Ix("{ a: 5 }"), /1 or -1/], [Ix("{ a: 1, b: 1 }", { expires: 5 }), /one field/], [Ix("{ _id: 1 }", { expires: 5 }), /_id/], [Ix("{ a: 1 }", { expires: -1 }), /seconds/], [Ix("{ a: 1 }", { partial: "{ $where: 'x' }" }), /runs code/]] as const) await assert.rejects(plan(w), re);
        // The order of the fields is kept, also of those that look like numbers.
        await go(Ix("{ b: 1, 10: 1, 2: -1 }")); await go(Ix('{ name: "text" }')); await go(Ix("{ n: 1 }", { expires: null, partial: "{ n: { $gt: 5.0 } }" }));
        const m = await made("m1");
        assert.deepEqual(m.indexes.map(x => x.keys.replace(/"/g, "")), ["{ _id: 1 }", "{ b: 1, 10: 1, 2: -1 }", "{ name: text }", "{ n: 1 }"]);
        assert.match(m.indexes[3]!.partial!, /\$gt: Double\(5\)|\$gt: 5\.0/);
        assert.ok(m.indexes[0]!.used && m.indexes[0]!.bytes! > 0);
        await assert.rejects(plan({ do: "dropIndex", collection: "m1", name: "_id_" }), /always stays/);
        // Rules.
        const rule = (text: string, was = { text: "", action: "error" }, action = "error"): DocWish => ({ do: "rules", collection: "m1", text, action, was });
        const broken = await go(rule('{ required: ["some"], properties: { n: { bsonType: "int" } } }'));
        assert.deepEqual(broken.p.breaks, { count: 10, some: ["0", "10", "20", "30", "40"] });
        await assert.rejects(D.collection("m1").insertOne({ n: 1 }), /validation/);
        const now = (await made("m1")).rules!;
        assert.deepEqual([now.filter, now.action, now.level], [false, "error", "strict"]);
        await assert.rejects(plan(rule("")), /Somebody else changed/);
        const meantime = await plan(rule("", now, "warn"));
        await D.command({ collMod: "m1", validationLevel: "moderate" });
        await assert.rejects(c.links.docs("g", "shop", { what: "carry", tab: T, id: meantime.id }), /in the meantime/);
        await go(rule("", now, "warn"));
        assert.deepEqual((await made("m1")).rules, { text: "", filter: false, action: "warn", level: "moderate" });
        await D.command({ collMod: "m1", validator: { n: { $gte: 0 } } });
        const f = (await made("m1")).rules!;
        assert.ok(f.filter);
        assert.equal((await go(rule("{ n: { $gte: 5 } }", f))).p.breaks!.count, 5);
        assert.deepEqual(((await D.listCollections({ name: "m1" }).toArray())[0] as Document).options.validator, { n: { $gte: 5 } });
        await assert.rejects(plan(rule("{ properties: 5 }", (await made("m1")).rules!)).then(() => plan({ ...rule("{ $bad: 5 }", { text: "x", action: "error" }) })), /./);
        // Emptying and dropping, with what goes, and not another one of the same name.
        await D.createCollection("v1", { viewOn: "m1", pipeline: [] }); await D.createCollection("v2", { viewOn: "big", pipeline: [{ $lookup: { from: "m1", as: "x", pipeline: [] } }] });
        const gone = await plan({ do: "drop", collection: "m1" });
        assert.deepEqual([gone.count, gone.views?.sort()], [100, ["v1", "v2"]]);
        const e = await go({ do: "empty", collection: "m1" });
        assert.deepEqual([e.p.count, e.r.gone, await D.collection("m1").countDocuments(), (await made("m1")).indexes.length], [100, 100, 0, 4]);
        const stale = await plan({ do: "drop", collection: "m1" });
        await D.collection("m1").drop(); await D.createCollection("m1");
        await assert.rejects(c.links.docs("g", "shop", { what: "carry", tab: T, id: stale.id }), /not the one you looked at/);
        await go({ do: "drop", collection: "v1" }); await go({ do: "drop", collection: "m1" }); await go({ do: "drop", collection: "m3" });
        assert.deepEqual((await D.listCollections({ name: /^(m[13]|v1)$/ }).toArray()).length, 0);
        await assert.rejects(made("v2"), /A view has no/);
        const ro = make({ readOnly: true });
        try {
          assert.deepEqual(await ro.links.connect("g", given), { ok: true });
          await assert.rejects(ro.links.docs("g", "shop", { what: "intend", tab: T, wish: { do: "drop", collection: "m2" }, look: true }), /read-only/);
          await assert.rejects(ro.links.docs("g", "shop", { what: "carry", tab: T, id: 1 }), /read-only/);
          assert.equal((await ro.links.docs<DocMade>("g", "shop", { what: "made", collection: "m2" })).capped!.bytes, 2097152);
        } finally { ro.links.closeAll(); }
      } finally { for (const n of ["v1", "v2", "m1", "m2", "m3"]) await D.collection(n).drop().catch(() => {}); await own.close(); }
    });

    test("an agent: told of fields and never of values, and only reads", { timeout: 60000 }, async () => {
      const w = make({ agents: "write" }), own = new MongoClient(`mongodb://root:${encodeURIComponent(PASS)}@127.0.0.1:${one}/`, quick), D = own.db("shop");
      const written: PaneAsk[] = [], ran: AgentRan[] = [];
      const owl = new OwlDb({ databases: w.databases, links: w.links, locked: () => false, dir: path.join(tmp("owlm"), "d"), ran: (_t, x) => { ran.push(x); },
        pane: async (_t, x) => { if (x.what === "write") written.push(x); return { sql: "Collection: secrets", version: 0, error: null, holds: "steps" }; } });
      try {
        assert.deepEqual(await w.links.connect("g", given), { ok: true });
        await D.collection<{ _id: number }>("secrets").insertMany(Array.from({ length: 300 }, (_, i) => ({ _id: i, who: `HIDDEN${i % 7}`, big: "y".repeat(1000), deep: { n: i }, ...(i % 2 ? { half: 1 } : {}) })));
        await D.collection("secrets").createIndex({ who: 1, "deep.n": -1 }, { name: "by_who", partialFilterExpression: { who: "HIDDEN1" } });
        await D.createCollection("seen", { viewOn: "secrets", pipeline: [{ $match: { who: "HIDDEN2" } }] });
        const { env } = owl.begin("g", "shop", "Q1"), call = async (tool: string, args: object = {}): Promise<string> => { const r = await owl.answer({ token: env.OWL_DB_TOKEN, tool, args }); return "text" in r ? r.text : `! ${r.error}`; };
        const info = await call("info"), tables = await call("tables"), [a, b, view] = await Promise.all([call("describe", { table: "secrets" }), call("describe", { table: "shop.secrets" }), call("describe", { table: "seen" })]);
        assert.match(info, /Engine: MongoDB \d.*\nDatabase: shop\n[^]*only write them\nWhat to write/);
        assert.match(tables, /(^|\n)secrets\n[^]*seen \(view\)/);
        assert.match(a, /^Collection secrets\n[^]*\n  who  string  in all\n[^]*\n  deep\.n  int  in all\n[^]*  half  int  in \d\d%\n[^]*by_who  \(who: 1, deep\.n: -1\)  only for some/);
        assert.equal(a.replace(/\d+%/, ""), b.replace(/\d+%/, ""));
        assert.match(view, /^View seen/);
        for (const s of [info, tables, a, b, view]) assert.ok(!/HIDDEN|yyy|root|127\.0/.test(s), s);
        assert.match(await call("describe", { table: "nope" }), /! There is no collection/);
        // What it writes is read first, and what was wrong comes back with its place.
        assert.match(await call("show"), /holds the steps[^]*Collection: secrets/);
        assert.match(await call("write", { sql: "db.secrets.find({ a: })" }), /! It was not written\. Line 1, character 22: /);
        assert.match(await call("write", { sql: "db.secrets.find()\n.sort({ a: 5 })" }), /! It was not written\. /);
        assert.match(await call("write", { sql: 'db.secrets.aggregate([{ $limit: 1 }, { $lookup: { pipeline: [{ $out: "x" }] } }])' }), /! It was not written\. .*\$out/);
        assert.equal(written.length, 0);
        assert.match(await call("write", { sql: "select who, count(*) n from Secrets group by who" }), /^Written[^]*Note: Secrets is not in the list of collections\. There is secrets\./);
        assert.ok(written[0]!.what === "write" && written[0]!.docs!.steps!.length === 2);
        assert.match(await call("run", { sql: "db.secrets.find()" }), /! The person has not allowed/);
        w.databases.setAgents("g", "run");
        const r = await call("run", { sql: "db.secrets.find({ who: 'HIDDEN3' }, { big: 0 }).sort({ _id: -1 }).limit(2)" });
        assert.equal(r, '2 documents\n{ _id: 297, who: "HIDDEN3", deep: { n: 297 }, half: 1 }\n{ _id: 290, who: "HIDDEN3", deep: { n: 290 } }');
        const all = await call("run", { sql: "db.secrets.find()" });
        assert.ok(all.startsWith("100 documents, and there are more\n") && all.split("\n").length === 101 && !all.includes("y".repeat(301)), all.slice(0, 200));
        assert.match(await call("run", { sql: "select who, count(*) n from secrets group by who order by who limit 1" }), /^1 document\n\{ .*who: "HIDDEN0".* \}$/);
        // The last step is no way around it, nor is anything within one.
        const before = JSON.stringify(await D.listCollections({}, { nameOnly: true }).toArray().then(l => l.map(c => c.name).sort()));
        for (const no of ['[{ $out: "x" }]', '[{ $merge: { into: "x" } }]', '[{ $facet: { a: [{ $out: "x" }] } }]', '[{ $lookup: { from: "big", as: "a", pipeline: [{ $merge: "x" }] } }]', "[{ $currentOp: {} }]", '[{ $match: { $where: "sleep(1)" } }]']) assert.match(await call("run", { sql: `db.secrets.aggregate(${no})` }), /^! /, no);
        assert.match(await call("run", { sql: "db.secrets.drop()" }), /^! /);
        assert.equal(JSON.stringify(await D.listCollections({}, { nameOnly: true }).toArray().then(l => l.map(c => c.name).sort())), before);
        assert.match(await call("run", { sql: 'db.secrets.find({ $bad: 1 })' }), /^! .*\$bad/);
        // One at a time, and not longer than it may take. Closing the tab ends it.
        const slow = call("run", { sql: 'db.big.aggregate([{ $lookup: { from: "big", localField: "p", foreignField: "q", as: "x" } }, { $count: "n" }])' });
        await new Promise(ok => setTimeout(ok, 500));
        assert.match(await call("run", { sql: "db.secrets.find()" }), /! Your last query is still running/);
        await w.links.docs("g", "shop", { what: "stop", tab: "Q1" });            // Cancel is about what the person runs
        assert.equal(await Promise.race([slow, new Promise(ok => setTimeout(ok, 300, "going"))]), "going");
        await w.links.docs("g", "shop", { what: "leave", tab: "Q1" });
        assert.match(await slow, /! Stopped\./);
        assert.match(await call("run", { sql: 'db.big.aggregate([{ $lookup: { from: "big", localField: "p", foreignField: "q", as: "x" } }, { $count: "n" }])' }), /! It took longer than 15 seconds and was stopped/);
        assert.ok(ran.some(x => x.error === undefined && x.rows === 100) && ran.some(x => x.error !== undefined));
      } finally { owl.stop(); w.links.closeAll(); for (const n of ["seen", "secrets"]) await D.collection(n).drop().catch(() => {}); await own.close(); }
    });

    test("a mistake says where, and code is not sent", async () => {
      const no = (q: Partial<DocQuery>, error: RegExp, typed?: object) => assert.rejects(find("big", q), (e: unknown) => { const said = (e as { said?: { error: string; typed?: object } }).said; assert.match(said?.error || "", error); if (typed) assert.deepEqual(said?.typed, typed); return true; });
      await no({ filter: "{ p: foo }" }, /foo is not a value/, { part: "filter", at: 5 });
      await no({ sort: "{ p: 2 }" }, /1 or -1/, { part: "sort", at: 0 });
      await no({ filter: '{ $or: [{ $where: "true" }] }' }, /runs code/, { part: "filter", at: 0 });
      await no({ filter: "{ p: { $nope: 1 } }" }, /nope/);
    });

    test("documents that are too big for one page go on the next, and none is lost", async () => {
      const seen: string[] = [];
      for (let page = 0, more = true; more; page++) { const p = await find("heavy", { page }); assert.equal(p.from, seen.length); seen.push(...p.docs.map(d => d.kids![1]!.value.text)); assert.equal(p.short, p.more); ({ more } = p); }
      assert.deepEqual(seen, ["0", "1", "2", "3", "4", "5"]);
    });

    test("a slow one is stopped on the server too: by you, by the next one, and on closing", async () => {
      const slow = "{ $expr: { $gt: [{ $sum: { $map: { input: { $range: [0, 20000] }, in: { $multiply: [\"$$this\", 2] } } } }, 1e300] } }";
      const o = new MongoClient(`mongodb://127.0.0.1:${one}/`, { ...quick, auth: { username: "root", password: PASS } });
      await o.connect();
      try {
        const ops = async () => (await o.db("admin").aggregate([{ $currentOp: { allUsers: true } }, { $match: { "command.comment": /^OwlShell/ } }]).toArray()).length;
        const start = async (what: "find" | "count") => { const p = c.links.docs("g", "shop", { what, tab: "t", query: query("big", { filter: slow }) }).then(() => "finished", e => String((e as { said?: { error: string } }).said?.error)); await until("it to run", async () => await ops() > 0, 5000); return [p] as const; };      // in a list, or it would be waited for
        for (const what of ["find", "count"] as const) {
          const [p] = await start(what);
          assert.deepEqual(await c.links.docs("g", "shop", { what: "stop", tab: "t" }), { was: true });
          assert.equal(await p, "Stopped."); assert.equal(await ops(), 0);
        }
        const running = c.links.docs("g", "shop", { what: "find", tab: "t", query: query("big", { filter: slow }) }).catch(e => String((e as { said?: { error: string } }).said?.error));
        await until("it to run", async () => await ops() > 0, 5000);
        assert.equal((await find("orders")).docs.length, 1);
        assert.equal(await running, "Stopped."); assert.equal(await ops(), 0);
        const last = c.links.docs("g", "shop", { what: "find", tab: "t", query: query("big", { filter: slow }) }).catch(() => {});
        await until("it to run", async () => await ops() > 0, 5000);
        c.links.closeAll(); await last;
        await until("it to end on the server", async () => await ops() === 0, 4000);
      } finally { await o.close(); }
    });
  });

  test("nobody there, and cut off: says so, and does not connect again by itself", async () => {
    const began = Date.now(), r = await make({ port: 1 }).links.connect("g", given);
    assert.match(r.error || "", /Nothing is listening at 127\.0\.0\.1, port 1/);
    assert.ok(Date.now() - began < 5000, "it said so at once");
    const c = make();
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    docker("kill", ONE);
    await until("the drop", () => c.links.state("g")?.open === false, 5000);
    assert.equal(c.links.open.size, 0);
  });
});
