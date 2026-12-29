import { test } from "node:test";
import assert from "node:assert/strict";
import { MongoNetworkError, MongoServerError, type Db, type MongoClient } from "mongodb";
import { at, change, clashOf, diff, equal, merged, pack, planOf, put, rebase, sendable, unpack, valueOf } from "../../app/db/docedit.ts";
import { reviewOf, save } from "../../app/db/docsave.ts";
import { writeDoc, type Field } from "../../app/db/bson.ts";
import { shownOf, valueAt } from "../../app/db/mongofind.ts";
import { readValue, writeValue } from "../../app/db/mongosh.ts";
import type { DocNode } from "../../app/types/db.ts";
import { someDoc, someEdit, random } from "../helpers/docs.ts";

const doc = (s: string): Field[] => { const x = readValue(s); assert.ok(x.t === "object"); return x.v; };
const say = (d: Field[]): string => writeValue({ t: "object", v: d });
const plan = (a: string, b: string) => { const p = planOf(doc(a), doc(b)); return "whole" in p ? "whole" : [say(p.set), p.unset, p.guards.map(g => g.join("/"))]; };

test("one value, one field that goes, and one that comes back to its place", () => {
  const was = doc('{ _id: 1, a: 5, b: { c: "x", d: [1, 2] }, e: null }');
  const now = change(was, was, { do: "set", path: ["b", "d", "1"], type: "long", text: " 7 " });
  assert.equal(say(now), '{ _id: 1, a: 5, b: { c: "x", d: [1, NumberLong("7")] }, e: null }');
  const less = change(was, was, { do: "remove", path: ["a"] });
  assert.equal(say(less), '{ _id: 1, b: { c: "x", d: [1, 2] }, e: null }');
  assert.equal(say(change(was, less, { do: "revert", path: ["a"] })), say(was));
  assert.equal(say(change(was, change(was, less, { do: "remove", path: ["b"] }), { do: "revert", path: ["b"] })), '{ _id: 1, b: { c: "x", d: [1, 2] }, e: null }');
  assert.equal(say(change(was, now, { do: "revert", path: ["b"] })), say(was));
  assert.throws(() => change(was, was, { do: "set", path: ["_id"], type: "int", text: "2" }), /_id cannot change/);
  assert.throws(() => change(was, was, { do: "set", path: ["zz", "y"], type: "int", text: "2" }), /not there any more/);
});
test("a value has the type that was chosen, or is refused", () => {
  for (const [t, s, w] of [["int", "5", "5"], ["double", "5", "Double(5)"], ["double", "1e400", null], ["int", "5.5", null], ["int", "3000000000", null], ["long", "9007199254740993", 'NumberLong("9007199254740993")'], ["decimal", "24.50", 'NumberDecimal("24.50")'], ["bool", "TRUE", "true"], ["bool", "x", null], ["string", " 5 ", '" 5 "'], ["string", "", '""'], ["null", "", "null"],
    ["date", "2026-02-30", null], ["date", "2026-02-03", 'ISODate("2026-02-03T00:00:00.000Z")'], ["objectId", "xyz", null], ["int", "", null], ["timestamp", "5", null]] as const)
    if (w === null) assert.throws(() => valueOf(t, s), `${t} ${s}`); else assert.equal(writeValue(valueOf(t, s)), w);
});
test("what is no number says so", () => {
  for (const t of ["int", "long", "double", "decimal"]) for (const s of ["abc", "1,5", "0x10", "1 2", "."]) assert.throws(() => valueOf(t, s), /not a number/, `${t} ${s}`);
  for (const [t, s] of [["double", ".5"], ["double", "-1e3"], ["decimal", "1E+3"], ["double", "NaN"], ["decimal", "-Infinity"]] as const) assert.ok(valueOf(t, s));
});
test("as text: the _id stays, and a new one gets its own", () => {
  const was = doc("{ _id: 1, a: 5 }");
  assert.equal(say(change(was, was, { do: "json", text: "{ a: 6 }" })), "{ _id: 1, a: 6 }");
  assert.throws(() => change(was, was, { do: "json", text: "{ _id: Double(1), a: 6 }" }), /_id cannot change/);
  assert.throws(() => change(was, was, { do: "json", text: "[1]" }), /begins with \{/);
  assert.match(say(change(null, null, { do: "json", text: "{ a: 6 }" })), /^\{ _id: ObjectId\("[0-9a-f]{24}"\), a: 6 \}$/);
  assert.equal(say(change(null, null, { do: "json", text: '{ _id: "x" }' })), '{ _id: "x" }');
  const two: Field[] = [...was, { name: "a", value: { t: "null" } }];
  assert.throws(() => change(two, two, { do: "set", path: ["a"], type: "null", text: "" }), /twice/);
});
test("only what changed is sent, and the whole where that cannot be said", () => {
  assert.deepEqual(plan("{ _id: 1, a: 5, b: { c: 1, d: 2 } }", "{ _id: 1, a: Double(5), b: { c: 1 } }"), ["{ a: Double(5) }", ["b.d"], ["a", "b/d"]]);
  assert.deepEqual(plan("{ _id: 1, l: [{ n: 1 }, { n: 2 }] }", "{ _id: 1, l: [{ n: 1 }, { n: 3 }] }"), ['{ "l.1.n": 3 }', [], ["l"]]);
  assert.deepEqual(plan("{ _id: 1, l: [1, 2] }", "{ _id: 1, l: [2] }"), ["{ l: [2] }", [], ["l"]]);
  assert.deepEqual(plan("{ _id: 1 }", "{ _id: 1, z: 1 }"), ["{ z: 1 }", [], ["z"]]);
  for (const [a, b] of [["{ _id: 1 }", "{ _id: 1, z: 1, y: 1 }"], ["{ _id: 1, a: 1 }", "{ _id: 1, z: 1, a: 1 }"], ["{ _id: 1, a: 1, b: 1 }", "{ _id: 1, b: 1, a: 1 }"], ['{ _id: 1, "a.b": 1 }', '{ _id: 1, "a.b": 2 }'], ["{ _id: 1, $x: 1 }", "{ _id: 1, $x: 2 }"], ['{ _id: 1, "": 1 }', '{ _id: 1, "": 2 }']] as const) assert.equal(plan(a, b), "whole", b);
});
test("somebody else's change is seen where it matters, by type too", () => {
  const was = doc("{ _id: 1, a: 5, b: 1, l: [1, 2] }"), mine = doc("{ _id: 1, a: 6, b: 1, l: [1, 2] }"), clash = (there: string, now: Field[] | null = mine) => clashOf(was, now, doc(there)).map(p => p.join("/"));
  assert.deepEqual(clash("{ _id: 1, a: 5, b: 2, l: [1, 2], z: 1 }"), []);
  assert.deepEqual(clash("{ _id: 1, a: Double(5), b: 1, l: [1, 2] }"), ["a"]);
  assert.deepEqual(clash("{ _id: 1, b: 1, l: [1, 2] }"), ["a"]);
  assert.deepEqual(clash("{ _id: 1, a: 5, b: 2, l: [1, 2] }", null), ["b"]);
  assert.deepEqual(clash("{ _id: 1, b: 1, a: 5, l: [1, 2] }", null), [""]);
  assert.deepEqual(clash("{ _id: 1, a: 5, b: 1, l: [0, 1, 2] }", doc("{ _id: 1, a: 5, b: 1, l: [1, 3] }")), ["l"]);
  assert.equal(say(rebase(was, mine, doc("{ _id: 1, a: 9, b: 2, l: [1, 2] }"))), "{ _id: 1, a: 6, b: 2, l: [1, 2] }");
  assert.equal(say(rebase(doc("{ _id: 1, o: { x: 1, y: 1 } }"), doc("{ _id: 1, o: { x: 2, y: 1 } }"), doc("{ _id: 1 }"))), "{ _id: 1, o: { x: 2, y: 1 } }");
});
test("both are shown in one, and what is different says so", () => {
  const m = merged(doc('{ _id: 1, a: 1, b: 2, o: { x: 1, y: [1, 2] } }'), doc('{ _id: 1, b: "2", o: { x: 1, y: [1, 3, 4] }, n: 1 }'));
  const marks = (x: DocNode, at = ""): string[] => (x.kids || []).flatMap(k => [...(k.value.mark ? [`${at}${k.name} ${k.value.mark}`] : []), ...marks(k.value, `${at}${k.name}/`)]);
  assert.deepEqual(marks(shownOf(m)), ["a gone", "b ch", "o in", "o/y in", "o/y/1 ch", "o/y/2 new", "n new"]);
  assert.ok(m.t === "object");
  assert.equal(writeValue(valueAt(m.v, [3, 1, 2])), "4");
});
test("made-up documents and edits: what is planned gives what was asked, to the byte", () => {
  const r = random(11);
  let sets = 0;
  for (let i = 0; i < 3000; i++) {
    const was = someDoc(r, i), now = someEdit(r, was), p = planOf(was, now);
    assert.deepEqual(unpack(pack(now)), now);
    assert.ok(equal({ t: "object", v: diff(was, now).reduce((d, c) => put(d, c.path, c.to), was) }, { t: "object", v: now }) || "whole" in p);
    if ("set" in p) {
      sets++;
      for (const f of p.set) assert.ok(equal(at(now, f.name.split(".")), f.value));
      for (const n of p.unset) assert.equal(at(now, n.split(".")), undefined);
      assert.deepEqual(clashOf(was, now, was), []);
    }
    // On top of what somebody else made of it: theirs stays where you did nothing.
    const there = someEdit(r, was), on = rebase(was, now, there);
    if (!clashOf(was, now, there).length && "set" in p) for (const c of diff(was, now)) assert.ok(equal(at(on, c.path), c.to), `${say(was)}\n${say(now)}\n${say(there)}`);
    assert.ok(writeDoc(on).length > 0);
  }
  assert.ok(sets > 1000, `${sets}`);
});
test("what the driver would write in another way is not sent", () => {
  assert.throws(() => sendable([{ name: "a", value: { t: "double", v: NaN, bits: "010000000000f87f" } }]), /without changing it/);
  assert.throws(() => sendable([{ name: "a", value: { t: "string", v: "\ufffd", raw: Uint8Array.from([255]) } }]), /without changing it/);
  assert.throws(() => sendable([{ name: "a", value: { t: "undefined" } }]));
});
test("what is shown before saving", () => {
  const p = (s: string) => pack(doc(s)), r = reviewOf({ collection: "my x", changed: [{ key: "k", was: p("{ _id: 1, a: 1, b: 1 }"), now: p("{ _id: 1, a: 2 }") }, { key: "d", was: p("{ _id: 2 }"), now: null }], added: [{ key: "n", now: p("{ _id: 3 }") }] }, true);
  assert.deepEqual(r.review.commands.map(c => c.replace(/\s+/g, " ")), ['db.getCollection("my x").updateOne({ _id: 1 }, { $set: { a: 2 }, $unset: { b: "" } });', 'db.getCollection("my x").deleteOne({ _id: 2 });', 'db.getCollection("my x").insertOne({ _id: 3 });']);
  assert.throws(() => reviewOf({ collection: "x", changed: [], added: [] }, true), /nothing to save/);
});
test("cut off while saving: not known, unless nothing was sent yet", async () => {
  const p = (s: string) => pack(doc(s)), was = "{ _id: 1, a: 1 }", { kept } = reviewOf({ collection: "x", changed: [{ key: "k", was: p(was), now: p("{ _id: 1, a: 2 }") }], added: [{ key: "n", now: p("{ _id: 3 }") }] }, false);
  const words = (e: unknown) => ({ error: e instanceof Error ? e.message : "" }), run = (over: object, atomic = false, session: object = {}) => save({ startSession: () => ({ startTransaction() {}, commitTransaction: async () => {}, abortTransaction: async () => {}, endSession: async () => {}, ...session }) } as unknown as MongoClient,
    { collection: () => ({ find: () => ({ async *[Symbol.asyncIterator]() { yield Buffer.from(writeDoc(doc(was))); }, close: async () => {} }), updateOne: async () => ({ matchedCount: 1 }), insertOne: async () => ({}), ...over }) } as unknown as Db, { ...kept, atomic }, words);
  const cut = async () => { throw new MongoNetworkError("cut"); };
  assert.deepEqual(await run({}), { saved: 2 });
  assert.deepEqual(await run({ updateOne: cut }), { unsure: "cut", done: [] });
  assert.deepEqual(await run({ insertOne: cut }), { unsure: "cut", done: ["k"] });
  assert.deepEqual(await run({ insertOne: async () => { throw new MongoServerError({ message: "no", code: 11000 }); } }), { failed: { error: "no" }, done: ["k"] });
  assert.deepEqual(await run({ find: () => { throw new MongoNetworkError("cut"); } }), { failed: { error: "cut" }, done: [] });
  assert.deepEqual(await run({ insertOne: cut }, true), { failed: { error: "cut" }, done: [] });
  assert.deepEqual(await run({}, true, { commitTransaction: cut }), { unsure: "cut", done: [] });
});
