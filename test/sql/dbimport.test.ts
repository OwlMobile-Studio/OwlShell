import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Csv, Letters, encodingOf, firstRows, nilOf, separatorOf } from "../../app/db/csv.ts";
import { Json, told } from "../../app/db/json.ts";
import { Importer, worded } from "../../app/db/import.ts";
import { Seen, asName, classFor, namesFor, tableFor } from "../../app/db/guess.ts";
import { Refusal } from "../../app/db/process.ts";
import type { Side } from "../../app/db/copy.ts";
import type { Ask } from "../../app/db/link.ts";
import type { ImportWish } from "../../app/types/db.ts";
import { rowOf } from "../../app/db/plain.ts";
import { tmp } from "../helpers/tmp.ts";

const TRICKY = 'a,b\r\n1,"x, ""y""\nz"\r\n,""\r\n"NULL",NULL\n\n last,"q"r';
const ROWS = [[1, "a", "b"], [2, "1", 'x, "y"\nz'], [4, null, ""], [5, "NULL", "NULL"], [6, null], [7, " last", "qr"]];
const read = (text: string, size: number, nil = "", sep = ",") => {
  const csv = new Csv(sep, nil), rows = [];
  for (let i = 0; i < text.length; i += size) rows.push(...csv.read(text.slice(i, i + size)));
  return [...rows, ...csv.end()].map(r => [r.line, ...r.cells]);
};

test("a CSV file is read the same however it is cut into parts, and knows its lines", () => {
  for (const size of [1, 2, 3, 7, 1000]) assert.deepEqual(read(TRICKY, size), ROWS, `${size}`);
  assert.deepEqual(read('"NULL",NULL,', 5, "NULL"), [[1, "NULL", null, ""]]);
  assert.deepEqual(read("a;b\r1;2\r", 1, "", ";"), [[1, "a", "b"], [2, "1", "2"]]);
  assert.deepEqual([read("", 1), read("a\n", 1), read('""', 1)], [[], [[1, "a"]], [[1, ""]]]);
  assert.throws(() => read('a\nb,"c\nd', 3), /quote that opens on line 2/);
});

test("the letters of a file are guessed, and one cut in two is whole again", () => {
  const all = (e: "utf8" | "utf16" | "windows", b: Buffer) => { const l = new Letters(e); let s = ""; for (const x of b) s += l.read(Buffer.from([x])); return s + l.end(); };
  const utf8 = Buffer.from("\ufeffé€😀"), utf16 = Buffer.from("\ufeffé€", "utf16le"), windows = Buffer.from([0x80, 0xe9, 0x93]);
  assert.deepEqual([encodingOf(utf8, true), encodingOf(utf8.subarray(0, -1), false), encodingOf(utf8.subarray(0, -1), true), encodingOf(utf16, true), encodingOf(windows, true)], ["utf8", "utf8", "windows", "utf16", "windows"]);
  assert.deepEqual([all("utf8", utf8), all("utf16", utf16), all("windows", windows)], ["é€😀", "é€", "€é“"]);
  assert.throws(() => all("utf8", windows), /not UTF-8/);
  assert.deepEqual(["a;b,c\n1;2\n3;4", "a\tb\n1\t2", "a,b\n1,2", "one\ntwo, three", "a|b\n1|2"].map(t => separatorOf(t, true)), [";", "\t", ",", ",", "|"]);
});

test("how NULL is written is guessed, and a word that is only a word stays", () => {
  assert.deepEqual(["a,\\N\n,b", "a,NULL\nb,c", "a,NULL\n,c", "a,b", 'a,NULL\n"",c'].map(t => nilOf(firstRows(t, true, ",", ""))), ["\\N", "NULL", "", "", "NULL"]);
});

test("a value goes in the words that the server takes", () => {
  assert.deepEqual([worded("", "int", false), worded("", "text", false), worded(null, "text", true), worded("true", "bool", false)], [null, "", null, "true"]);
  assert.deepEqual([worded("TRUE", "bool", true), worded("f", "bool", true), worded("2", "bool", true)], ["1", "0", "2"]);
  assert.deepEqual([worded("3.4028235e+38", "real", true), worded("0.5", "real", true), worded("x", "real", true), worded("1e99", "real", true)], ["3.4028234663852886e+38", "0.5", "x", "1e99"]);
  assert.deepEqual([worded("\\x00ff", "bytes", true), worded("\\xzz", "bytes", true), worded("é", "bytes", true), worded("\\x00ff", "bytes", false)], ["00ff", "5c787a7a", "c3a9", "\\x00ff"]);
  assert.deepEqual(["2026-12-24 17:00:00.25+07", "2026-12-24T10:00:00Z", "2026-12-24 10:00:00.123456+00", "2026-12-24 10:00:00", "2026-01-01 00:15+0530", "soon"].map(v => worded(v, "stamptz", true)),
    ["2026-12-24 10:00:00.25", "2026-12-24 10:00:00", "2026-12-24 10:00:00.123456", "2026-12-24 10:00:00", "2025-12-31 18:45:00", "soon"]);
});

// A table that takes numbers in its first column, each only once.
function table(atomic = true) {
  const asked: Ask[] = [];
  let rows: (string | null)[][] = [], mark: (string | null)[][] = [];
  const col = (name: string, type: string, over = {}) => ({ name, type, nullable: true, default: "", key: false, ...over });
  const side: Side = { at: { group: "g", database: "shop", schema: "public" }, product: "PostgreSQL", readOnly: false, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    const answer = (): unknown => {
      if (a.what === "structure") return { view: false, types: [], methods: [], indexes: [], columns: [col("id", "integer", { nullable: false }), col("full_name", "text"), col("total", "integer", { fixed: "x" })] };
      if (a.what === "facts") return { atomic, bytes: 0, refer: [], links: 0 };
      if (a.what === "also") { if (/^SAVEPOINT/.test(a.sql[0])) mark = [...rows]; else if (/^ROLLBACK/.test(a.sql[0])) rows = [...mark]; return null; }
      if (a.what === "put") {
        for (const r of a.rows) { if (!/^\d+$/.test(r[0] || "")) throw new Refusal({ error: `bad number: ${r[0]}` }); if (rows.some(x => x[0] === r[0])) throw new Refusal({ error: `twice: ${r[0]}` }); rows.push(r); }
        return a.rows.length;
      }
      if (a.what === "undo") { if (atomic) rows = []; return []; }
      return null;
    };
    return answer() as V;
  } };
  return { side, asked, rows: () => rows };
}
const wish = (over: Partial<ImportWish> = {}): ImportWish => ({ to: { group: "g", database: "shop", schema: "public" }, table: "people", fresh: null, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "stop", ...over });
const file = (text: string | Buffer, name = "a.csv") => { const f = path.join(tmp("owl-import-"), name); fs.writeFileSync(f, text); return f; };

test("a file is matched with its table by name, or by place when it has none", async () => {
  const x = new Importer(), { side } = table();
  await x.choose("j", file("Full Name;ID;other\nAnn;1;x\nBob;2;\\N\n"));
  let p = await x.plan("j", side, wish());
  assert.deepEqual([p.no, p.read, p.columns.map(c => c.into)], [undefined, { separator: ";", nil: "\\N", names: true, encoding: "utf8" }, ["full_name", "id", null]]);
  assert.deepEqual(p.columns[2], { name: "other", into: null, sample: ["x", null] });
  assert.match(p.say.join(), /Not imported: other/);
  assert.equal(p.sql, 'INSERT INTO "public"."people" ("full_name", "id") OVERRIDING SYSTEM VALUE VALUES …');
  for (const [map, says] of [[["id", "id", null], /Two columns of the file go to id/], [["full_name", null, null], /id needs a value/], [[null, null, null], /at least one/], [["total", null, null], /at least one/]] as const)
    assert.match((await x.plan("j", side, wish({ map: [...map] }))).no!, says);
  assert.match((await x.plan("j", { ...side, readOnly: true }, wish())).no!, /read-only/);
  await x.choose("j", file("1,Ann\n2,Bob\n"));
  p = await x.plan("j", side, wish());
  assert.deepEqual([p.read.names, p.columns.map(c => [c.name, c.into])], [false, [["column 1", "id"], ["column 2", "full_name"]]]);
  await x.choose("j", file("id,full_name\n1,a\n2,b,c\n"));
  assert.match((await x.plan("j", side, wish())).no!, /Line 3 has 3 values, and the first line has 2/);
  await x.choose("j", file(""));
  assert.match((await x.plan("j", side, wish())).no!, /empty/);
  await assert.rejects(x.choose("j", file("x", "a.sql")), /has SQL in it/);
  await assert.rejects(x.choose("j", file("x", "a.xlsx")), /not a CSV or JSON file/);
});

test("all rows go in, packed or not, and one that does not fit is found by its line", async () => {
  const x = new Importer(), lines = Array.from({ length: 2500 }, (_, i) => `${i + 1},"n\n${i}"`), text = (over: Record<number, string> = {}) => `id,full_name\n${lines.map((l, i) => over[i + 1] ?? l).join("\n")}\n`;
  for (const f of [file(text()), file(zlib.gzipSync(text()), "a.csv.gz")]) {
    const t = table(), told: number[] = [];
    await x.choose("j", f);
    assert.deepEqual(await x.run("j", (await x.plan("j", t.side, wish())).id, n => told.push(n)), { done: { rows: 2500 } });
    assert.deepEqual([t.rows().length, t.rows()[2499], told], [2500, ["2500", "n\n2499"], [0, 1000, 2000, 2500]]);
  }
  // Each row is two lines, below the names.
  for (const [over, line, says] of [[{ 1777: "x,y" }, 2 + 1776 * 2, /bad number: x/], [{ 1777: "1770,y" }, 2 + 1776 * 2, /twice: 1770/], [{ 1777: "3,y" }, 2 + 1776 * 2, /twice: 3/], [{ 1: "x,y" }, 2, /bad number/], [{ 2500: "x,y" }, 2 + 2499 * 2, /bad number/]] as const) {
    const t = table();
    await x.choose("j", file(text(over)));
    const r = await x.run("j", (await x.plan("j", t.side, wish())).id, () => {});
    assert.ok("failed" in r && r.failed.line === line && says.test(r.failed.error) && r.partly === undefined, JSON.stringify([r, line]));
    assert.equal(t.rows().length, 0);
  }
  const t = table(false);
  await x.choose("j", file(text({ 1777: "x,y" })));
  const r = await x.run("j", (await x.plan("j", t.side, wish())).id, () => {});
  assert.ok("failed" in r && r.partly && r.failed.line === undefined, JSON.stringify(r));
  assert.ok(t.asked.every(a => a.what !== "also"));
});

test("stopped it takes everything back, and a file that changed is not read", async () => {
  const x = new Importer(), t = table(), f = file(`id,full_name\n${Array.from({ length: 5000 }, (_, i) => `${i},a`).join("\n")}`);
  await x.choose("j", f);
  let p = await x.plan("j", t.side, wish());
  assert.deepEqual(await x.run("j", p.id, n => { if (n) x.stop("j"); }), { failed: { error: "Stopped." } });
  assert.ok(t.asked.some(a => a.what === "halt") && t.asked.at(-1)!.what === "undo" && !t.rows().length);
  p = await x.plan("j", t.side, wish());
  await assert.rejects(x.run("j", p.id - 1, () => {}), /not what was shown/);
  fs.appendFileSync(f, "\n9999,b");
  await assert.rejects(x.run("j", p.id, () => {}), /has changed/);
  x.forget("j");
  await assert.rejects(x.plan("j", t.side, wish()), /Choose a file/);
});

test("rows of a JSON file are read the same however it is cut, with every digit", () => {
  const rows = `{"id": 12345678901234567890.10, "a\\"b": "x\\n}é", "n" : null, "o": {"k": [1, "]"]}, "l": [ ]}`, two = `{"id":2,"b":true}`;
  const want = [[["id", "12345678901234567890.10"], ['a"b', '"x\\n}é"'], ["n", "null"], ["o", '{"k": [1, "]"]}'], ["l", "[ ]"]], [["id", "2"], ["b", "true"]], []];
  for (const text of [`[${rows},\n ${two} , {}]\n`, `${rows}\n${two}\r\n{}`, ` ${rows}${two}{ }`]) for (const size of [1, 2, 7, 1000]) {
    const j = new Json(), out = [];
    for (let i = 0; i < text.length; i += size) out.push(...j.read(text.slice(i, i + size)));
    j.end();
    assert.deepEqual(out.map(r => [...r]), want, `${size}`);
  }
  const all = (t: string) => { const j = new Json(), r = j.read(t); j.end(); return r.length; };
  assert.deepEqual([all("[]"), all(""), all(" [ ] ")], [0, 0, 0]);
  for (const [t, says] of [['[{"a":1}', /cut short/], ['[{"a":1},', /cut short/], ['{"a":"', /cut short/], ['[{"a":1} {"a":2}]', /no comma after row 1/], ['[{"a":1},]', /Row 2 .*not an object/], ["[1]", /Row 1 .*not an object/], ['{"a":1}{a:2}', /Row 2 .*not right/], ['[{"a":1}] x', /goes on/]] as const) assert.throws(() => all(t), says, t);
});

test("a value of JSON goes into its column by the kind of that", () => {
  assert.deepEqual([told('"a\\u00e9"', "text"), told("1.50", "number"), told("null", "json"), told('{"a": 1.0}', "text"), told('[1, "x"]', "json"), told('"x"', "json"), told('"{\\"a\\": 1}"', "json"), told('"[x"', "json")],
    ["aé", "1.50", null, '{"a": 1.0}', '[1, "x"]', '"x"', '{"a": 1}', '"[x"']);
  assert.equal(told('[1, [null, "a\\"b,\\\\"], {"k": "v"}, true]', "array"), '{1,{NULL,"a\\"b,\\\\"},"{\\"k\\": \\"v\\"}",true}');
  assert.equal(told('"{1,2}"', "array"), "{1,2}");
  assert.deepEqual([worded("true", "bit", true), worded("5", "bit", true)], ["1", "5"]);
});

test("a JSON file goes into a table, and a row that does not fit is named by its number", async () => {
  const x = new Importer(), t = table(), make = (bad = 0) => Array.from({ length: 2500 }, (_, i) => `{"id":${i + 1 === bad ? '"x"' : i + 1},"extra":[1]${i % 2 ? `,"Full Name":"n${i}"` : ""}}`);
  for (const f of [file(`[${make().join(",")}]`, "a.json"), file(zlib.gzipSync(make().join("\n")), "a.jsonl.gz"), file(Buffer.from(`\ufeff[${make().join(",")}]`, "utf16le"), "a.json"), file(`\ufeff${make().join("\n")}`, "a.txt")]) {
    const s = table();
    await x.choose("j", f);
    const p = await x.plan("j", s.side, wish());
    assert.deepEqual([p.no, p.json, p.columns.map(c => [c.name, c.into, c.sample])], [undefined, { rows: 2500 }, [["id", "id", ["1", "2", "3"]], ["extra", null, ["[1]", "[1]", "[1]"]], ["Full Name", "full_name", [null, "n1", null]]]]);
    assert.match(p.say.join(), /Not in every row, and NULL where it is missing: Full Name\./);
    assert.deepEqual(await x.run("j", p.id, () => {}), { done: { rows: 2500 } });
    assert.deepEqual([s.rows().length, s.rows()[0], s.rows()[2499]], [2500, ["1", null], ["2500", "n2499"]]);
  }
  await x.choose("j", file(`[${make(1777).join(",")}]`, "a.json"));
  const r = await x.run("j", (await x.plan("j", t.side, wish())).id, () => {});
  assert.ok("failed" in r && r.failed.line === 1777 && !t.rows().length, JSON.stringify(r));
  for (const [text, says] of [["[]", /no rows/], ["[{}]", /empty/]] as const) { await x.choose("j", file(text, "a.json")); assert.match((await x.plan("j", t.side, wish())).no!, says); }
  for (const [b, says] of [[Buffer.from([0x7b, 0xff, 0x7d]), /not UTF-8/], ['{"a":1', /cut short/]] as const) { await x.choose("j", file(b as string, "a.json")); await assert.rejects(x.plan("j", t.side, wish()), says); }
  // Read once for all that is asked of it, and no further when the dialog is closed.
  await x.choose("j", file(make().join("\n"), "a.json"));
  const [a, b] = await Promise.all([x.plan("j", t.side, wish()), x.plan("j", t.side, wish())]);
  assert.deepEqual([a.json, b.json], [{ rows: 2500 }, { rows: 2500 }]);
  await x.choose("j", file(make().join("\n"), "a.json"));
  const late = x.plan("j", t.side, wish());
  x.forget("j");
  await assert.rejects(late, /Stopped/);
});

test("a key that is there already: stop, skip or update", async () => {
  const x = new Importer(), col = (name: string, type: string, over = {}) => ({ name, type, nullable: true, default: "", key: false, ...over });
  const side = (product: Side["product"], columns: object[], indexes: object[] = []): Side => ({ at: wish().to, product, readOnly: false, ask: async <V>(a: Ask) => (a.what === "structure" ? { view: false, columns, indexes } : { atomic: true }) as V });
  const id = col("id", "bigint", { key: true, auto: true }), email = [{ name: "e", shown: "email", unique: true, key: false }];
  await x.choose("j", file("id,email,v\n1,a,2\n"));
  const sql = async (s: Side, over: Partial<ImportWish>) => { const p = await x.plan("j", s, wish(over)); return p.no || p.sql.replace(/^.*VALUES …/, ""); };
  const pg = side("PostgreSQL", [id, col("email", "text"), col("v", "int")], email), my = side("MySQL", [id, col("email", "text"), col("v", "int")], email);
  assert.deepEqual([await sql(pg, {}), await sql(pg, { there: "skip" }), await sql(pg, { there: "update" })], ["", ' ON CONFLICT ("id") DO NOTHING', ' ON CONFLICT ("id") DO UPDATE SET "email" = EXCLUDED."email", "v" = EXCLUDED."v"']);
  assert.equal(await sql(my, { there: "skip" }), " ON DUPLICATE KEY UPDATE `id` = IF(`id` <=> VALUES(`id`), `id`, 'a row with another key')");
  assert.equal(await sql(side("MariaDB", [id, col("email", "varchar(9)", { key: true }), col("v", "int")]), { there: "update" }), " ON DUPLICATE KEY UPDATE `email` = IF(`id` <=> VALUES(`id`) AND `email` <=> VALUES(`email`), `email`, NULL), `v` = VALUES(`v`)");
  assert.match((await x.plan("j", my, wish({ there: "skip" }))).say.join(), /still stops it: email\..*same id twice, the first/);
  assert.match(await sql(pg, { there: "skip", map: [null, "email", "v"] }), /has to go to id, the primary key/);
  assert.match(await sql(pg, { there: "update", map: ["id", null, null] }), /nothing to update/);
  assert.match(await sql(side("MySQL", [col("id", "int")]), { there: "skip" }), /no primary key/);
});

// ---- a new table
test("a column gets the type that all of its values fit in, and nothing is lost by it", () => {
  const type = (values: (string | null)[], to: Side["product"] = "PostgreSQL", json = false, key = false, types = ["uuid"]) => { const s = new Seen(json, false); values.forEach(v => s.add(v)); return s.type(to, key, types); };
  for (const [values, pg, my] of [
    [["1", "-20", null, ""], "bigint", "bigint"], [["007", "1"], "text", "longtext"], [["+84912345678"], "text", "longtext"], [["9223372036854775807"], "bigint", "bigint"], [["9223372036854775808", "1"], "numeric", "decimal(19,0)"],
    [["1", "2.50", "-13.125"], "numeric", "decimal(15,3)"], [[`0.${"1".repeat(31)}`], "numeric", "longtext"], [["1.5e10", "2", "1e-07"], "double precision", "double"], [["12E4", "3E10"], "text", "longtext"], [["1.5e10", "12345678901234567890"], "text", "longtext"], [["1e+999"], "text", "longtext"],
    [["true", "FALSE"], "boolean", "tinyint(1)"], [["true", "1"], "text", "longtext"], [["t", "f"], "text", "longtext"],
    [["2024-02-29"], "date", "date"], [["2025-02-29"], "text", "longtext"], [["2024-01-01", "2024-01-01 10:00"], "timestamp without time zone", "datetime(6)"], [["2024-01-01T10:00:00Z", "2024-01-01 10:00:00.5+07"], "timestamp with time zone", "datetime(6)"],
    [["2024-01-01T10:00:00Z", "2024-01-01 10:00:00"], "text", "longtext"], [["2024-01-01 10:00:00.1234567"], "text", "longtext"], [["10:20:30", "00:00:00.5"], "time without time zone", "time(6)"], [["25:00:00"], "text", "longtext"],
    [["a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"], "uuid", "char(36)"], [["A0EEBC99-9c0b-4ef8-bb6d-6bb9bd380a11"], "text", "longtext"], [['{"a": 1}', "[]"], "jsonb", "json"], [["{a}"], "text", "longtext"], [['{"a":"\\u0000"}'], "text", "longtext"], [["\\x00ff", "\\x"], "bytea", "longblob"], [[null, ""], "text", "longtext"],
  ] as [(string | null)[], string, string][]) assert.deepEqual([type(values), type(values, "MySQL")], [pg, my], JSON.stringify(values));
  assert.deepEqual([type(["a"], "MySQL", false, true), type(["a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"], "MariaDB"), type(["a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"], "MariaDB", false, false, [])], ["varchar(255)", "uuid", "varchar(36)"]);
  // JSON says itself what is a number.
  for (const [values, pg] of [[["1", "null"], "bigint"], [['"1"'], "text"], [["1", '"x"'], "text"], [["1e5", "1"], "double precision"], [["true"], "boolean"], [['"2024-01-01"'], "date"], [["[1]", '"x"', "2"], "jsonb"], [['"{}"'], "text"]] as [string[], string][]) assert.equal(type(values, "PostgreSQL", true), pg, JSON.stringify(values));
  assert.deepEqual(["int4", "VARCHAR(20)", "timestamptz(3)", "float8", "decimal(9, 2)", "text[]", "bool", "mood"].map(t => classFor(t, "PostgreSQL")), ["int", "text", "stamptz", "double", "number", "array", "bool", "other"]);
  assert.deepEqual(["INTEGER unsigned", "boolean", "numeric(9,2)", "real", "nvarchar(9)"].map(t => classFor(t, "MariaDB")), ["int", "bool", "number", "double", "text"]);
});

test("names from a file need no quotes in SQL, and none comes twice", () => {
  assert.deepEqual(["Full Name", "createdAt", "ID", " Th\u00e0nh ph\u1ed1 ", "a--b", "%"].map(asName), ["full_name", "created_at", "id", "th\u00e0nh_ph\u1ed1", "a_b", ""]);
  assert.deepEqual(namesFor(["a", "A", null, "a_2", "xmin"]), ["a", "a_2", "column_3", "a_2_2", "xmin_1"]);
  assert.deepEqual(["price list.csv", "Orders.JSON.gz", "2024.01.csv", "\u2014.csv"].map(tableFor), ["price_list", "orders", "2024_01", "imported"]);
});

function server(product: Side["product"] = "PostgreSQL") {
  const asked: Ask[] = [];
  const side: Side = { at: wish().to, product, readOnly: false, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    if (a.what === "put" && a.rows.some(r => r[0] === "bad")) throw new Refusal({ error: "bad" });
    return (a.what === "objects" ? [{ kind: "view", name: "taken" }] : a.what === "blank" ? { types: ["text"], keys: [] } : a.what === "put" ? a.rows.length : a.what === "undo" ? [] : null) as V;
  } };
  return { side, asked };
}
const fresh = (over: Partial<NonNullable<ImportWish["fresh"]>> = {}, more: Partial<ImportWish> = {}) => wish({ table: null, fresh: { columns: null, key: "guess", ...over }, ...more });

test("a new table is made of what is in the file, and of what was changed", async () => {
  const x = new Importer(), { side, asked } = server(), own = (over: object = {}) => ({ name: null, type: null, out: false, ...over });
  // Its last row is far behind the first megabyte.
  await x.choose("j", file(`ID,Full Name,Zip,Sum\n${Array.from({ length: 60000 }, (_, i) => `${i + 1},some name ${i},1000,1`).join("\n")}\n60001,x,0123,1.5\n`, "Price List.csv"));
  let p = await x.plan("j", side, fresh());
  assert.deepEqual([p.no, p.into, p.fresh!.key, p.fresh!.rows, p.keys], [undefined, "price_list", 0, 60001, []]);
  assert.equal(p.sql, `CREATE TABLE "public"."price_list" (\n  "id" bigint NOT NULL,\n  "full_name" text,\n  "zip" text,\n  "sum" numeric,\n  PRIMARY KEY ("id")\n);\n\nINSERT INTO "public"."price_list" ("id", "full_name", "zip", "sum") OVERRIDING SYSTEM VALUE VALUES \u2026`);
  p = await x.plan("j", side, fresh({ columns: [own({ out: true }), own({ name: "who", type: "varchar(50)" }), own(), own()] }, { table: "Mine" }));
  assert.match(p.sql, /^CREATE TABLE "public"."Mine" \(\n  "who" varchar\(50\),\n  "zip" text,\n  "sum" numeric\n\);/);
  assert.match(p.say.join(), /Not imported: ID\..*Without a primary key/);
  const four = (i: number, over: object) => ({ columns: [0, 1, 2, 3].map(k => own(k === i ? over : {})) });
  for (const [w, says] of [[fresh({}, { table: "taken" }), /already a view called taken/], [fresh({}, { table: " " }), /table a name/], [fresh(four(1, { name: "id" })), /Two columns are called id/], [fresh(four(1, { name: "" })), /Column 2 needs a name/], [fresh(four(1, { type: "" })), /full_name needs a type/],
    [fresh(four(1, { type: "text); DROP TABLE x" })), /cannot have/], [fresh(four(1, { name: "\u00e9".repeat(32) })), /too long/], [fresh({ columns: Array(4).fill(own({ out: true })) }), /at least one column/]] as const) { const r = await x.plan("j", side, w); assert.match(r.no || "", says); assert.equal(r.sql, ""); assert.equal(r.columns.length, 4); }
  p = await x.plan("j", side, fresh());
  asked.length = 0;
  assert.deepEqual(await x.run("j", p.id, () => {}), { done: { rows: 60001 } });
  const took = asked.find(a => a.what === "take");
  assert.ok(took?.what === "take" && took.steps[0].undo === 'DROP TABLE "public"."price_list"' && p.sql.startsWith(took.steps[0].sql));
});

test("the key of a new table is one that tells every row apart", async () => {
  const x = new Importer(), { side } = server(), my = server("MySQL").side;
  const keyOf = async (text: string, want: "guess" | number = "guess", s = side) => { await x.choose("j", file(text)); const p = await x.plan("j", s, fresh({ key: want })); return p.no || p.fresh!.key; };
  assert.deepEqual([await keyOf("id,v\n1,a\n2,b\n"), await keyOf("id,v\n1,a\n1,b\n"), await keyOf("id,v\n1,a\n,b\n"), await keyOf("v,w\na,1\n"), await keyOf("id,v\n1.0,a\n1.00,b\n")], [0, null, null, null, null]);
  assert.match(String(await keyOf("id,v\n1,2\n2,\n", 1)), /v is empty in 1 row,/);
  await x.choose("j", file("id,v\nab,2\nac,3\n"));
  const p = await x.plan("j", my, fresh());
  assert.match(p.sql, /`id` varchar\(255\) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,\n  `v` bigint,[^;]*\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;/);
});

test("a file without names, a JSON file, and one that is wrong further on, for a new table", async () => {
  const x = new Importer(), { side } = server();
  await x.choose("j", file("1,Ann\n2,Bob\n"));
  let p = await x.plan("j", side, fresh());
  assert.deepEqual([p.read.names, p.fresh!.columns.map(c => c.name)], [false, ["column_1", "column_2"]]);
  await x.choose("j", file("name,city\nAnn,Rome\n"));
  assert.equal((await x.plan("j", side, fresh())).read.names, true);
  await x.choose("j", file('[{"id":1,"at":"2024-01-01","tags":["a"]},{"id":2,"n":1.5,"at":""}]', "x.json"));
  p = await x.plan("j", side, fresh());
  assert.deepEqual([p.fresh!.columns.map(c => c.type), p.fresh!.key, p.fresh!.rows], [["bigint", "date", "jsonb", "numeric"], 0, 2]);
  assert.match(p.say.join(), /An empty text becomes NULL in at\./);
  await x.choose("j", file(`a,b\n${"some words,1\n".repeat(100000)}1,2,3\n`));
  p = await x.plan("j", side, fresh());
  assert.match(p.no!, /Line 100002 has 3 values/);
  assert.equal(p.columns.length, 2);
});

test("a new table that could not be taken away is said", async () => {
  const x = new Importer(), { side } = server("MariaDB"), ask = side.ask;
  side.ask = <V>(a: Ask): Promise<V> => (a.what === "undo" ? Promise.reject(new Error("gone")) : ask<V>(a));
  await x.choose("j", file("v\nok\nbad\n"));
  const p = await x.plan("j", side, fresh());
  assert.deepEqual(await x.run("j", p.id, () => {}), { failed: { error: "bad", line: 3 }, left: ["DROP TABLE `shop`.`a`".replace("shop", "public")] });
});

// ---- rows that do not fit
// Takes a number that it does not have, and says what is wrong with what.
function picky() {
  const t = table(), ask = t.side.ask;
  t.side.ask = <V>(a: Ask): Promise<V> => ask<V>(a).catch(err => { if (a.what === "put" && err instanceof Refusal && !a.rows.some(r => r[0] === "lock")) err.said.row = "bad"; throw err; });
  return t;
}
test("rows that do not fit are left out, counted, listed and saved as they were", async () => {
  const x = new Importer(), t = picky(), bad = new Map([[2, 'x,"a, ""b"""'], [700, "5,again"], [1500, "1500,a,b"], [2500, ",\\N"]]);
  const f = file(`id,full_name\n${Array.from({ length: 2500 }, (_, i) => bad.get(i + 1) ?? `${i + 1},n`).join("\n")}\n`), out: number[] = [];
  await x.choose("j", f);
  const p = await x.plan("j", t.side, wish({ bad: "skip" }));
  assert.match(p.say.join(), /Line 1501 has 3 values.*left out/);
  assert.match((await x.plan("j", t.side, wish())).no!, /Line 1501 has 3 values/);
  const r = await x.run("j", (await x.plan("j", t.side, wish({ bad: "skip" }))).id, (_n, _p, o) => out.push(o));
  assert.ok("done" in r, JSON.stringify(r));
  assert.deepEqual([r.done.rows, r.done.out!.count, r.done.out!.first.map(o => o.line), out], [2496, 4, [3, 701, 1501, 2501], [0, 2, 3, 4]]);
  assert.deepEqual([r.done.out!.first[1].why, r.done.out!.first[2].why, t.rows().length], ["twice: 5", "It has 3 values, and the first line has 2.", 2496]);
  assert.equal(x.outName("j"), "a_left_out.csv");
  const to = path.join(tmp("owl-import-"), "out.csv");
  await x.saveOut("j", to);
  assert.equal(fs.readFileSync(to, "utf8"), `id,full_name\n${[...bad.values()].join("\n")}\n`);
  assert.deepEqual(fs.readdirSync(path.dirname(to)), ["out.csv"]);
  await assert.rejects(x.saveOut("j", f), /Choose another name/);
  fs.appendFileSync(f, "\n");
  await assert.rejects(x.saveOut("j", to), /has changed/);
  x.forget("j");
  await assert.rejects(x.saveOut("j", to), /no rows that were left out/);
});

test("rows of a JSON file are saved with every digit, and without what they lacked", async () => {
  const x = new Importer(), t = picky(), odd = ['{"id": 1.50, "Full Name": "\\u00e9", "more": [1, {"a": 2.0}]}', '{"id": null}'];
  await x.choose("j", file(`[{"id": 1}, ${odd.join(", ")}, {"id": 2}]`, "a.json"));
  const r = await x.run("j", (await x.plan("j", t.side, wish({ bad: "skip" }))).id, () => {});
  assert.ok("done" in r && r.done.rows === 2 && r.done.out!.count === 2, JSON.stringify(r));
  const to = path.join(tmp("owl-import-"), "out.json");
  await x.saveOut("j", to);
  assert.equal(fs.readFileSync(to, "utf8"), `[\n${odd.join(",\n")}\n]\n`);
});

test("what is wrong with more than a row stops all of it, also when rows may be left out", async () => {
  const x = new Importer();
  for (const [text, says] of [["id,full_name\n1,a\nlock,b\n3,c\n", /^bad number: lock$/], ["id,full_name\nx,a\ny,b\n", /^None of the rows fits\. Line 2: bad number: x$/]] as const) {
    const t = picky();
    await x.choose("j", file(text));
    const r = await x.run("j", (await x.plan("j", t.side, wish({ bad: "skip" }))).id, () => {});
    assert.ok("failed" in r && says.test(r.failed.error) && !t.rows().length, JSON.stringify(r));
  }
  const my = (errno: number, sqlState: string) => rowOf({ errno, sqlState, code: "UNKNOWN" });
  assert.deepEqual([my(1366, "HY000"), my(1062, "23000"), my(3819, "HY000"), my(1452, "23000"), my(1205, "HY000"), my(1213, "40001"), my(1114, "HY000"), my(1317, "70100"), my(45009, "08S01")], ["bad", "bad", "bad", "link", undefined, undefined, undefined, undefined, undefined]);
  assert.deepEqual(["22P02", "23505", "23503", "P0001", "40P01", "55P03", "53100", "57014", "ECONNRESET", "42501"].map(code => rowOf({ code })), ["bad", "bad", "link", "bad", undefined, undefined, undefined, undefined, undefined, undefined]);
});
