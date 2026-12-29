import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldsSeen, suggestMongo, type Part } from "../../app/renderer/src/features/mongodb/mongosuggest.ts";
import { fieldsOf } from "../../app/db/mongofields.ts";
import { shownOf } from "../../app/db/mongofind.ts";
import { readValue } from "../../app/db/mongosh.ts";
import type { DocPage } from "../../app/types/db.ts";

const doc = (s: string) => { const x = readValue(s); assert.ok(x.t === "object"); return x.v; };
const sample = [doc(`{ _id: ObjectId("65a1b2c3d4e5f60718293a4b"), price: 5, name: "Lamp", sold: true, made: ISODate("2026-01-01"), address: { city: "Hue", "zip code": "1" }, "first name": "A", "a.b": 1, $x: 2, items: [{ sku: "k", n: 1 }, { sku: 2 }], big: NumberLong(5) }`), doc(`{ price: "5", tags: ["a", "b"] }`)];
const known = fieldsSeen(null, fieldsOf(sample).fields);
// The caret is at the bar. `asked` as with Ctrl+Space, unless something is typed.
const at = (s: string, part: Part = "filter", asked = true) => { const i = s.indexOf("|"); return { s: s.replace("|", ""), r: suggestMongo(s.replace("|", ""), i, part, known, asked) }; };
const labels = (s: string, part?: Part, asked?: boolean) => at(s, part, asked).r?.list.map(x => x.label) || [];
const take = (s: string, label: string, part?: Part) => {
  const { s: text, r } = at(s, part), x = r?.list.find(y => y.label === label);
  assert.ok(r && x, `${label} is not in ${JSON.stringify(r?.list.map(y => y.label))} for ${s}`);
  const caret = r.from + x.insert.length - (x.back || 0), out = text.slice(0, r.from) + x.insert + text.slice(r.to);
  return `${out.slice(0, caret)}|${out.slice(caret)}`;
};

test("fields of a sample: how many have it, types, and values", () => {
  const { fields } = fieldsOf(sample), f = (...path: string[]) => fields.find(x => JSON.stringify(x.path) === JSON.stringify(path))!;
  assert.deepEqual(f("price"), { path: ["price"], n: 2, of: 2, types: [{ t: "int", n: 1 }, { t: "string", n: 1 }], values: ["5", '"5"'] });
  assert.deepEqual([f("name").n, f("name").of, f("address", "city").of, f("items", "sku").n, f("items", "sku").of, f("items", "n").n], [1, 2, 1, 2, 2, 1]);
  assert.deepEqual(f("tags").values, ['"a"', '"b"']);
  assert.ok(f("a.b") && f("$x"));
  const wide = fieldsOf([Array.from({ length: 5000 }, (_, i) => ({ name: `f${i}`, value: { t: "null" as const } }))]);
  assert.deepEqual([wide.fields.length, wide.more], [2000, true]);
});

test("the fields on screen are known too, those in a list by their name", () => {
  const page = { docs: sample.map(v => shownOf({ t: "object", v })) } as DocPage;
  const seen = fieldsSeen(page, []);
  assert.deepEqual(seen.find(f => f.path.join(".") === "items.sku")?.types, ["string", "int"]);
  assert.deepEqual(seen.map(f => f.path.join("/")).sort(), known.map(f => f.path.join("/")).sort());
});

test("a name, in quotes or not, nested, and with what is there already", () => {
  assert.equal(take("{ pri| }", "price"), "{ price: | }");
  assert.equal(take("{ pri|: 5 }", "price"), "{ price|: 5 }");
  assert.equal(take("{ address.ci| }", "address.city"), '{ "address.city": | }');
  assert.equal(take('{ "address.ci|" }', "address.city"), '{ "address.city": | }');
  assert.equal(take("{ 'fir|': 1 }", "first name"), "{ 'first name'|: 1 }");
  assert.equal(take('{ "fir|', "first name"), '{ "first name": |');
  assert.equal(take("{ price: 5, na| }", "name"), "{ price: 5, name: | }");
  assert.equal(take("pri|", "price"), "{ price: | }");
  assert.equal(take("|", "price"), "{ price: | }");
  assert.equal(take("{ $or: [{ na| }] }", "name"), "{ $or: [{ name: | }] }");
  assert.equal(take("{ items: { $elemMatch: { sk| } } }", "sku"), "{ items: { $elemMatch: { sku: | } } }");
});

test("a name that would mean something else goes in so that it finds the field", () => {
  const text = take("{ a.| }", "a.b");
  assert.equal(text, '{ $expr: { $eq: [{ $getField: "a.b" }, |] } }');
  readValue(text.replace("|", "1"));
  assert.match(take("{ | }", "$x"), /\$getField: \{ \$literal: "\$x" \}/);
  assert.ok(!labels("{ | }", "sort").includes("a.b"));
});

test("operators after a field, the ones for its type first", () => {
  assert.deepEqual(labels("{ made: { | } }").slice(0, 5), ["$gt", "$gte", "$lt", "$lte", "$in"]);
  assert.equal(labels("{ name: { | } }")[0], "$regex");
  assert.equal(labels("{ tags: { | } }")[0], "$elemMatch");
  assert.equal(labels('{ "address.city": { | } }')[0], "$regex");
  assert.equal(take("{ price: { $i| } }", "$in"), "{ price: { $in: [|] } }");
  assert.equal(take("{ price: { $g|: 5 } }", "$gt"), "{ price: { $gt|: 5 } }");
  assert.deepEqual(labels("{ $a| }"), ["$and"]);
  assert.equal(take("{ $o| }", "$or"), "{ $or: [{ | }] }");
  assert.ok(labels("{ price: { $not: { | } } }").includes("$gt"));
  for (const s of ["{ | }", "{ price: { | } }", "{ $expr: { | } }", "|"]) for (const no of ["$where", "$function", "$accumulator"]) assert.ok(!labels(s).includes(no));
});

test("a value: what the type needs, and what was seen", () => {
  assert.equal(take("{ _id: | }", 'ObjectId("")'), '{ _id: ObjectId("|") }');
  assert.equal(take("{ made: { $gt: ISO| } }", 'ISODate("")'), '{ made: { $gt: ISODate("|") } }');
  assert.deepEqual(labels("{ sold: t| }"), ["true"]);
  assert.equal(take('{ name: "La|" }', "Lamp"), '{ name: "Lamp"| }');
  assert.equal(take("{ tags: { $in: ['a', '|'] } }", "b"), "{ tags: { $in: ['a', 'b'|] } }");
  assert.deepEqual(labels("{ sold: { $exists: | } }"), ["true", "false"]);
  assert.deepEqual(labels('{ price: { $type: "|" } }').slice(0, 2), ["string", "int"]);
  assert.equal(take("{ price: | }", "{ \u2026 }"), "{ price: { | } }");
  assert.equal(take('{ $expr: { $gt: ["$pr|"] } }', "$price"), '{ $expr: { $gt: ["$price"|] } }');
});

test("in Sort and Fields", () => {
  assert.deepEqual(labels("{ price: | }", "sort"), ["1", "-1"]);
  assert.deepEqual(labels("{ price: | }", "fields"), ["1", "0"]);
  assert.equal(take("{ ma| }", "made", "sort"), "{ made: | }");
  assert.ok(!labels("{ $| }", "sort").length);
  assert.ok(labels("{ tags: { | } }", "fields").includes("$slice"));
});

test("nothing where nothing fits, and nothing by itself before a letter", () => {
  for (const s of ["{ price: 5| }", "{ price: 5 | }", "{ name: /la| }", "{ a: ObjectId(\"|\") }", "{ price: 5 } |", "{ // pri|", "{ a: 'x' | }"]) assert.deepEqual(labels(s), [], s);
  assert.deepEqual(labels("{ | }", "filter", false), []);
  assert.deepEqual(labels("{ p| }", "filter", false)[0], "price");
});

test("half of anything is read without an error", () => {
  const s = '{ $or: [{ "a.b": { $gt: ISODate("2026") } }, { n: /a[/]\\//i, \'x\': [1, "y\\"z"] /* c */ }], b: NumberLong("5") // d\n }';
  for (const part of ["filter", "sort", "fields"] as const) for (let i = 0; i <= s.length; i++) for (const t of [s.slice(0, i), s]) {
    const r = suggestMongo(t, i, part, known, true);
    if (r) assert.ok(r.from <= i && r.to >= i && r.to <= t.length && r.list.length > 0, `${t} at ${i}`);
  }
});
