import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Exporter, apart, csvCell, fileName, jsonCell } from "../../app/db/export.ts";
import type { Side } from "../../app/db/copy.ts";
import type { Column, Table } from "../../app/db/ddl.ts";
import type { Ask } from "../../app/db/link.ts";
import type { ExportWish } from "../../app/types/db.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";
import { tmp } from "../helpers/tmp.ts";

const col = (name: string, type: string, over: Partial<Column> = {}): Column => ({ name, type, nullable: true, default: "", key: false, ...over });
const T: Record<string, { made: Table; rows: (string | null)[][] }> = {
  "a/b": { made: { view: false, types: [], methods: [], indexes: [{ name: "k", columns: ["id"], shown: "id", uses: [], unique: true, method: "btree", key: true }], columns: [col("id", "integer", { key: true, nullable: false }), col("note", "text")] },
           rows: [["1", "it's; a\\b\nnew"], ["2", null], ["3", ""], ["4", "x,\"y\""]] },
  "kid\nDROP TABLE x": { made: { view: false, types: [], methods: [], indexes: [], columns: [col("up", "integer", { fk: { schema: "public", table: "a/b", column: "id" } })] }, rows: [["1"]] },
};
// A connection that has the rows of T, two at a time.
function fake(product: SqlProduct = "PostgreSQL", slow?: () => Promise<void>) {
  const asked: Ask[] = [];
  const left = new Map<string, (string | null)[][]>();
  const side: Side = { at: { group: "g", database: "shop", schema: "public" }, product, readOnly: true, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    const answer = async (): Promise<unknown> => {
      if (a.what === "objects") return Object.keys(T).map(name => ({ name, kind: "table", rows: 100 }));
      if (a.what === "structure") return T[a.table].made;
      if (a.what === "size") return 1000;
      if (a.what === "give") { const n = Object.keys(T).find(x => a.sql.includes(x.replace(/"/g, '""')))!, { made, rows: all } = T[n], used = made.columns.map(c => a.sql.includes(`"${c.name}"`)), rows = all.map(r => r.filter((_v, i) => used[i])); left.set(a.job, /LIMIT 3$/.test(a.sql) ? rows.slice(0, 3) : [...rows]); return null; }
      if (a.what === "more") { await slow?.(); return left.get(a.job)!.splice(0, 2); }
      return null;
    };
    return await answer() as V;
  } };
  return { side, asked };
}
const wish = (over: Partial<ExportWish> = {}): ExportWish => ({ from: { group: "g", database: "shop", schema: "public" }, tables: Object.keys(T).map(name => ({ name, without: [] })), look: null, format: "sql", gzip: false, what: "both", product: "PostgreSQL",
  drop: false, separator: ",", nil: "", names: true, bom: false, lines: false, ...over });
const one = [{ name: "a/b", without: [] }];

test("a value of a CSV file is quoted when it has to be, and NULL is no empty text", () => {
  const csv = (v: string | null, nil = "", sep = ",") => csvCell(v, "text", sep, nil);
  assert.deepEqual([csv(null), csv(""), csv("a"), csv("a,b"), csv("a,b", "", ";"), csv('a"b'), csv("a\nb"), csv(" a")], ["", '""', "a", '"a,b"', "a,b", '"a""b"', '"a\nb"', '" a"']);
  assert.deepEqual([csv(null, "NULL"), csv("NULL", "NULL"), csv("", "NULL")], ["NULL", '"NULL"', '""']);
  assert.deepEqual([csvCell("00FF", "bytes", ",", ""), csvCell("", "bytes", ",", ""), csvCell("0.10000000149011612", "real", ",", ""), csvCell("3.4028234663852886e38", "real", ",", "")], ["\\x00ff", "\\x", "0.1", "3.4028235e+38"]);
});

test("a value of a JSON file keeps its kind and every digit", () => {
  assert.deepEqual([jsonCell("9007199254740993", "int"), jsonCell("1.50", "number"), jsonCell("007", "int"), jsonCell("NaN", "double"), jsonCell("1e+300", "double"), jsonCell("true", "bool"), jsonCell("1", "bool"), jsonCell("12", "text"), jsonCell(null, "text")],
    ["9007199254740993", "1.50", '"007"', '"NaN"', "1e+300", "true", "1", '"12"', "null"]);
  assert.equal(jsonCell('{"a":\n  "b\\nc"}', "json"), '{"a":   "b\\nc"}');
  assert.equal(jsonCell('a"\n', "text"), '"a\\"\\n"');
});

test("a table's name can always name a file", () => {
  assert.deepEqual(["a/b", "..", "", "x:y*", ".git", "con", "plain", "a\nb"].map(fileName), ["a_b", "_", "_", "x_y_", "_git", "con_", "plain", "a_b"]);
  assert.ok(Buffer.byteLength(fileName("é".repeat(400))) <= 180);
});

test("a name cannot end the comment it is in, and what refers comes last", async () => {
  const x = new Exporter(), { side } = fake(), plan = await x.plan("j", side, wish()), file = path.join(tmp("owl-export-"), "all.sql");
  assert.deepEqual([plan.no, plan.name, plan.files], [undefined, "shop.sql", 1]);
  const r = await x.run("j", plan.id, file, () => {});
  assert.ok("done" in r);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^-- kid DROP TABLE x$/m);
  assert.ok(!/^DROP/m.test(text.replace(/"[^"]*"/g, "x")));        // in quotes it is only a name
  assert.ok(text.includes("(1, 'it''s; a\\b\nnew'),\n(2, NULL)"));
  assert.ok(text.indexOf('CREATE TABLE "a/b"') < text.indexOf('CREATE TABLE "kid'));
  assert.ok(text.trim().endsWith('ADD FOREIGN KEY ("up") REFERENCES "a/b" ("id");\nCOMMIT;'));
  const my = await x.plan("j", side, wish({ product: "MySQL", drop: true, tables: one }));
  assert.match(my.sample, /DROP TABLE IF EXISTS `a\/b`;/);
  assert.ok(my.sample.includes("(1, 'it''s; a\\\\b\\nnew')"), my.sample);
});

test("without some of its columns, a table loses what needs them", async () => {
  const x = new Exporter(), { side } = fake();
  const some = await x.plan("j", side, wish({ tables: [{ name: "a/b", without: ["id"] }, { name: "kid\nDROP TABLE x", without: [] }] }));
  assert.ok(!some.sample.includes("PRIMARY KEY") && !some.sample.includes("FOREIGN KEY"));
  assert.match(some.tables[0].say.join(), /primary key/);
  assert.match(some.tables[1].say.join(), /its link to a\/b is not included/);
  assert.match((await x.plan("j", side, wish({ tables: [{ name: "a/b", without: ["id", "note"] }] }))).no!, /at least one column/);
  assert.match((await x.plan("j", side, wish({ tables: [] }))).no!, /at least one table/);
});

test("several tables are a folder of files, and compressed they are the same", async () => {
  const x = new Exporter(), { side } = fake(), dir = tmp("owl-export-");
  const csv = await x.plan("j", side, wish({ format: "csv", gzip: true, bom: true }));
  assert.deepEqual([csv.name, csv.files], ["shop", 2]);
  const r = await x.run("j", csv.id, path.join(dir, "shop"), () => {});
  assert.ok("done" in r);
  assert.deepEqual(r.done.tables.map(t => [t.rows, t.file]), [[4, "a_b.csv.gz"], [1, "kid_DROP TABLE x.csv.gz"]]);
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, "shop", "a_b.csv.gz"))).toString(), '\ufeffid,note\n1,"it\'s; a\\b\nnew"\n2,\n3,""\n4,"x,""y"""\n');
  for (const lines of [false, true]) {
    const p = await x.plan("j", side, wish({ format: "json", lines, tables: one })), file = path.join(dir, `${lines}.json`);
    assert.ok("done" in await x.run("j", p.id, file, () => {}));
    const text = fs.readFileSync(file, "utf8"), rows: unknown = lines ? text.trim().split("\n").map(l => JSON.parse(l)) : JSON.parse(text);
    assert.deepEqual(rows, T["a/b"].rows.map(([id, note]) => ({ id: Number(id), note })));
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ["false.json", "shop", "true.json"]);
});

test("stopped or failed, it leaves what was there", async () => {
  const dir = tmp("owl-export-"), file = path.join(dir, "old.sql"), x = new Exporter();
  fs.writeFileSync(file, "old");
  const { side, asked } = fake("PostgreSQL", () => new Promise(r => setTimeout(r, 20)));
  let plan = await x.plan("j", side, wish());
  const r = await x.run("j", plan.id, file, (_t, _n, rows) => { if (rows) x.stop("j"); });
  assert.deepEqual(r, { failed: { error: "Stopped." } });
  assert.ok(asked.some(a => a.what === "halt") && asked.at(-1)!.what === "given");
  plan = await x.plan("j", side, wish());
  const no = await x.run("j", plan.id, path.join(dir, "missing", "x.sql"), () => {});
  assert.ok("failed" in no);
  assert.deepEqual([fs.readdirSync(dir), fs.readFileSync(file, "utf8")], [["old.sql"], "old"]);
  // Another choice was made since.
  const first = plan.id;
  plan = await x.plan("j", side, wish({ drop: true }));
  await assert.rejects(x.run("j", first, file, () => {}), /not what was shown/);
});

test("what was read stays while the choices change", async () => {
  const x = new Exporter(), { side, asked } = fake();
  await x.plan("j", side, wish({ format: "csv" }));
  const n = asked.length;
  await x.plan("j", side, wish({ format: "csv", separator: ";" }));
  assert.equal(asked.length, n);
  x.forget("j");
  await x.plan("j", side, wish({ format: "csv" }));
  assert.ok(asked.length > n);
});

// ---- the result of SQL
function result(capped = false, again = true) {
  const asked: Ask[] = [], all = [["1", "Ann", "00ff"], ["2", null, null], ["3", "Bob", ""], ["4", "Cy", "aa"]];
  let left: (string | null)[][] = [];
  const side: Side = { at: { group: "g", database: "shop", schema: "" }, product: "PostgreSQL", readOnly: true, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    const answer = (): unknown => {
      if (a.what === "kept") return { id: 7, total: 4, capped, again, columns: [{ name: "id", type: "bigint", kind: "number", key: false }, { name: "id", type: "text", kind: "text", key: false }, { name: "file", type: "bytea", kind: "binary", key: false }] };
      if (a.what === "keeps") return all.slice(a.from, a.from + Math.min(a.most ?? 2, 3));
      if (a.what === "again") { left = [...all, ["5", "Di", null]]; return null; }
      if (a.what === "more") return left.splice(0, 2);
      return null;
    };
    return answer() as V;
  } };
  return { side, asked };
}
const mine = (over: Partial<ExportWish> = {}, all = true, into = "") => wish({ tables: [{ name: "query 1", without: [] }], format: "csv", what: "rows", result: { tab: "Q1", sort: { column: 0, desc: false }, all, into }, ...over });

test("a result goes into a file as it is on screen, and is not run again", async () => {
  const x = new Exporter(), { side, asked } = result(), dir = tmp("owl-export-"), file = path.join(dir, "a");
  let plan = await x.plan("j", side, mine());
  assert.deepEqual([plan.no, plan.name, plan.tables[0].rows, plan.tables[0].columns], [undefined, "query 1.csv", 4, ["id", "id_2", "file"]]);
  assert.match(plan.sample, /1 more$/);
  let r = await x.run("j", plan.id, file, () => {});
  assert.ok("done" in r && r.done.tables[0].rows === 4, JSON.stringify(r));
  assert.equal(fs.readFileSync(file, "utf8"), 'id,id_2,file\n1,Ann,\\x00ff\n2,,\n3,Bob,\\x\n4,Cy,\\xaa\n');
  assert.ok(asked.every(a => a.what !== "again") && asked.every(a => a.what !== "keeps" || (a.id === 7 && a.sort?.column === 0)));
  // The second of two with one name can be left out by itself.
  plan = await x.plan("j", side, mine({ format: "json", tables: [{ name: "query 1", without: ["id_2", "file"] }] }));
  r = await x.run("j", plan.id, file, () => {});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
  assert.match((await x.plan("j", side, mine({ format: "sql" }))).no!, /name of the table/);
  plan = await x.plan("j", side, mine({ format: "sql", product: "MySQL" }, true, 'a"b'));
  assert.ok(plan.sample.includes(`INSERT INTO "a""b" ("id", "id_2", "file") OVERRIDING SYSTEM VALUE VALUES\n  (1, 'Ann', decode('00ff', 'hex'))`), plan.sample);
});

test("of a result that was cut short all rows are read again, or it is said that they are not all", async () => {
  const x = new Exporter(), file = path.join(tmp("owl-export-"), "a"), lines = () => fs.readFileSync(file, "utf8").trim().split("\n").length - 1;
  const say = async (capped: boolean, again: boolean, all: boolean) => {
    const { side, asked } = result(capped, again), plan = await x.plan("j", side, mine({}, all));
    assert.ok("done" in await x.run("j", plan.id, file, () => {}));
    return [plan.tables[0].say.find(s => /rows/.test(s))?.slice(0, 22), lines(), asked.some(a => a.what === "again")];
  };
  assert.deepEqual(await say(true, true, true), ["Your SQL is run again ", 5, true]);
  assert.deepEqual(await say(true, true, false), ["Only the first 4 rows ", 4, false]);
  assert.deepEqual(await say(true, false, true), ["Only the first 4 rows ", 4, false]);
  assert.deepEqual(await say(false, true, true), [undefined, 4, false]);
});

test("columns of one name are told apart, also from one that has the number already", () => {
  assert.deepEqual(apart(["a", "a", "A", "a_2", "b"]), ["a", "a_3", "A_4", "a_2", "b"]);
});

// ---- SQL of your own that no tab has run
function typed(more = true) {
  const asked: Ask[] = [], all = [["1", "Ann", "00ff"], ["2", null, null], ["3", "Bob", ""], ["4", "Cy", "aa"]];
  const columns = [{ name: "id", type: "bigint", kind: "number", key: false }, { name: "id", type: "text", kind: "text", key: false }, { name: "file", type: "bytea", kind: "binary", key: false }];
  let left: (string | null)[][] = [];
  const side: Side = { at: { group: "g", database: "shop", schema: "" }, product: "PostgreSQL", readOnly: true, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    const answer = (): unknown => {
      if (a.what === "try") return { columns, rows: all.slice(0, a.rows), more };
      if (a.what === "own") { left = [...all]; return null; }
      if (a.what === "more") return left.splice(0, 2);
      return null;
    };
    return answer() as V;
  } };
  return { side, asked };
}
const typedWish = (over: Partial<ExportWish> = {}, into = "") =>
  wish({ tables: [{ name: "query 1", without: [] }], format: "csv", what: "rows", query: { sql: "SELECT * FROM people", into }, ...over });

test("SQL of your own goes into a file without ever being run here", async () => {
  const x = new Exporter(), { side, asked } = typed(), file = path.join(tmp("owl-export-"), "a");
  const plan = await x.plan("j", side, typedWish());
  // Nothing is known about how many rows there are: it says so, and shows no number.
  assert.deepEqual([plan.no, plan.name, plan.files, plan.tables[0].rows, plan.tables[0].bytes, plan.kept], [undefined, "query 1.csv", 1, null, null, undefined]);
  assert.deepEqual(plan.tables[0].columns, ["id", "id_2", "file"]);
  assert.match(plan.sample, /and all others$/);
  const r = await x.run("j", plan.id, file, () => {});
  assert.ok("done" in r && r.done.tables[0].rows === 4, JSON.stringify(r));
  assert.equal(fs.readFileSync(file, "utf8"), 'id,id_2,file\n1,Ann,\\x00ff\n2,,\n3,Bob,\\x\n4,Cy,\\xaa\n');
  // Read once for the sample, then once for the file. The rows a tab holds are never touched.
  assert.deepEqual(asked.filter(a => a.what === "try").map(a => (a.what === "try" ? a.sql : "")), ["SELECT * FROM people"]);
  assert.ok(asked.some(a => a.what === "own") && asked.every(a => a.what !== "kept" && a.what !== "keeps" && a.what !== "again" && a.what !== "give"));
  assert.equal(asked.at(-1)!.what, "given");
});

test("its columns are read once, and again only when the SQL itself changes", async () => {
  const x = new Exporter(), { side, asked } = typed();
  const tries = () => asked.filter(a => a.what === "try").length;
  await x.plan("j", side, typedWish());
  assert.equal(tries(), 1);
  await x.plan("j", side, typedWish({ format: "json", gzip: true }));
  assert.equal(tries(), 1);
  await x.plan("j", side, typedWish({ query: { sql: "SELECT 1", into: "" } }));
  assert.equal(tries(), 2);
  x.forget("j");
  await x.plan("j", side, typedWish());
  assert.equal(tries(), 3);
});

test("as SQL it only inserts, into a table you name, and makes none", async () => {
  const x = new Exporter(), { side } = typed(), file = path.join(tmp("owl-export-"), "a.sql");
  assert.match((await x.plan("j", side, typedWish({ format: "sql" }))).no!, /name of the table/);
  const plan = await x.plan("j", side, typedWish({ format: "sql" }, "people"));
  assert.equal(plan.no, undefined);
  assert.match(plan.tables[0].say.join("\n"), /The table has to be there already/);
  assert.ok("done" in await x.run("j", plan.id, file, () => {}));
  const text = fs.readFileSync(file, "utf8");
  assert.ok(!/CREATE TABLE|DROP TABLE/.test(text), text);
  assert.ok(text.includes(`INSERT INTO "people" ("id", "id_2", "file") OVERRIDING SYSTEM VALUE VALUES\n(1, 'Ann', decode('00ff', 'hex')),`), text);
  assert.ok(text.trim().endsWith("COMMIT;"));
});

test("without SQL, or without columns, there is nothing to export", async () => {
  const x = new Exporter(), { side, asked } = typed();
  assert.match((await x.plan("j", side, typedWish({ query: { sql: "  ", into: "" } }))).no!, /Type the SQL/);
  assert.equal(asked.length, 0);           // the server is never asked about nothing
  assert.match((await x.plan("j", side, typedWish({ tables: [{ name: "query 1", without: ["id", "id_2", "file"] }] }))).no!, /at least one column/);
  const some = await x.plan("j", side, typedWish({ format: "json", tables: [{ name: "query 1", without: ["id_2", "file"] }] }));
  const file = path.join(tmp("owl-export-"), "a.json");
  assert.ok("done" in await x.run("j", some.id, file, () => {}));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
});
