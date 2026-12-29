// Collections compared and made alike between real servers of both versions: npm run
// test:db. It needs both at once, so it is the same whichever set is asked for.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { MongoClient, type Db, type Document } from "mongodb";
import { DocCopier } from "../../app/db/doccopyjob.ts";
import { comparePair, DocMatcher, type MatchSide } from "../../app/db/docmatchjob.ts";
import type { DocAsk } from "../../app/db/link.ts";
import type { DocMatchAnswer, DocMatchPlan } from "../../app/types/db.ts";
import { connections } from "../helpers/databases.ts";
import { MONGOS } from "../helpers/images.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
type Which = keyof typeof MONGOS;
interface Place { name: string; own: MongoClient; c: ReturnType<typeof connections>; side: MatchSide; db: Db }
describe("comparing between MongoDB 7.0 and 9.0", { skip: !process.env.OWL_DOCKER }, () => {
  const at = {} as Record<Which, Place>, WAYS: [Which, Which][] = [["newest", "older"], ["older", "newest"]];
  const differ = async (a: Place, b: Place, names: string[]): Promise<string[]> => (await Promise.all(names.map(async n => (await comparePair(a.side, n, b.side, n)).filter(p => !p.same).map(p => `${n}: ${p.kind} ${p.name}`.trim())))).flat();
  const plan = (m: DocMatcher, a: Place, b: Place, names: string[]): Promise<DocMatchPlan> => m.plan("t", a.side, b.side, names.map(n => ({ from: n, to: n })));
  const indexes = async (d: Db, n: string) => (await d.collection(n).listIndexes().toArray()).map(i => i.name as string).sort();
  const step = (p: DocMatchPlan, what: string, name = "") => p.steps.findIndex(s => s.what === what && s.name === name);
  before(async () => {
    await Promise.all((Object.keys(MONGOS) as Which[]).map(async w => {
      const name = `owlshell-doccompare-${w}-${process.pid}`;
      docker("run", "-d", "--rm", "--name", name, "-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1", "-p", "127.0.0.1:0:27017", MONGOS[w], "--wiredTigerCacheSizeGB", "0.25");
      const port = Number(docker("port", name, "27017").split("\n")[0]!.split(":").pop());
      const own = new MongoClient(`mongodb://127.0.0.1:${port}/`, { serverSelectionTimeoutMS: 60000, directConnection: true });
      await own.connect();
      const c = connections({ engine: "mongodb", port, user: "" });
      assert.deepEqual(await c.links.connect("g", { password: "", remember: false }), { ok: true });
      c.databases.choose("g", ["s"]);
      at[w] = { name, own, c, db: own.db("s"), side: { ask: <T>(a: DocAsk) => c.links.docs<T>("g", "s", a), readOnly: false } };
    }));
  });
  beforeEach(async () => { for (const p of Object.values(at)) await p.db.dropDatabase(); });
  after(async () => { for (const p of Object.values(at)) { p.c.links.closeAll(); await p.own.close(); try { docker("rm", "-f", "-v", p.name); } catch { /* gone already */ } } });

  for (const [x, y] of WAYS) test(`a copy is the same as what it was made of, ${x} to ${y}`, async () => {
    const d = at[x].db, NAMES = ["words", "temps", "ring", "ruled", "seen"];
    await d.createCollection("words", { collation: { locale: "vi", strength: 1 } });
    await d.collection("words").createIndexes([{ key: { a: 1 }, name: "plain", collation: { locale: "simple" } }, { key: { a: -1 }, name: "own" }, { key: { t: "text" }, name: "w", collation: { locale: "simple" } }, { key: { g: "2dsphere" }, name: "g" }, { key: { "$**": 1 }, name: "all" }]);
    await d.createCollection("temps", { timeseries: { timeField: "at", metaField: "of" } });
    await d.createCollection("ring", { capped: true, size: 65536 });
    await d.createCollection("ruled", { validator: { $jsonSchema: { required: ["a"] } }, validationAction: "warn" });
    await d.createCollection("seen", { viewOn: "words", pipeline: [{ $match: { a: 1 } }], collation: { locale: "vi", strength: 1 } });
    const c = new DocCopier(), p = await c.plan("t", at[x].side, at[y].side, { from: { group: "a", database: "s" }, to: { group: "b", database: "s" }, fresh: false, what: "made", items: NAMES.map(n => ({ from: n, to: n })), there: "skip", same: "stop" });
    assert.ok("done" in await c.run("t", p.id, () => {}));
    assert.deepEqual(await differ(at[x], at[y], NAMES), []);
  });
  for (const [x, y] of WAYS) test(`all that differs is made the same, ${x} to ${y}`, async () => {
    const a = at[x].db, b = at[y].db;
    await a.createCollection("p", { validator: { $jsonSchema: { required: ["a"], properties: { a: { minimum: 0 } } } }, validationLevel: "moderate" });
    await a.collection("p").createIndexes([{ key: { a: 1 }, name: "a", unique: true }, { key: { n: 1, m: -1 }, name: "nm" }, { key: { k: 1 }, name: "k" }, { key: { at: 1 }, name: "ttl", expireAfterSeconds: 60 }]);
    await b.createCollection("p", { validator: { b: 1 }, validationAction: "warn", changeStreamPreAndPostImages: { enabled: true } });
    await b.collection("p").insertMany([{ a: 1, k: 1 }, { a: 2, k: 1 }, { k: 2 }, { a: -1, at: new Date(0) }]);
    await b.collection("p").createIndexes([{ key: { a: 1 }, name: "a" }, { key: { k: 1 }, name: "called_so" }, { key: { z: 1 }, name: "z" }]);
    const m = new DocMatcher(), r = await plan(m, at[x], at[y], ["p"]);
    assert.deepEqual(r.steps.map(s => `${s.what} ${s.name} ${s.on}`), ["rules  true", "change a true", "add nm true", "change k true", "add ttl false", "remove z false"]);
    assert.match(r.steps[0]!.notes.join(), /^2 documents there break them\. They stay/);
    assert.match(r.steps[4]!.notes.join(), /1 document goes right away/);
    assert.deepEqual(r.cannot.map(c => c.what.split(" ")[0]), ["changeStreamPreAndPostImages"]);
    assert.deepEqual(await m.run("t", r.id, [0, 1, 2, 3, 4, 5], () => {}), { done: 6 });
    assert.deepEqual(await differ(at[x], at[y], ["p"]), ["p: option changeStreamPreAndPostImages"]);
    assert.deepEqual(await indexes(b, "p"), ["_id_", "a", "k", "nm", "ttl"]);
    // And to none again.
    await a.command({ collMod: "p", validator: {}, validationLevel: "strict" });
    const none = await plan(m, at[x], at[y], ["p"]);
    assert.deepEqual(await m.run("t", none.id, [step(none, "rules")], () => {}), { done: 1 });
    await b.collection("p").insertOne({ a: -5 });
  });
  for (const [x, y] of WAYS) test(`an index that cannot be made puts the old one back, ${x} to ${y}`, async () => {
    const a = at[x].db, b = at[y].db;
    for (const [d, unique] of [[a, true], [b, false]] as const) { await d.collection("q").createIndexes([{ key: { a: 1 }, name: "a", unique }, ...(unique ? [{ key: { c: 1 }, name: "c" }] : [])]); }
    await b.collection("q").insertMany([{ a: 1 }, { a: 2 }]);
    const m = new DocMatcher(), r = await plan(m, at[x], at[y], ["q"]);
    assert.equal(r.steps[step(r, "change", "a")]!.no, undefined);
    await b.collection("q").insertOne({ a: 2 });                                   // after it was looked at
    const bad: DocMatchAnswer = await m.run("t", r.id, [0, 1], () => {});
    assert.ok(bad.failed && bad.back === "again" && bad.at === 0 && bad.done === 0, JSON.stringify(bad));
    const now = (await b.collection("q").listIndexes().toArray()).find(i => i.name === "a")!;
    assert.deepEqual([now.unique, await indexes(b, "q")], [undefined, ["_id_", "a"]]);
    // Looked at again, it is known before.
    const again = await plan(m, at[x], at[y], ["q"]);
    assert.match(again.steps[0]!.no!, /^1 value is in more than one document, such as a: 2/);
    await assert.rejects(m.run("t", again.id, [0], () => {}), /not what was shown/);
  });
  test("what somebody else changed since is left alone", async () => {
    const a = at.newest.db, b = at.older.db, m = new DocMatcher();
    await a.createCollection("r", { validator: { a: 1 } }); await a.collection("r").createIndex({ a: 1 }, { name: "a", sparse: true });
    await b.createCollection("r"); await b.collection("r").createIndex({ a: 1 }, { name: "a" });
    const r = await plan(m, at.newest, at.older, ["r"]);
    await b.command({ collMod: "r", validator: { mine: 1 } });
    assert.match((await m.run("t", r.id, [step(r, "rules")], () => {})).failed!.error, /Somebody else changed the rules/);
    const s = await plan(m, at.newest, at.older, ["r"]);
    await b.collection("r").dropIndex("a"); await b.collection("r").createIndex({ a: 1 }, { name: "a", hidden: true });
    assert.match((await m.run("t", s.id, [step(s, "change", "a")], () => {})).failed!.error, /Somebody else changed the index/);
    const t = await plan(m, at.newest, at.older, ["r"]);
    await b.collection("r").drop(); await b.createCollection("r");
    assert.match((await m.run("t", t.id, [step(t, "rules")], () => {})).failed!.error, /not the one you looked at/);
  });
  test("a stop while an index is made again puts the old one back", async () => {
    const a = at.newest.db, b = at.older.db, m = new DocMatcher();
    await a.collection("many").createIndex({ x: 1, _id: 1 }, { name: "x", sparse: true });
    for (let k = 0; k < 4; k++) await b.collection("many").insertMany(Array.from({ length: 50000 }, (_, i) => ({ _id: k * 1e6 + i, x: `${(i * 7919) % 100000}`.repeat(20) })) as unknown as Document[]);
    await b.collection("many").createIndex({ x: 1, _id: 1 }, { name: "x" });
    const r = await plan(m, at.newest, at.older, ["many"]);
    const done = await m.run("t", r.id, [0], () => setTimeout(() => m.stop("t"), 80));
    assert.ok(done.failed && done.failed.error === "Stopped." && done.back === "again", JSON.stringify(done));
    assert.equal((await b.collection("many").listIndexes().toArray()).find(i => i.name === "x")!.sparse, undefined);
  });
});
