// Documents into files and back, and a whole database with MongoDB's own programs,
// on a server with TLS and a password: npm run test:db.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { BSON, MongoClient, type Collection, type Db, type Document } from "mongodb";
import { DocExporter, DocImporter } from "../../app/db/docjobs.ts";
import type { DocAsk } from "../../app/db/link.ts";
import { archiveOf, Native } from "../../app/db/native.ts";
import type { DocExportAnswer, DocExportWish, DocFormat, DocImportAnswer, DocImportPlan, DocImportStep, DocImportWish, DocObject, DocQuery, DocSource, NativeAnswer } from "../../app/types/db.ts";
import { FOREIGN } from "../helpers/certs.ts";
import { connections } from "../helpers/databases.ts";
import { MONGO } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";
import { tools } from "../helpers/tools.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const NAME = `owlshell-mongofiles-${process.pid}`, PASS = "p@s: \"w\\/ord%#é", given = { password: PASS, remember: false };
const query = (collection: string, over: Partial<DocQuery> = {}): DocSource => ({ query: { collection, filter: "", fields: "", sort: "", page: 0, size: 100, ...over } });
const as = (over: Partial<DocFormat> = {}): DocFormat => ({ format: "ejson", lines: true, fields: null, separator: ",", names: true, bom: false, ...over });
const wish = (collection: string, over: Partial<DocImportWish> = {}): DocImportWish => ({ collection, fresh: false, separator: null, encoding: null, names: null, types: null, there: "stop", bad: "stop", ...over });

describe("MongoDB and files", { skip: !process.env.OWL_DOCKER }, () => {
  let c: ReturnType<typeof connections>, own: MongoClient, shop: Db, out = "", rooms = "", archive = "", port = 0;
  const was = process.env.XDG_RUNTIME_DIR;
  const ask = (db = "shop") => <T>(a: DocAsk): Promise<T> => c.links.docs<T>("g", db, a);
  before(async () => {
    const dir = tmp("mongofiles");
    out = tmp("files"); rooms = path.join(out, "run");
    fs.mkdirSync(rooms, { mode: 0o700 });
    process.env.XDG_RUNTIME_DIR = rooms;
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, "both.pem"), `${FOREIGN.key}\n${FOREIGN.cert}\n`, { mode: 0o644 });
    // The image cannot be given such a password, so it is changed after.
    docker("run", "-d", "--rm", "--name", NAME, "-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1", "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", "MONGO_INITDB_ROOT_PASSWORD=first", "-v", `${dir}:/c:ro`, "-p", "127.0.0.1:0:27017", MONGO,
      "--tlsMode", "preferTLS", "--tlsCertificateKeyFile", "/c/both.pem", "--tlsCAFile", "/c/both.pem", "--tlsAllowConnectionsWithoutCertificates", "--wiredTigerCacheSizeGB", "0.25");
    port = Number(docker("port", NAME, "27017").split("\n")[0]!.split(":").pop());
    const client = (password: string) => new MongoClient(`mongodb://127.0.0.1:${port}/`, { serverSelectionTimeoutMS: 1000, directConnection: true, auth: { username: "root", password } });
    for (const end = Date.now() + 60000; ;) { const x = client("first"); try { await x.connect(); await x.db("admin").command({ updateUser: "root", pwd: PASS }); await x.close(); break; } catch (err) { await x.close(); if (Date.now() > end) throw err; await new Promise(ok => setTimeout(ok, 200)); } }
    own = client(PASS); await own.connect(); shop = own.db("shop");
    c = connections({ engine: "mongodb", port, user: "root", tls: "verify" });
    const r = await c.links.connect("g", given);
    assert.equal(r.need, "certificate");
    if (r.need === "certificate") c.links.trust("g", r.cert.fingerprint);
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    c.databases.choose("g", ["shop", "back", "other"]);
    await shop.collection("orders").insertMany(Array.from({ length: 25000 }, (_, i) => ({ _id: i, n: new BSON.Double(i), at: new Date(i * 1000), who: { id: new BSON.ObjectId(), name: `n${i % 7}` }, tags: ["a", i], note: i % 3 ? "x,\"y\"" : "" })) as unknown as Document[]);
    await shop.collection("orders").createIndex({ n: 1 }, { unique: true });
    await shop.collection("types").insertOne(new Map<string, unknown>([["_id", new BSON.ObjectId()], ["b", new BSON.Double(5)], ["10", 5], ["2", BSON.Long.fromString("9007199254740993")], ["a.b", BSON.Decimal128.fromString("1.10")], ["$x", null], ["re", new BSON.BSONRegExp("a/b", "x")], ["bin", new BSON.Binary(Buffer.from("hi"), 128)], ["min", new BSON.MinKey()], ["ts", new BSON.Timestamp({ t: 5, i: 1 })], ["old", new Date(-5)]]) as unknown as Document);
    await shop.createCollection("paid", { viewOn: "orders", pipeline: [{ $match: { n: { $lt: 10 } } }] });
    await shop.createCollection("temps", { timeseries: { timeField: "at", metaField: "of" } });
    await shop.collection("temps").insertMany(Array.from({ length: 50 }, (_, i) => ({ at: new Date(i * 1000), of: "x", v: i })));
    // One that was there before its rule.
    await shop.collection("ruled").insertMany([{ a: 1 }, { b: 1 }]);
    await shop.command({ collMod: "ruled", validator: { $jsonSchema: { required: ["a"] } }, validationAction: "error" });
  });
  after(async () => { c?.links.closeAll(); await own?.close(); try { docker("rm", "-f", "-v", NAME); } catch { /* gone already */ } if (was === undefined) delete process.env.XDG_RUNTIME_DIR; else process.env.XDG_RUNTIME_DIR = was; });

  const raw = async (x: Collection): Promise<string[]> => (await x.find({}, { raw: true, sort: { _id: 1 } }).toArray()).map(d => Buffer.from(d as unknown as Buffer).toString("base64"));
  const exporter = new DocExporter(), importer = new DocImporter();
  async function save(file: string, what: DocSource, how: Partial<DocFormat> = {}, gzip = false, tell: (n: number) => void = () => {}) {
    const w: DocExportWish = { from: { group: "g", database: "shop" }, what, as: as(how), gzip }, p = await exporter.plan("e", ask(), w);
    assert.equal(p.no, undefined);
    return { p, a: await exporter.run("e", p.id, path.join(out, file), tell) };
  }
  const saved = (a: DocExportAnswer) => { assert.ok("done" in a, JSON.stringify(a)); return a.done; };
  const plan = async (file: string, w: DocImportWish, db = "shop"): Promise<DocImportPlan> => { await importer.choose("i", path.join(out, file), ask(db)); return importer.plan("i", ask(db), w); };
  async function load(file: string, w: DocImportWish, db = "shop", tell: (s: DocImportStep) => void = () => {}): Promise<DocImportAnswer> {
    const p = await plan(file, w, db);
    assert.equal(p.no, undefined, p.no);
    return importer.run("i", p.id, ask(db), tell);
  }
  const put = (file: string, text: string) => fs.writeFileSync(path.join(out, file), text);

  test("a collection out as Extended JSON and back is the same to the byte", async () => {
    for (const [name, lines, gzip] of [["orders", true, true], ["orders", false, false], ["types", true, false]] as const) {
      let told = 0;
      const { p, a } = await save("all.json", query(name), { lines }, gzip, () => { told++; }), d = saved(a), want = await raw(shop.collection(name));
      assert.deepEqual([d.docs, d.say, p.about], [want.length, [], want.length]);
      assert.ok(told > (name === "orders" ? 5 : 0));
      if (gzip) assert.equal(zlib.gunzipSync(fs.readFileSync(d.path)).toString().trim().split("\n").length, want.length);
      const steps: number[] = [], back = await load("all.json", wish("again", { fresh: true }), "shop", s => steps.push(s.docs));
      assert.deepEqual(back, { done: { added: want.length, replaced: 0, skipped: 0, out: { count: 0, first: [] } } });
      assert.deepEqual(await raw(shop.collection("again")), want);
      assert.ok(name === "types" || steps.length > 10);
      await shop.collection("again").drop();
    }
    assert.deepEqual(fs.readdirSync(out).filter(n => n.includes(".part")), []);
  });

  test("mongoimport reads it, and OwlShell reads what mongoexport wrote", async () => {
    saved((await save("all.jsonl", query("types"))).a);
    const inside = (cmd: string) => execFileSync("docker", ["exec", "-i", NAME, "sh", "-c", cmd], { input: fs.readFileSync(path.join(out, "all.jsonl")), stdio: ["pipe", "pipe", "ignore"] });
    fs.writeFileSync(path.join(out, "pw"), `password: ${JSON.stringify(PASS)}\n`);
    docker("cp", path.join(out, "pw"), `${NAME}:/tmp/pw`);
    inside("mongoimport --username=root --authenticationDatabase=admin --config=/tmp/pw --db=shop --collection=theirs");
    assert.deepEqual(await raw(shop.collection("theirs")), await raw(shop.collection("types")));
    for (const flag of ["", "--jsonFormat=canonical"]) {
      fs.writeFileSync(path.join(out, "theirs.json"), inside(`mongoexport --username=root --authenticationDatabase=admin --config=/tmp/pw --db=shop --collection=types ${flag}`));
      await shop.collection("theirs").drop();
      assert.ok("done" in await load("theirs.json", wish("theirs", { fresh: true })));
      // As it writes by itself, a double without a fraction and a long are plain numbers.
      if (flag) assert.deepEqual(await raw(shop.collection("theirs")), await raw(shop.collection("types")));
    }
    await shop.collection("theirs").drop();
  });

  test("what a filter, a view and steps show, as plain JSON and as CSV", async () => {
    const lines = (f: string) => fs.readFileSync(path.join(out, f), "utf8").trimEnd().split("\n");
    const { a } = await save("some.json", query("orders", { filter: "{ n: { $gte: 5 } }", sort: "{ _id: -1 }", fields: "{ at: 1 }", limit: 3, skip: 1 }), { format: "json" });
    assert.deepEqual(lines("some.json").map(l => JSON.parse(l) as unknown), [24998, 24997, 24996].map(i => ({ _id: i, at: new Date(i * 1000).toISOString() })));
    assert.deepEqual(saved(a).say, ["Written as text: 3 dates."]);
    const s = await save("steps.csv", { steps: { collection: "orders", steps: [{ op: "$group", text: '{ _id: "$who.name", n: { $sum: 1 } }' }, { op: "$sort", text: "{ _id: 1 }" }] } }, { format: "csv" });
    assert.equal(saved(s.a).docs, 7); assert.equal(s.p.about, null);
    assert.deepEqual(lines("steps.csv").slice(0, 2), ["_id,n", "n0,3572"]);
    const v = await save("view.csv", query("paid"), { format: "csv", fields: [["_id"], ["who", "name"], ["tags"], ["note"]] });
    assert.deepEqual(v.p.fields.map(f => f.join(".")), ["_id", "n", "at", "who.id", "who.name", "tags", "note"]);
    assert.deepEqual(lines("view.csv").slice(0, 3), ["_id,who.name,tags,note", '0,n0,"[""a"",0]",""', '1,n1,"[""a"",1]","x,""y"""']);
    await assert.rejects(exporter.plan("e", ask(), { from: { group: "g", database: "shop" }, what: { steps: { collection: "orders", steps: [{ op: "$out", text: '"x"' }] } }, as: as(), gzip: false }), /writes to a collection/);
    // A CSV comes back with the types that its columns look like.
    assert.ok("done" in await load("view.csv", wish("csv", { fresh: true })));
    assert.deepEqual(await shop.collection("csv").findOne({ _id: 1 as never }), { _id: 1, who: { name: "n1" }, tags: ["a", 1], note: "x,\"y\"" });
    await shop.collection("csv").drop();
  });

  test("stopping an export leaves no file, and nothing runs on", async () => {
    let n = 0;
    const p = await save("stop.json", query("orders"), {}, false, () => { if (++n === 2) exporter.stop("e"); });
    assert.deepEqual(p.a, { failed: { error: "Stopped." } });
    const slow = "{ $expr: { $gt: [{ $sum: { $map: { input: { $range: [0, 20000] }, in: { $multiply: [\"$$this\", 2] } } } }, 1e300] } }";
    const went = exporter.plan("e", ask(), { from: { group: "g", database: "shop" }, what: query("orders", { filter: slow }), as: as(), gzip: false }).then(() => "made", (e: Error) => e.message);
    await new Promise(ok => setTimeout(ok, 500));
    await ask()({ what: "leave", tab: "e" });
    assert.equal(await went, "Stopped.");
    assert.equal((await own.db("admin").aggregate([{ $currentOp: { allUsers: true, idleCursors: true } }, { $match: { $or: [{ "command.comment": /^OwlShell/ }, { "cursor.originatingCommand.comment": /^OwlShell/ }] } }]).toArray()).length, 0);
    assert.deepEqual(fs.readdirSync(out).filter(f => /stop|part/.test(f)), []);
  });

  test("all of a file is checked before the first document is sent", async () => {
    const kept = shop.collection<Document>("kept"), has = async () => (await kept.find({}, { sort: { _id: 1 } }).toArray()).map(d => [d._id, d.v]) as unknown;
    await kept.insertMany([{ _id: 1, v: "old" }, { _id: 2, v: "old" }] as unknown as Document[]);
    put("three.json", '[{"_id":1,"v":"new"},{"_id":3,"v":"new"},{"v":"none"}]');
    const p = await plan("three.json", wish("kept"));
    assert.match(p.no!, /1 document is there already, by _id: 1\. Choose/);
    assert.deepEqual([p.docs, p.ids, p.clashes.n, p.kind], [3, 2, 1, "collection"]); assert.match(p.say.join(), /1 have no _id/);
    await assert.rejects(importer.run("i", p.id, ask(), () => {}), /not what was shown/);
    put("two.json", '{"_id":1,"v":"new"}\n{"_id":3,"v":"new"}\n');
    assert.deepEqual(await load("two.json", wish("kept", { there: "skip" })), { done: { added: 1, replaced: 0, skipped: 1, out: { count: 0, first: [] } } });
    assert.deepEqual(await has(), [[1, "old"], [2, "old"], [3, "new"]]);
    assert.deepEqual(await load("two.json", wish("kept", { there: "replace" })), { done: { added: 0, replaced: 2, skipped: 0, out: { count: 0, first: [] } } });
    assert.deepEqual(await has(), [[1, "new"], [2, "old"], [3, "new"]]);
    put("twice.json", '{"_id":7,"v":"a"}\n{"_id":7,"v":"b"}');
    assert.match((await plan("twice.json", wish("kept"))).no!, /same _id more than once: 7/);
    assert.deepEqual(await load("twice.json", wish("kept", { there: "skip" })), { done: { added: 1, replaced: 0, skipped: 1, out: { count: 0, first: [] } } });
    assert.equal((await kept.findOne({ _id: 7 as never }))!.v, "a");
    for (const [text, no] of [['{"a":{"$oid":"x"}}\n{"a":1}', /Document 1: \$oid takes 24 digits/], ['{"a":1}\n{"a":', /ends in the middle, after 1 document/], ['{"a":1}\n[1]', /Document 2 of the file is not an object/], ["[]", /has no documents/]] as const) { put("bad.json", text); assert.match((await plan("bad.json", wish("kept"))).no!, no); }
    put("bad.json", '{"a":{"$oid":"x"}}\n{"_id":9,"v":"good"}');
    const part = await load("bad.json", wish("kept", { bad: "skip" }));
    assert.ok("done" in part && part.done.added === 1 && part.done.out.count === 1 && part.done.out.first[0]!.line === 1, JSON.stringify(part));
    put("cells.csv", "a;b.c;d\n1;2026-01-31;x\n;x;007\n");
    const q = await plan("cells.csv", wish("cells", { fresh: true }));
    assert.deepEqual([q.read, q.columns.map(x => [x.name, x.type])], [{ separator: ";", encoding: "utf8", names: true }, [["a", "number"], ["b.c", "string"], ["d", "string"]]]);
    assert.match((await importer.plan("i", ask(), wish("cells", { fresh: true, types: [null, "date", null] }))).no!, /Line 3: b\.c: "x" is not a date/);
    assert.match((await importer.plan("i", ask(), wish("kept", { fresh: true }))).no!, /kept is there already/);
    assert.match((await importer.plan("i", ask(), wish("paid"))).no!, /into a view/);
    await assert.rejects(importer.choose("i", path.join(out, "x.sql"), ask()), /ENOENT/);
  });

  test("what the server refuses: a new collection goes again, and in an old one it says how many are in", async () => {
    await shop.collection("strict").createIndex({ u: 1 }, { unique: true });
    put("same.json", Array.from({ length: 3000 }, (_, i) => `{"_id":${i},"u":${i === 2500 ? 1 : i}}`).join("\n"));
    const r = await load("same.json", wish("strict"));
    assert.ok("failed" in r && r.failed.line === 2501 && /another document with the same value/.test(r.failed.error) && r.left === 2500, JSON.stringify(r));
    assert.equal(await shop.collection("strict").countDocuments(), 2500);
    await shop.collection("strict").deleteMany({});
    const s = await load("same.json", wish("strict", { bad: "skip" }));
    assert.ok("done" in s && s.done.added === 2999 && s.done.out.first[0]!.line === 2501, JSON.stringify(s));
    put("rule.json", '{"a":1}\n{"b":1}\n{"a":2}');
    const t = await load("rule.json", wish("ruled"));
    assert.ok("failed" in t && t.failed.line === 2 && t.left === 1 && /rules of this collection/.test(t.failed.error), JSON.stringify(t));
    // Stopped half way.
    saved((await save("all.jsonl", query("orders"))).a);
    const u = await load("all.jsonl", wish("half", { fresh: true }), "shop", x => { if (x.docs > 3000) importer.stop("i"); });
    assert.deepEqual(u, { failed: { error: "Stopped." }, left: 0 });
    assert.equal((await shop.listCollections({ name: "half" }).toArray()).length, 0);
    // The readings of a time series.
    put("temps.csv", "at,of,v\n2026-01-01T00:00:00Z,y,1\n2026-01-01T00:01:00Z,y,2\n");
    assert.ok("done" in await load("temps.csv", wish("temps")));
    assert.equal(await shop.collection("temps").countDocuments({ of: "y" }), 2);
  });

  test("a whole database, with mongodump and mongorestore", { timeout: 90000 }, async () => {
    const native = new Native(() => [tools(MONGO, ["mongodump", "mongorestore"], out, [out])]), names = async (db: string) => (await ask(db)<DocObject[]>({ what: "collections" })).map(o => o.name);
    let args = "";
    const backup = async (gzip: boolean, file: string): Promise<NativeAnswer> => {
      const p = await native.backup("n", await c.links.way("g", "shop"), { from: { group: "g", database: "shop" }, format: "archive", what: "both", gzip, drop: false, owners: false, privileges: false });
      assert.equal(p.no, undefined, p.no);
      assert.ok(!p.command.includes("p@s") && p.name.endsWith(gzip ? ".archive.gz" : ".archive"), p.command);
      return native.run("n", p.id, path.join(out, file), () => { args ||= execFileSync("ps", ["-eo", "args"], { encoding: "utf8" }); });
    };
    const restore = async (file: string, database: string, replace = false) => {
      assert.equal(await native.choose("r", path.join(out, file)), true);
      const p = await native.restore("r", await c.links.way("g", database), { to: { group: "g", database }, replace, owners: false, privileges: false }, () => names(database));
      return { p, go: () => native.run("r", p.id, null, () => {}) };
    };
    for (const [gzip, file] of [[false, "shop.archive"], [true, "shop.archive.gz"]] as const) { const a = await backup(gzip, file); assert.ok("done" in a && a.done.bytes > 10000, JSON.stringify(a)); }
    archive = path.join(out, "shop.archive");
    assert.ok(/mongodump/.test(args) && !args.includes("w\\/ord"), "the password is in the list of processes");
    const a = await archiveOf(path.join(out, "shop.archive.gz"));
    assert.deepEqual(a.all.map(x => `${x.name} ${x.kind} ${x.rules}`).sort().filter(x => !/^(kept|strict)/.test(x)), ["orders collection false", "paid view false", "ruled collection true", "temps timeseries false", "types collection false"]);
    const same = async () => {
      for (const n of ["orders", "types", "ruled"]) assert.deepEqual(await raw(own.db("back").collection(n)), await raw(shop.collection(n)), n);
      assert.deepEqual([await own.db("back").collection("paid").countDocuments(), await own.db("back").collection("temps").countDocuments()], [10, 52]);
      assert.ok((await own.db("back").collection("orders").listIndexes().toArray()).some(i => i.key.n === 1 && i.unique));
    };
    const first = await restore("shop.archive.gz", "back");
    assert.equal(first.p.no, undefined, first.p.no);
    assert.deepEqual([first.p.source, first.p.sources, first.p.kinds!.map(k => k.name)], ["shop", ["shop"], ["collections", "time series", "views"]]);
    const did = await first.go();
    assert.ok("done" in did, JSON.stringify(did));
    await same();
    // What is there is in the way, until you say that it goes.
    assert.match((await restore("shop.archive", "back")).p.no!, /are in back already/);
    await own.db("back").collection("types").deleteMany({}); await own.db("back").collection("mine").insertOne({ a: 1 });
    const over = await restore("shop.archive", "back", true);
    assert.match(over.p.say.join(), /Dropped first/);
    const done = await over.go();
    assert.ok("done" in done, JSON.stringify(done));
    await same();
    assert.equal(await own.db("back").collection("mine").countDocuments(), 1);
    // Cut short, and not one at all.
    fs.writeFileSync(path.join(out, "cut.archive"), fs.readFileSync(path.join(out, "shop.archive")).subarray(0, 200000));
    const bad = await (await restore("cut.archive", "other")).go();
    assert.ok("failed" in bad && bad.failed.error, JSON.stringify(bad));
    fs.writeFileSync(path.join(out, "none.archive"), "hello");
    assert.equal(await native.choose("r", path.join(out, "none.archive")), false);
    assert.deepEqual(fs.readdirSync(rooms).filter(n => n.startsWith("owlshell-db-")), []);
  });

  test("in a read-only group files only go out", async () => {
    const ro = connections({ engine: "mongodb", port, user: "root", readOnly: true });
    try {
      assert.deepEqual(await ro.links.connect("g", given), { ok: true });
      ro.databases.choose("g", ["shop"]);
      const asks = <T>(a: DocAsk): Promise<T> => ro.links.docs<T>("g", "shop", a);
      await assert.rejects(importer.choose("i", path.join(out, "two.json"), asks), /read-only/);
      for (const a of [{ what: "fileLook", tab: "i", wish: wish("nobody", { fresh: true }) }, { what: "fileStep", tab: "i", id: 1 }] as const) await assert.rejects(asks(a), /read-only/);
      const p = await exporter.plan("ro", asks, { from: { group: "g", database: "shop" }, what: query("types"), as: as(), gzip: false });
      assert.equal(saved(await exporter.run("ro", p.id, path.join(out, "ro.json"), () => {})).docs, 1);
      const native = new Native(() => []);
      assert.equal(await native.choose("r", archive), true);
      assert.match((await native.restore("r", await ro.links.way("g", "shop"), { to: { group: "g", database: "shop" }, replace: true, owners: false, privileges: false })).no!, /read-only/);
    } finally { ro.links.closeAll(); }
  });
});
