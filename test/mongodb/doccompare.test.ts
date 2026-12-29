import { test } from "node:test";
import assert from "node:assert/strict";
import { BSON } from "mongodb";
import { docParts, todosFor } from "../../app/db/doccompare.ts";
import { DocMatcher, comparePair, type MatchSide } from "../../app/db/docmatchjob.ts";
import type { DocAsk } from "../../app/db/link.ts";
import { GONE, Refusal } from "../../app/db/process.ts";
import type { DocMatchStep, DocShape } from "../../app/types/db.ts";

const pack = (d: object): string => Buffer.from(BSON.serialize(d)).toString("base64");
const shape = (options: object, indexes: object[] = [], kind: DocShape["kind"] = "collection", name = "a"): DocShape => ({ name, kind, options: pack(options), indexes: indexes.map(pack), about: 1 });
const differ = (a: DocShape, b: DocShape): string[] => docParts(a, b).filter(p => !p.same).map(p => `${p.kind} ${p.name}`.trim());
const { Double, Long } = BSON;

test("an index is the same by its fields in their order, and what it is set to", () => {
  const i = (o: object) => shape({}, [{ name: "x", key: { a: 1, b: -1 }, ...o }]);
  assert.deepEqual(differ(i({}), i({ v: 2, unique: false, sparse: false, collation: { locale: "simple" }, "2dsphereIndexVersion": 3 })), []);
  assert.deepEqual(differ(i({}), shape({}, [{ name: "x", key: { b: -1, a: 1 } }])), ["index x"]);
  assert.deepEqual(differ(i({}), shape({}, [{ key: { a: new Double(1), b: Long.fromNumber(-1) }, name: "x" }])), []);
  assert.deepEqual(differ(i({ unique: true }), i({})), ["index x"]);
  assert.deepEqual(differ(i({ expireAfterSeconds: 60 }), i({ expireAfterSeconds: new Double(60) })), []);
  assert.deepEqual(differ(i({ partialFilterExpression: { a: { $gt: 1, $lt: 5 }, b: 1 } }), i({ partialFilterExpression: { b: 1, a: { $lt: 5, $gt: 1 } } })), []);
  assert.deepEqual(differ(i({ partialFilterExpression: { a: { x: 1, y: 2 } } }), i({ partialFilterExpression: { a: { y: 2, x: 1 } } })), ["index x"]);     // a value, where the order counts
  assert.deepEqual(docParts(i({ unique: true }), shape({})), [{ kind: "index", name: "x", here: "{ a: 1, b: -1 }, { unique: true }", there: null, same: false }]);
});
test("rules are the same in any order, but for the values in them", () => {
  const r = (validator: object, o: object = {}) => shape({ validator, ...o }), s = (x: object) => r({ $jsonSchema: x });
  assert.deepEqual(differ(s({ required: ["a", "b"], properties: { a: { bsonType: "int", minimum: 0 }, b: { enum: [1, 2] } } }), s({ properties: { b: { enum: [2, new Double(1)] }, a: { minimum: new Double(0), bsonType: "int" } }, required: ["b", "a"] })), []);
  assert.deepEqual(differ(s({ properties: { a: { enum: [{ x: 1, y: 2 }] } } }), s({ properties: { a: { enum: [{ y: 2, x: 1 }] } } })), ["rules"]);
  assert.deepEqual(differ(r({ a: 1, b: { $gt: 1, $lt: 3 } }), r({ b: { $lt: 3, $gt: 1 }, a: 1 })), []);
  assert.deepEqual(differ(r({ a: 1 }), r({ a: 1 }, { validationAction: "error", validationLevel: "strict" })), []);           // what they are unless said
  assert.deepEqual(differ(r({ a: 1 }), r({ a: 1 }, { validationAction: "warn", validationLevel: "moderate" })), ["rules when one breaks", "rules which are checked"]);
  assert.deepEqual(differ(r({ a: 1 }), shape({})), ["rules"]);
  assert.deepEqual(differ(r({}), shape({})), []);
});
test("options, kinds and views", () => {
  assert.deepEqual(differ(shape({ capped: true, size: 5 }), shape({})), ["option capped", "option size"]);
  assert.deepEqual(differ(shape({ collation: { locale: "vi", strength: 1 } }), shape({ collation: { strength: 1, locale: "vi" } })), []);
  const v = (viewOn: string, pipeline: object[]) => shape({ viewOn, pipeline }, [], "view");
  assert.deepEqual(differ(v("a", [{ $match: { a: 1 } }]), v("a", [{ $match: { a: 1 } }])), []);
  assert.deepEqual(differ(v("a", [{ $match: { a: 1 } }]), v("b", [{ $match: { a: 2 } }])), ["reads", "steps"]);
  assert.deepEqual(docParts(v("a", []), shape({}, [{ name: "x", key: { a: 1 } }])), [{ kind: "kind", name: "", here: "a view", there: "a collection", same: false }]);
});

const steps = (a: DocShape, b: DocShape): string[] => todosFor(a, b).todos.map(t => `${t.step.on ? "+" : "-"} ${t.step.what} ${t.step.name}`.trim());
test("what makes one like the other", () => {
  const a = shape({ validator: { a: 1 }, capped: true }, [{ name: "new", key: { n: 1 } }, { name: "both", key: { b: 1 }, unique: true }, { name: "called", key: { c: 1 } }]);
  const b = shape({}, [{ name: "both", key: { b: 1 } }, { name: "other", key: { c: 1 } }, { name: "old", key: { o: 1 } }]);
  assert.deepEqual(steps(a, b), ["+ rules", "+ add new", "+ change both", "+ change called", "- remove old"]);
  const { todos, cannot } = todosFor(a, b);
  assert.deepEqual(todos[2]!.step.commands, ['db.getCollection("a").dropIndex("both");', 'db.getCollection("a").createIndex({ b: 1 }, { name: "both", unique: true });']);
  // The same one by another name cannot be made beside it.
  assert.deepEqual(todos[3]!.step.commands[0], 'db.getCollection("a").dropIndex("other");');
  assert.deepEqual(cannot.map(c => c.what), ["capped differs, and is set when a collection is made."]);
  assert.deepEqual(steps(b, b), []);
  assert.deepEqual(steps(shape({}), shape({ validator: { a: 1 } })), ["+ rules"]);
  assert.match(todosFor(shape({}), shape({ validator: { a: 1 } })).todos[0]!.step.commands[0]!, /validator: \{ *\}/);
  // Left to itself it would get the collation of the collection.
  assert.match(todosFor(shape({}, [{ name: "n", key: { n: 1 } }]), shape({ collation: { locale: "vi" } })).todos[0]!.step.commands[0]!, /collation: \{ locale: "simple" \}/);
  assert.deepEqual(steps(shape({}, [], "timeseries"), shape({}, [{ name: "x", key: { a: 1 } }])), []);
});

function side(answer: (nth: number) => unknown, plan: Partial<DocMatchStep>[] = [{}, {}, {}]): { side: MatchSide; asked: string[] } {
  const asked: string[] = [];
  return { asked, side: { readOnly: false, ask: async <T>(a: DocAsk): Promise<T> => {
    asked.push(a.what === "matchStep" ? `step ${a.nth}` : a.what);
    return (a.what === "copyShapes" ? a.names.filter(n => n !== "none").map(n => ({ ...shape({}), name: n })) : a.what === "matchPlan" ? { id: 3, steps: plan, cannot: [] } : a.what === "matchStep" ? answer(a.nth) : []) as T;
  } } };
}
const start = async (c: DocMatcher, s: MatchSide, chosen: number[]) => { await c.plan("j", s, s, [{ from: "a", to: "b" }]); return c.run("j", 3, chosen, () => {}); };
test("the steps that were chosen run in their order, and end at the first that fails", async () => {
  const s = side(n => (n === 2 ? { failed: { error: "No." }, back: "again" } : { ok: true }));
  assert.deepEqual(await start(new DocMatcher(), s.side, [2, 0]), { failed: { error: "No." }, done: 1, at: 2, back: "again" });
  assert.deepEqual(s.asked.filter(x => /^step/.test(x)), ["step 0", "step 2"]);
  assert.deepEqual(await start(new DocMatcher(), side(() => ({ ok: true })).side, [0, 1, 2]), { done: 3 });
});
test("a stop ends it before the next step, and a cut is said", async () => {
  const c = new DocMatcher(), s = side(() => { c.stop("j"); return { ok: true }; });
  assert.deepEqual(await start(c, s.side, [0, 1]), { failed: { error: "Stopped." }, done: 1 });
  assert.deepEqual(await start(new DocMatcher(), side(n => { if (n) throw new Refusal(GONE); return { ok: true }; }).side, [0, 1]), { unsure: GONE.error, done: 1 });
});
test("what was not shown, or cannot be done, does not run", async () => {
  const c = new DocMatcher(), s = side(() => ({ ok: true }), [{}, { no: "It cannot." }]);
  for (const x of [[1], [5], []]) await assert.rejects(start(c, s.side, x), /not what was shown/);
  await assert.rejects(c.plan("j", s.side, { ...s.side, readOnly: true }, []), /read-only/);
  await assert.rejects(comparePair(s.side, "none", s.side, "a"), /no collection called none/);
});
