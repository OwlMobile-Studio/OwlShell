// Documents in files: what is written, what comes back, and what is said to be lost.
import test from "node:test";
import assert from "node:assert/strict";
import { BSON, type Document } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "../../app/db/bson.ts";
import { cellOf, clash, columnsOf, docOf, extended, fitting, Guess, lostWords, rowOf, simple, Writer, type Column, type Lost } from "../../app/db/docfile.ts";
import { fieldsOf } from "../../app/db/mongofields.ts";
import { readValue } from "../../app/db/mongosh.ts";
import type { DocFormat } from "../../app/types/db.ts";
import { random, someDoc } from "../helpers/docs.ts";

const doc = (s: string): Field[] => { const x = readValue(s); if (x.t !== "object") throw new Error("no document"); return x.v; };
const obj = (v: Field[]): Bson => ({ t: "object", v });
const same = (a: Field[], b: Field[], what = "") => assert.deepEqual(Buffer.from(writeDoc(a)).toString("hex"), Buffer.from(writeDoc(b)).toString("hex"), what);
const EVERY = `{ _id: ObjectId("0123456789abcdef01234567"), "10": 1, "2": Double(2), half: 0.5, neg: Double(-0), nan: NaN, inf: -Infinity, huge: 1e300, wide: Double("12345678901234567890"), long: NumberLong("9223372036854775807"), small: NumberLong(5), dec: NumberDecimal("1.10"),
  at: ISODate("2026-01-31T10:00:00.123Z"), old: ISODate("1900-01-01"), far: ISODate(NumberLong("999999999999999")), s: "é \\" \\n $x", yes: true, no: false, nil: null, u: undefined, bin: BinData(0, "AQI="), odd: BinData(128, "AQI="), id: UUID("00112233-4455-6677-8899-aabbccddeeff"),
  re: /a\\/b/i, ts: Timestamp({ t: 5, i: 1 }), lo: MinKey(), hi: MaxKey(), sym: BSONSymbol("x"), code: Code("f()"), scoped: Code("f()", { a: NumberLong(1) }), ptr: DBPointer("a.b", ObjectId("0123456789abcdef01234567")), list: [1, [Double(2)], { a: {} }], none: [], o: { "": 1, "a.b": 2, $x: 3 } }`;

test("Extended JSON keeps every type, and the order of the names", () => {
  const d = doc(EVERY), lost: Lost = new Map(), text = extended(obj(d), lost);
  assert.equal(lost.size, 0);
  JSON.parse(text);
  same(docOf(text), d);
  for (let i = 0, r = random(7); i < 3000; i++) { const x = someDoc(r, i), t = extended(obj(x), lost); same(docOf(t), x, t); }
  // The driver's own reader takes it for the same, but for what it cannot tell apart.
  const mine = doc(EVERY).filter(f => !/^(10|2|ptr|u|sym|small|long|neg|wide)$/.test(f.name));
  same(readDoc(BSONof(BSON.EJSON.parse(extended(obj(mine), lost), { relaxed: false }) as Document)), mine);
});
const BSONof = (d: Document): Uint8Array => BSON.serialize(d, { ignoreUndefined: false });

test("what others write is read as well, and a wrong word says so", () => {
  const read = (s: string) => docOf(s);
  same(read('{"a":{"$date":{"$numberLong":"5"}},"b":{"$date":5},"c":{"$binary":"AQI=","$type":"00"},"d":{"$regex":"x","$options":"i"},"e":{"$uuid":"00112233-4455-6677-8899-aabbccddeeff"},"f":{"$numberInt":"5"},"g":{"$numberDouble":"NaN"}}'),
    doc('{ a: ISODate(NumberLong(5)), b: ISODate(NumberLong(5)), c: BinData(0, "AQI="), d: /x/i, e: UUID("00112233-4455-6677-8899-aabbccddeeff"), f: 5, g: NaN }'));
  // Whole numbers keep their digits, and one with a point was no whole number.
  same(read('{"a":3000000000,"b":9223372036854775807,"c":5.0,"d":-1,"e":1e3}'), doc('{ a: NumberLong("3000000000"), b: NumberLong("9223372036854775807"), c: Double(5), d: -1, e: Double(1000) }'));
  // A link, and a query that somebody keeps, are only objects.
  same(read('{"a":{"$ref":"x","$id":1},"b":{"$gt":1},"c":{"$oid":"0123456789abcdef01234567","x":1}}'), doc('{ a: { $ref: "x", $id: 1 }, b: { $gt: 1 }, c: { $oid: "0123456789abcdef01234567", x: 1 } }'));
  for (const s of ['{"a":{"$oid":"xyz"}}', '{"a":{"$date":"soon"}}', '{"a":{"$numberLong":"1.5"}}', '{"a":{"$binary":{"base64":"!","subType":"00"}}}', '{"a":{"$numberInt":"3000000000"}}']) assert.throws(() => read(s), /\$\w+ takes/, s);
  assert.throws(() => read('{"a":1e999}'), /too big/);
  const n = { words: 0, rounded: 0 };
  docOf('{"a":{"$oid":"0123456789abcdef01234567"},"b":99999999999999999999}', n);
  assert.deepEqual(n, { words: 1, rounded: 1 });
});

const as = (over: Partial<DocFormat> = {}): DocFormat => ({ format: "csv", lines: false, fields: null, separator: ",", names: true, bom: false, ...over });
test("plain JSON and CSV say what they lose", () => {
  const lost: Lost = new Map(), text = simple(obj(doc(EVERY)), lost);
  const read = JSON.parse(text) as Record<string, unknown>;
  assert.deepEqual([read._id, read.at, read.long, read.small, read.dec, read.id, read.nan, read.re], ["0123456789abcdef01234567", "2026-01-31T10:00:00.123Z", "9223372036854775807", 5, "1.10", "00112233-4455-6677-8899-aabbccddeeff", null, "/a\\/b/i"]);
  assert.match(lostWords(lost).join("\n"), /^Written as text: 3 dates, .*1 ObjectId.*\n5 values that this format does not have/);
  assert.deepEqual(lostWords(new Map(), new Map([["late", 2]])), ["Not in the file, as the first documents did not have them: late."]);
  extended(obj([{ name: "a", value: obj([{ name: "$date", value: { t: "string", v: "x" } }]) }]), lost);
  assert.match(lostWords(new Map([["word", 1]])).join(), /1 field has a name that Extended JSON uses itself/);
});
test("a CSV has a column for each field, and those of an object, but not of a list", () => {
  const docs = [doc('{ _id: 1, name: "a, b", at: { city: "X", geo: { lat: 1.5 } }, tags: ["x", "y"], items: [{ n: 1 }], empty: {} }'), doc('{ _id: 2, name: "", at: null, tags: [], more: NumberLong(5) }')];
  const cols = columnsOf(fieldsOf(docs).fields);
  assert.deepEqual(cols.map(c => c.join(".")), ["_id", "name", "at.city", "at.geo.lat", "tags", "items", "empty", "more"]);
  const w = new Writer(as(), cols, ["_id", "name", "at", "tags", "items", "empty", "more"]), out = w.head() + docs.map(d => w.doc(d)).join("") + w.doc(doc("{ _id: 3, late: 1 }")) + w.tail();
  assert.equal(out, '_id,name,at.city,at.geo.lat,tags,items,empty,more\n1,"a, b",X,1.5,"[""x"",""y""]","[{""n"":1}]",{},\n2,"",,,[],,,5\n3,,,,,,,\n');
  assert.deepEqual([...w.unknown], [["late", 1]]);
  for (const [lines, n, want] of [[false, 0, "[]\n"], [false, 2, '[\n  {"a":1},\n  {"a":1}\n]\n'], [true, 2, '{"a":1}\n{"a":1}\n']] as const) {
    const j = new Writer(as({ format: "json", lines }), [], []);
    assert.equal(j.head() + Array.from({ length: n }, () => j.doc(doc("{ a: 1 }"))).join("") + j.tail(), want);
  }
});

test("a cell of a CSV: what it is, and only when all of the column are that", () => {
  const best = (...v: (string | null)[]) => { const g = new Guess(); v.forEach(x => g.see(x)); return g.best; };
  assert.deepEqual([best("1", "2.5", null), best("1", "x"), best("007"), best("true", "False"), best("2026-01-31", "2026-01-31T10:00:00Z"), best("0123456789abcdef01234567"), best("[1]", '{"a":1}'), best("[1"), best(null), best(""), best("12e5"), best("1", "")],
    ["number", "string", "string", "bool", "date", "objectId", "json", "string", "string", "string", "string", "string"]);
  assert.deepEqual(["5", "3000000000", "2.5", "0.12345678901234567890", "99999999999999999999"].map(s => cellOf(s, "number").t), ["int", "long", "double", "decimal", "decimal"]);
  assert.throws(() => cellOf("x", "number"), /"x" is not a number/);
  assert.throws(() => cellOf("2026-02-31", "date"));
  const col = (name: string, t: Column["as"]): Column => ({ path: name.split("."), as: t });
  same(rowOf(["1", "X", null, "9", "z"], [col("_id", "number"), col("at.city", "string"), col("gone", "string"), col("at.zip", "string"), null]), doc('{ _id: 1, at: { city: "X", zip: "9" } }'));
  assert.throws(() => rowOf(["x"], [col("n", "number")]), /^Error: n: "x" is not a number/);
  assert.match(clash([col("a", "string"), col("a.b", "string")])!, /cannot both be/);
  assert.match(clash([col("a", "string"), null, col("a", "string")])!, /Two columns/);
  assert.equal(clash([col("a.b", "string"), col("a.c", "string"), col("ab", "string")]), null);
});
test("what no server would take is said before it is asked", () => {
  assert.ok(fitting(doc("{ a: 1 }")) > 5);
  assert.throws(() => fitting(docOf('{"a":1,"a":2}')), /field a twice/);
  assert.throws(() => fitting(docOf('{"_id":[1]}')), /_id cannot be/);
  assert.throws(() => fitting([{ name: "a", value: { t: "string", v: "x".repeat(16 * 1024 * 1024) } }]), /16 MB/);
});
