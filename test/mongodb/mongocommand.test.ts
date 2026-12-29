import { test } from "node:test";
import assert from "node:assert/strict";
import { readFind } from "../../app/db/mongocommand.ts";
import { Mistyped } from "../../app/db/mongofind.ts";
import { isCommand } from "../../app/db/rules.ts";
import { suggestCommand } from "../../app/renderer/src/features/mongodb/mongocommandsuggest.ts";

const of = (s: string) => { const { collection, filter, fields, sort, skip, limit } = readFind(s); return [collection, filter, fields, sort, skip, limit]; };
test("a find, with what comes after it", () => {
  assert.deepEqual(of("db.users.find()"), ["users", "", "", "", 0, null]);
  assert.deepEqual(of("db.users.find({ age: { $gt: 18 } }, { name: 1 }).sort({ name: -1 }).skip(5).limit(10);"), ["users", "{ age: { $gt: 18 } }", "{ name: 1 }", "{ name: -1 }", 5, 10]);
  assert.deepEqual(of("\n// mine\ndb\n  .getCollection('my users')\n  .find({ a: /x\\)/i, b: ObjectId(\"65a1b2c3d4e5f60718293a4b\") })\n  .limit(0)\n  .toArray()\n"), ["my users", "{ a: /x\\)/i, b: ObjectId(\"65a1b2c3d4e5f60718293a4b\") }", "", "", 0, null]);
  assert.deepEqual(of('db["a-b"].find({}, {}).projection({ a: 1 })'.replace(", {}", "")), ["a-b", "", "{ a: 1 }", "", 0, null]);
  assert.deepEqual(of("db.fs.files.findOne({ _id: 1 })"), ["fs.files", "{ _id: 1 }", "", "", 0, 1]);
  assert.deepEqual(of("db.find.find()").slice(0, 1), ["find"]);
});
test("what is not one is refused by its name, and where", () => {
  for (const [s, re, at] of [
    ["db.users.deleteMany({})", /deleteMany changes/, 9], ["db.users.aggregate()", /list of steps/, 9], ["db.users.aggregate({})", /list of steps/, 19], ["db.users.aggregate([{ $a: 1, $b: 2 }])", /Step 1 should be/, 19], ["db.users.aggregate([], { allowDiskUse: true })", /no options/, 23], ["db.users.aggregate([]).limit(5)", /Make it a step/, 23], ["db.users.countDocuments({})", /Count below/, 9], ["db.users.find().count()", /Count below/, 16], ["db.users.find().hint({ a: 1 })", /hint does not/, 16],
    ["db.users.find({}, {}, {})", /nothing more/, 22], ["db.users.find().sort({ a: 1 }).sort({ b: 1 })", /twice/, 31], ["db.users.find().limit(-1)", /whole number/, 22], ["db.users.find().limit('5')", /whole number/, 22], ["db.users.findOne().sort({ a: 1 })", /after findOne/, 19],
    ["db.users.find({ a: foo })", /foo is not a value/, 19], ["db.users.find({ $where: 'x' })", /runs code/, 14], ["db.users.find().sort({ a: 5 })", /1 or -1/, 21], ["db.users.find(5)", /begins with \{/, 14], ["db.users.find({ a: 1 }", /no \) after find/, 22],
    ["db.users.find(); db.users.drop()", /one command/, 17], ["db.users.find() x", /after the end/, 16], ["db.users", /no \( after users/, 8], ["db.find()", /which collection/, 3], ["db.getSiblingDB('x').users.find()", /database is chosen/, 3], ["db.getCollection(x).find()", /in quotes/, 17], ["db.users.find({ a: () => 1 })", /./, undefined],
  ] as const) assert.throws(() => readFind(s), (e: unknown) => { assert.ok(e instanceof Mistyped && e.part === "sql", String(e)); assert.match(e.message, re, s); if (at !== undefined) assert.equal(e.at, at, `${s}: ${e.message}`); return true; });
});
test("which is a command and which is SQL", () => {
  for (const s of ["db.users.find()", "  // x\n db.a", "/* x */db['a']", "db ."]) assert.ok(isCommand(s), s);
  for (const s of ["select * from db.users", "", "db", "dbx.a", "-- db.a"]) assert.ok(!isCommand(s), s);
});

const LIST = [{ name: "users", kind: "collection" }, { name: "fs.files", kind: "collection" }, { name: "fs", kind: "collection" }, { name: "my orders", kind: "collection" }];
const at = (s: string) => { const i = s.indexOf("|"), t = s.replace("|", ""); return { t, r: suggestCommand(t, i, LIST, c => (c === "users" || c === "my orders" ? [{ path: ["name"], types: ["string"], values: ['"La)mp"'] }, { path: ["price"], types: ["int"], values: [] }] : []), true) }; };
const take = (s: string, label: string) => {
  const { t, r } = at(s), x = r?.list.find(y => y.label === label);
  assert.ok(r && x, `${label} is not in ${JSON.stringify(r?.list.map(y => y.label))} for ${s}`);
  const caret = r.from + x.insert.length - (x.back || 0), out = t.slice(0, r.from) + x.insert + t.slice(r.to);
  return `${out.slice(0, caret)}|${out.slice(caret)}`;
};
test("suggestions along the way", () => {
  assert.equal(take("db.|", "users"), "db.users|");
  assert.equal(take("db.us|", "users"), "db.users|");
  assert.equal(take("db.my|", "my orders"), 'db.getCollection("my orders")|');
  assert.equal(take("db.users.|", "find"), "db.users.find(|)");
  assert.equal(take("db.users.fi|({})", "find"), "db.users.find|({})");
  assert.equal(take("db.fs.|", "fs.files"), "db.fs.files|");
  assert.equal(take("db.fs.|", "fs.find"), "db.fs.find(|)");
  assert.equal(take('db.getCollection("my orders").f|', "find"), 'db.getCollection("my orders").find(|)');
  assert.equal(take("db.users.find().so|", "sort"), "db.users.find().sort(|)");
  assert.equal(take("db.users.find(|)", "price"), "db.users.find({ price: | })");
  assert.equal(take("db.users.find({ pri| })", "price"), "db.users.find({ price: | })");
  assert.equal(take("db.users.find({ price: { $g| } })", "$gt"), "db.users.find({ price: { $gt: | } })");
  assert.equal(take('db.users.find({ name: "a)(" }, { na| }).sort({ price: 1 })', "name"), 'db.users.find({ name: "a)(" }, { name: | }).sort({ price: 1 })');
  assert.equal(take('db["my orders"].find({ name: /\\)/ }).sort({ pri| })', "price"), 'db["my orders"].find({ name: /\\)/ }).sort({ price: | })');
  for (const s of ["db.users.find().limit(|)", "db.users.find() |", "db.users.find({}, {}, |)"]) assert.equal(at(s).r, null, s);
});
test("half of a command is read without an error, or with a place in it", () => {
  const s = 'db.getCollection("users").find({ $or: [{ name: "x)" }, { a: /b[/)]/i }] }, { a: 1 }) // c\n .sort({ a: -1 }).skip(5).limit(10);';
  for (let i = 0; i <= s.length; i++) for (const t of [s.slice(0, i), s, `db.${s.slice(i)}`]) {
    try { readFind(t); } catch (e) { assert.ok(e instanceof Mistyped && e.at >= 0 && e.at <= t.length, `${t}: ${e}`); }
    const r = suggestCommand(t, Math.min(i, t.length), LIST, () => [{ path: ["a"], types: ["int"], values: [] }], true);
    if (r) assert.ok(r.from <= Math.min(i, t.length) && r.to >= r.from && r.to <= t.length && r.list.length, `${t} at ${i}`);
  }
});

test("aggregate becomes its steps", () => {
  assert.deepEqual(readFind('db.users.aggregate([{ $match: { a: /x/i } }, { $limit: 5 }, { $out: "b" }]).toArray()').steps, [{ op: "$match", text: "{\n  a: /x/i\n}" }, { op: "$limit", text: "5" }, { op: "$out", text: '"b"' }]);
  assert.deepEqual(readFind("db.users.aggregate([])").steps, []);
});
