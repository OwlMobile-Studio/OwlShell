import { test } from "node:test";
import assert from "node:assert/strict";
import { also, brief, canAsk, canFind, columnsOf, orderBy, planText } from "../../app/renderer/src/features/mongodb/docs.ts";
import { beyond, Mistyped, planOf, readQuery, shownOf } from "../../app/db/mongofind.ts";
import { readValue } from "../../app/db/mongosh.ts";
import { isSavedTab, saveTab } from "../../app/renderer/src/features/groups/workspace.ts";
import type { DocNode, DocPage, DocQuery } from "../../app/types/db.ts";
import type { DocTab } from "../../app/types/state.ts";

const node = (s: string): DocNode => shownOf(readValue(s));
const q = (x: Partial<DocQuery> = {}): DocQuery => ({ collection: "c", filter: "", fields: "", sort: "", page: 0, size: 100, ...x });

test("a value on screen asks for the documents that have it, with its type", () => {
  for (const [value, want] of [["5", "{ a: 5 }"], ["5.0", "{ a: Double(5) }"], ["'5'", '{ a: "5" }'], ["null", '{ a: { $type: "null" } }'], ["ISODate('2026-01-01')", '{ a: ISODate("2026-01-01T00:00:00.000Z") }']] as const) {
    assert.equal(also("", ["a"], node(value)), want);
    readQuery(q({ filter: want }), true);
  }
  assert.equal(also("{ b: 1 }", ["a", "x-y"], node("1")), '{ $and: [{ b: 1 }, { "a.x-y": 1 }] }');
  assert.deepEqual([canFind(["a"], node("1")), canFind(["a.b"], node("1")), canFind(["$a"], node("1")), canFind(["a"], node("{}")), canFind([], node("1")), canAsk([""])], [true, false, false, false, false, false]);
});

test("a click on a column goes up, down and back", () => {
  assert.deepEqual(["", "{ a: 1 }", "{ a: -1 }", "{ b: 1 }"].map(s => orderBy(s, "a")), ["{ a: 1 }", "{ a: -1 }", "", "{ a: 1 }"]);
  assert.equal(orderBy("", "a b"), '{ "a b": 1 }');
});

test("the columns are all names of the page, _id first", () => {
  assert.deepEqual(columnsOf({ docs: [node("{ z: 1, _id: 1 }"), node("{ a: 1, z: 2, _id: 2 }")] } as DocPage), ["_id", "z", "a"]);
  assert.deepEqual([brief(node("'5'")), brief(node("[1]")), brief(node("{ a: 1, b: 2 }"))], ['"5"', "[ 1 item ]", "{ 2 fields }"]);
});

test("a very big document comes cut, and says how much there is", () => {
  const d = node(`{ list: [${Array.from({ length: 90 }, (_, i) => i)}], s: "${"x".repeat(900)}" }`);
  assert.deepEqual([d.kids![0]!.value.size, d.kids![0]!.value.kids!.length, d.kids![1]!.value.text.length, d.kids![1]!.value.size, d.kids![1]!.value.cut], [90, 50, 500, 900, true]);
  let left = 0;
  const count = (n: DocNode) => { left++; n.kids?.forEach(k => count(k.value)); };
  count(shownOf(readValue(`[${Array(40).fill(`[${Array(40).fill("[1,2,3]")}]`)}]`)));
  assert.ok(left <= 1500, String(left));
});

test("_id is in every sort, and a page starts after the last one only where that is right", () => {
  const ways = [["", 1], ["{ _id: -1 }", -1], ["{ a: 1 }", 0], ["{ _id: 1, a: 1 }", 1]] as const;
  for (const [sort, way] of ways) assert.equal(readQuery(q({ sort }), true).way, way, sort);
  assert.deepEqual(readQuery(q({ sort: "{ a: 1 }" }), true).sort.map(f => f.name), ["a", "_id"]);
  assert.deepEqual([readQuery(q(), false).way, readQuery(q(), false).sort], [0, []]);
  assert.equal([...beyond(readQuery(q({ filter: "{ a: 1 }" }), true), { t: "int", v: 5 }).keys()][0], "$and");
});

test("what runs code is refused at any depth, in each of the three", () => {
  for (const x of [{ filter: "{ $where: 'x' }" }, { filter: "{ a: { $elemMatch: { $or: [{ $where: 'x' }] } } }" }, { fields: "{ a: { $function: {} } }" }, { fields: "{ a: { $b: { $accumulator: {} } } }" }])
    assert.throws(() => readQuery(q(x), true), (e: unknown) => e instanceof Mistyped && /runs code/.test(e.message));
  assert.throws(() => readQuery(q({ filter: "[1]" }), true), /begins with/);
  assert.throws(() => readQuery(q({ size: 7 }), true), /size/);
});

test("only bounds say that an index helps", () => {
  const f = readQuery(q({ filter: "{ a: 1 }" }), true), plan = (winningPlan: object) => planOf({ queryPlanner: { winningPlan, rejectedPlans: [{ stage: "IXSCAN", indexName: "no", indexBounds: { a: ["[1, 1]"] } }] } }, f);
  assert.deepEqual(plan({ stage: "FETCH", inputStage: { stage: "IXSCAN", indexName: "_id_", indexBounds: { _id: ["[MinKey, MaxKey]"] } } }), { index: null, all: true, sorts: false });
  assert.deepEqual(plan({ queryPlan: { stage: "SORT", inputStage: { stage: "IXSCAN", indexName: "a_1", indexBounds: { a: ["[1, 1]"] } } } }), { index: "a_1", all: false, sorts: true });
  assert.equal(plan({ stage: "EXPRESS_IXSCAN", indexName: "_id_" }).index, "_id_");
  assert.equal(planText({ index: null, all: true, sorts: true }), "No index: reads everything. Sorted without an index.");
});

test("a tab is kept by its name, and never with what was asked", () => {
  const asked = { filter: "{ secret: 1 }", fields: "", sort: "" };
  const s = saveTab({ id: "M1", kind: "docs", name: "users", cwd: "", state: "idle", database: "shop", collection: "users", ...asked, draft: asked, page: 3, size: 100 } as DocTab);
  assert.deepEqual(s, { kind: "docs", name: "users", database: "shop", collection: "users" });
  assert.ok(isSavedTab(s));
  assert.equal(isSavedTab({ kind: "docs", name: "x", database: "shop" }), false);
});
