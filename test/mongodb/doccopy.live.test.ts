// Collections copied between real servers of both versions, each way: npm run test:db.
// It needs both at once, so it is the same whichever set is asked for.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { BSON, MongoClient, type Db, type Document } from "mongodb";
import { writeDoc, type Field } from "../../app/db/bson.ts";
import { pack, unpack } from "../../app/db/docedit.ts";
import { DocCopier, type DocSide } from "../../app/db/doccopyjob.ts";
import { listOf } from "../../app/db/docraw.ts";
import type { DocAsk } from "../../app/db/link.ts";
import type { DocCopyAnswer, DocCopyPlan, DocCopyStep, DocCopyWish, DocShape } from "../../app/types/db.ts";
import { connections } from "../helpers/databases.ts";
import { MONGOS } from "../helpers/images.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const PASS = "secret", given = { password: PASS, remember: false }, auth = { username: "root", password: PASS };
type Which = keyof typeof MONGOS;
interface Place { name: string; port: number; own: MongoClient; c: ReturnType<typeof connections> }
const int = (v: number) => ({ t: "int" as const, v });
// What the driver itself could not send.
const ODD: Field[] = [{ name: "_id", value: int(1) }, { name: "10", value: int(1) }, { name: "2", value: { t: "double", v: 5 } }, { name: "u", value: { t: "undefined" } }, { name: "twice", value: int(1) }, { name: "twice", value: int(2) },
  { name: "empty", value: { t: "timestamp", s: 0, i: 0 } }, { name: "bad", value: { t: "string", v: "\ufffd", raw: Uint8Array.of(0xff) } }, { name: "sc", value: { t: "scoped", v: "f", scope: [{ name: "a", value: int(1) }] } },
  { name: "dec", value: { t: "decimal", v: new Uint8Array(16) } }, { name: "nan", value: { t: "double", v: NaN, bits: "010000000000f87f" } }, { name: "sub", value: { t: "object", v: [{ name: "a.b", value: { t: "minKey" } }, { name: "$x", value: { t: "maxKey" } }] } }];

describe("copying between MongoDB 7.0 and 9.0", { skip: !process.env.OWL_DOCKER, concurrency: false }, () => {
  const at = {} as Record<Which, Place>, WAYS: [Which, Which][] = [["newest", "older"], ["older", "newest"]];
  const side = (p: Place, database: string, c = p.c): DocSide => ({ ask: <T>(a: DocAsk) => c.links.docs<T>("g", database, a), readOnly: false });
  const wish = (names: (string | [string, string])[], over: Partial<DocCopyWish> = {}): DocCopyWish => ({ from: { group: "a", database: "s" }, to: { group: "b", database: "into" }, fresh: false, what: "both", there: names.length === 1 ? "stop" : "skip", same: "stop",
    items: names.map(n => (typeof n === "string" ? { from: n, to: n } : { from: n[0], to: n[1] })), ...over });
  async function copy(from: DocSide, to: DocSide, w: DocCopyWish, tell: (s: DocCopyStep, c: DocCopier) => void = () => {}): Promise<{ plan: DocCopyPlan; r: DocCopyAnswer }> {
    const c = new DocCopier(), plan = await c.plan("t", from, to, w);
    assert.equal(plan.no, undefined);
    return { plan, r: await c.run("t", plan.id, s => tell(s, c)) };
  }
  const done = (r: DocCopyAnswer) => { assert.ok("done" in r, JSON.stringify(r)); return r.done; }, failed = (r: DocCopyAnswer) => { assert.ok("failed" in r, JSON.stringify(r)); return r; };
  // Every document by its bytes, in any order.
  const sum = async (d: Db, n: string): Promise<string> => (await d.collection(n).find({}, { raw: true }).toArray()).map(x => createHash("sha1").update(x as unknown as Buffer).digest("hex")).sort().join();
  const names = async (d: Db): Promise<string[]> => (await d.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).filter(n => !n.startsWith("system.")).sort();

  before(async () => {
    await Promise.all((Object.keys(MONGOS) as Which[]).map(async w => {
      const name = `owlshell-doccopy-${w}-${process.pid}`;
      docker("run", "-d", "--rm", "--name", name, "-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1", "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", `MONGO_INITDB_ROOT_PASSWORD=${PASS}`, "-p", "127.0.0.1:0:27017", MONGOS[w], "--wiredTigerCacheSizeGB", "0.25");
      const port = Number(docker("port", name, "27017").split("\n")[0]!.split(":").pop());
      let own!: MongoClient;
      for (const end = Date.now() + 60000; ;) { own = new MongoClient(`mongodb://127.0.0.1:${port}/`, { serverSelectionTimeoutMS: 1000, directConnection: true, auth }); try { await own.connect(); break; } catch (err) { await own.close(); if (Date.now() > end) throw err; await new Promise(ok => setTimeout(ok, 200)); } }
      const c = connections({ engine: "mongodb", port, user: "root" });
      assert.deepEqual(await c.links.connect("g", given), { ok: true });
      c.databases.choose("g", ["s", "into", "again"]);
      at[w] = { name, port, own, c };
      await own.db("admin").command({ createUser: "app", pwd: PASS, roles: [{ role: "readWrite", db: "s" }, { role: "readWrite", db: "into" }] });

      const d = own.db("s");
      await d.command({ insert: "odd", documents: listOf("documents", [writeDoc(ODD)]), bypassEmptyTsReplacement: true });
      await d.createCollection("words", { collation: { locale: "vi", strength: 1 } });
      await d.collection("words").insertMany(Array.from({ length: 2500 }, (_, i) => ({ _id: i, a: i, t: `word ${i}`, h: i, p: i, at: new Date(i), g: { type: "Point", coordinates: [i % 90, 1] } })) as unknown as Document[]);
      await d.collection("words").createIndexes([{ key: { a: 1, h: -1 }, name: "a_h", unique: true }, { key: { a: 1 }, name: "plain", collation: { locale: "simple" } }, { key: { a: -1 }, name: "french", collation: { locale: "fr" } }, { key: { t: "text", h: "text" }, name: "w", weights: { t: 3 }, default_language: "french", collation: { locale: "simple" } },
        { key: { g: "2dsphere" }, name: "g" }, { key: { "$**": 1 }, name: "all", wildcardProjection: { a: 0 } }, { key: { h: "hashed" }, name: "h" }, { key: { p: 1 }, name: "p", partialFilterExpression: { p: { $gt: 1 } }, hidden: true }, { key: { at: 1 }, name: "ttl", expireAfterSeconds: 2_000_000_000, sparse: true }]);
      await d.createCollection("ring", { capped: true, size: 65536, max: 100 });
      await d.collection("ring").insertMany(Array.from({ length: 150 }, (_, i) => ({ i })));
      await d.createCollection("temps", { timeseries: { timeField: "at", metaField: "of", granularity: "minutes" }, expireAfterSeconds: 1_000_000_000 });
      await d.collection("temps").insertMany(Array.from({ length: 1500 }, (_, i) => ({ at: new Date(1.7e12 + i * 1000), of: `s${i % 5}`, v: i })));
      await d.collection("temps").createIndex({ at: -1 });
      await d.createCollection("clustered", { clusteredIndex: { key: { _id: 1 }, unique: true } });
      await d.collection("clustered").insertMany([{ _id: 2 }, { _id: 1 }] as unknown as Document[]);
      await d.createCollection("images", { changeStreamPreAndPostImages: { enabled: true } });
      // One that was there before its rules.
      await d.collection("ruled").insertMany([{ a: 1 }, { b: 1 }]);
      await d.command({ collMod: "ruled", validator: { $jsonSchema: { required: ["a"] } }, validationAction: "error", validationLevel: "moderate" });
      await d.createCollection("second", { viewOn: "first", pipeline: [{ $project: { a: 1 } }], collation: { locale: "vi", strength: 1 } });
      await d.createCollection("first", { viewOn: "words", pipeline: [{ $match: { a: { $lt: 10 } } }], collation: { locale: "vi", strength: 1 } });
      await d.collection("many").insertMany(Array.from({ length: 60000 }, (_, i) => ({ _id: i, n: i % 59999, text: "x".repeat(200) })) as unknown as Document[]);
    }));
  });
  beforeEach(async () => { for (const p of Object.values(at)) for (const n of ["into", "again"]) await p.own.db(n).dropDatabase(); });
  after(async () => { for (const p of Object.values(at)) { p.c.links.closeAll(); await p.own.close(); try { docker("rm", "-f", "-v", p.name); } catch { /* gone already */ } } });

  const ALL = ["second", "first", "odd", "words", "ring", "temps", "clustered", "images", "ruled"];
  for (const [a, b] of WAYS) test(`everything is the same on the other side, ${a} to ${b}`, async () => {
    const { plan, r } = await copy(side(at[a], "s"), side(at[b], "into"), wish(ALL));
    assert.deepEqual(plan.items.slice(-2).map(i => i.to), ["first", "second"]);
    assert.equal(done(r).added, 1 + 2500 + 100 + 1500 + 2 + 0 + 2);
    const s = at[a].own.db("s"), d = at[b].own.db("into");
    for (const n of ALL) if (n !== "temps") assert.equal(await sum(d, n), await sum(s, n), n);
    // The server keeps a time series by field, and puts the fields together in an order of its own.
    const values = async (x: Db) => (await x.collection("temps").find().sort({ at: 1 }).toArray()).map(t => [String(t._id), t.at, t.of, t.v]);
    assert.deepEqual(await values(d), await values(s));
    // In a capped collection the order counts as well.
    assert.deepEqual(await d.collection("ring").find().map(x => x.i).toArray(), await s.collection("ring").find().map(x => x.i).toArray());
    // But for the format of the index for places, which each version has its own of.
    const shapes = async (p: Place, db: string) => (await side(p, db).ask<DocShape[]>({ what: "copyShapes", names: ALL })).map(x => ({ ...x, indexes: x.indexes.map(i => pack(unpack(i).filter(f => f.name !== "2dsphereIndexVersion"))) }));
    const [was, is] = await Promise.all([shapes(at[a], "s"), shapes(at[b], "into")]);
    assert.deepEqual(is, was);
    assert.equal(was.find(x => x.name === "words")!.indexes.length, 9);
    // What was shown can be run as it is.
    assert.match(plan.commands, /db\.createCollection\("words", \{ collation: \{ locale: "vi"/);
    await d.dropDatabase();
  });
  for (const [a, b] of WAYS) test(`a stop half way leaves nothing new behind, ${a} to ${b}`, async () => {
    const fresh = at[b].c.links.freshDocs("g", "brandnew"), to: DocSide = { ask: fresh.ask, readOnly: false, fresh }, seen: DocCopyStep[] = [];
    const { r } = await copy(side(at[a], "s"), to, wish(["odd", "many"], { fresh: true }), (s, c) => { seen.push({ ...s }); if (s.docs >= 5000) c.stop("t"); });
    assert.deepEqual(failed(r), { failed: { error: "Stopped." }, left: [], stays: [], unsure: false });
    assert.ok(seen.some(s => s.name === "many" && s.docs >= 5000) && !seen.some(s => s.docs > 10000));
    assert.ok(!(await at[b].own.db("admin").admin().listDatabases()).databases.some(x => x.name === "brandnew"));
    assert.ok(!at[b].c.databases.find("g").databases?.includes("brandnew"));
    // The same, to the end.
    assert.equal(done((await copy(side(at[a], "s"), to, wish(["odd"], { fresh: true }))).r).added, 1);
    assert.ok(at[b].c.databases.find("g").databases?.includes("brandnew"));
    assert.match((await new DocCopier().plan("t", side(at[a], "s"), to, wish(["odd"], { fresh: true }))).no!, /already a database/);
  });
  for (const [a, b] of WAYS) test(`an index that cannot be made takes all of it away again, ${a} to ${b}`, async () => {
    const s = at[a].own.db("s"), d = at[b].own.db("into");
    // Unique in the source for those it looks at. What comes in between is not known here.
    await s.collection("pairs").insertMany(Array.from({ length: 1500 }, (_, i) => ({ _id: i, k: i })) as unknown as Document[]);
    await s.collection("pairs").createIndex({ k: 1 }, { unique: true });
    const { r } = await copy(side(at[a], "s"), side(at[b], "into"), wish(["odd", "pairs"]), x => { if (x.name === "pairs" && x.docs === 1000) docker("exec", at[b].name, "mongosh", "-u", "root", "-p", PASS, "--quiet", "--eval", "db.getSiblingDB('into').pairs.insertOne({_id:'own',k:3})"); });
    assert.match(failed(r).failed.error + failed(r).failed.detail, /same value|duplicate/i);
    assert.deepEqual([failed(r).stays, await names(d)], [[], []]);
  });
  for (const [a, b] of WAYS) test(`into a collection that is there: nothing, skip, replace, ${a} to ${b}`, async () => {
    const d = at[b].own.db("into"), from = side(at[a], "s"), to = side(at[b], "into"), docs = (over: Partial<DocCopyWish>) => wish([["words", "mine"]], { what: "docs", ...over });
    await d.collection("mine").insertMany([{ _id: 5, own: true }, { _id: 1200, own: true }, { _id: "x" }] as unknown as Document[]);
    const no = failed((await copy(from, to, docs({}))).r);
    assert.match(no.failed.error, /^2 documents are there already, by _id: 5, 1200\. /);
    assert.equal(await d.collection("mine").countDocuments(), 3);
    assert.deepEqual(done((await copy(from, to, docs({ same: "skip" }))).r), { made: 0, into: 1, added: 2498, replaced: 0, skipped: 2 });
    assert.deepEqual(await d.collection("mine").findOne({ _id: 5 as never }), { _id: 5, own: true });
    assert.deepEqual(done((await copy(from, to, docs({ same: "replace" }))).r), { made: 0, into: 1, added: 0, replaced: 2500, skipped: 0 });
    assert.equal((await d.collection("mine").findOne({ _id: 5 as never }))!.t, "word 5");
    // Bytes stay bytes here too.
    await d.collection("odd2").insertOne({ _id: 1 as never, old: 1 });
    done((await copy(from, to, wish([["odd", "odd2"]], { what: "docs", same: "replace" }))).r);
    assert.equal(await sum(d, "odd2"), await sum(at[a].own.db("s"), "odd"));
    // Its rules hold, and what went in before one that breaks them stays.
    await d.createCollection("strict", { validator: { a: { $lt: 1500 } } });
    const bad = failed((await copy(from, to, wish([["words", "strict"]], { what: "docs" }))).r);
    assert.match(bad.failed.error, /rules of strict/);
    assert.deepEqual([bad.left, await d.collection("strict").countDocuments()], [[{ name: "strict", docs: 1500 }], 1500]);
    // Another unique index is not taken for the same _id.
    await d.collection("uni").createIndex({ h: 1 }, { unique: true }); await d.collection("uni").insertOne({ _id: "z" as never, h: 7 });
    assert.match(failed((await copy(from, to, wish([["words", "uni"]], { what: "docs", same: "skip" }))).r).failed.error, /same value/);
    await d.dropDatabase();
  });
  test("one that may not pass by the rules is told of them", async () => {
    const p = at.newest, c = connections({ engine: "mongodb", port: p.port, user: "app", database: "into" });
    try {
      assert.deepEqual(await c.links.connect("g", given), { ok: true });
      c.databases.choose("g", ["into"]);
      await p.own.db("s").createCollection("kept", { validator: { a: { $exists: true } } }); await p.own.db("s").collection("kept").insertOne({ a: 1 });
      assert.equal(done((await copy(side(at.older, "s"), side(p, "into", c), wish(["words"]))).r).added, 2500);
      assert.equal(done((await copy(side(p, "s"), side(p, "into", c), wish(["kept"]))).r).added, 1);
      const r = failed((await copy(side(p, "s"), side(p, "into", c), wish(["ruled"]))).r);
      assert.match(r.failed.error, /rules of ruled/);
      assert.deepEqual([r.stays, await names(p.own.db("into"))], [[], ["kept", "words"]]);
    } finally { c.links.closeAll(); await p.own.db("into").dropDatabase(); }
  });
  test("only how it is made, and to another database of the same group", async () => {
    const p = at.newest, r = await copy(side(p, "s"), side(p, "again"), wish(["words", "ruled", "first"], { to: { group: "a", database: "again" }, what: "made" }));
    assert.deepEqual(done(r.r), { made: 3, into: 0, added: 0, replaced: 0, skipped: 0 });
    assert.equal(await p.own.db("again").collection("words").countDocuments(), 0);
    const here = await copy(side(p, "s"), side(p, "s"), wish([["words", "words_copy"]], { to: { group: "a", database: "s" } }));
    assert.equal(done(here.r).added, 2500);
    assert.equal(await sum(p.own.db("s"), "words_copy"), await sum(p.own.db("s"), "words"));
  });
  test("a stop while an index is made", async () => {
    const s = at.newest.own.db("s"), d = at.older.own.db("into");
    await s.collection("many").createIndexes(["n", "text", "a", "b", "c"].map(k => ({ key: { [k]: 1, _id: 1 }, name: k })));
    let from = 0;
    const { r } = await copy(side(at.newest, "s"), side(at.older, "into"), wish(["many"]), (x, c) => { if (x.doing === "indexes") setTimeout(() => { from = Date.now(); c.stop("t"); }, 60); });
    assert.deepEqual(failed(r), { failed: { error: "Stopped." }, left: [], stays: [], unsure: false });
    assert.ok(Date.now() - from < 5000);
    assert.deepEqual(await names(d), []);
  });
  test("a connection that goes on the way", async () => {
    const cut = async (which: "from" | "to") => {
      const c = connections({ engine: "mongodb", port: at[which === "from" ? "newest" : "older"].port, user: "root" });
      assert.deepEqual(await c.links.connect("g", given), { ok: true });
      c.databases.choose("g", ["s", "into"]);
      const from = which === "from" ? side(at.newest, "s", c) : side(at.newest, "s"), to = which === "to" ? side(at.older, "into", c) : side(at.older, "into");
      try { return failed((await copy(from, to, wish(["many"]), x => { if (x.docs === 3000) process.kill(c.pids.at(-1)!, "SIGKILL"); })).r); } finally { c.links.closeAll(); }
    };
    const d = at.older.own.db("into"), src = await cut("from");
    assert.deepEqual([src.stays, src.unsure, await names(d)], [[], false, []]);
    const dst = await cut("to");
    assert.deepEqual([dst.stays, dst.unsure, await names(d)], [["many"], true, ["many"]]);
  });
});
