import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyText, changeOp, newStep, nodeText, readBody } from "../app/renderer/src/features/mongodb/steps.ts";
import { suggestStep } from "../app/renderer/src/features/mongodb/mongostepsuggest.ts";
import { readStep } from "../app/db/mongoagg.ts";
import { MORE, STAGES } from "../app/renderer/src/features/mongodb/steps.ts";
import { shownOf } from "../app/db/mongofind.ts";
import { readValue } from "../app/db/mongosh.ts";

test("steps are kept as text, and what is no such text is none", () => {
  const b = { collection: "a", steps: [{ op: "$match", text: "{ a: 1 }" }, { op: "$limit", text: "5", off: true as const }] };
  assert.deepEqual(readBody(bodyText(b)), b);
  for (const t of ["", "{", "null", "5", "[]", '{"steps":5}', '{"steps":[null,{"op":1}]}']) assert.deepEqual(readBody(t).steps, [], t);
});
test("another thing to do keeps what you typed, and not what it began with", () => {
  assert.equal(changeOp(newStep("$limit"), "$skip").text, "10");
  assert.equal(changeOp(newStep("$match"), "$group").text, newStep("$group").text);
  assert.equal(changeOp({ op: "$match", text: "{ a: 1 }" }, "$project").text, "{ a: 1 }");
});
test("what a new step begins with can be read", () => {
  for (const op of [...Object.keys(STAGES), ...Object.keys(MORE)]) assert.ok(readStep(newStep(op), 0), op);
});
test("a document of a sample as you would type it", () => {
  assert.equal(nodeText(shownOf(readValue('{ _id: 1, "a b": [1, { c: "x" }], d: {}, e: [] }'))), '{\n  _id: 1,\n  "a b": [1, { c: "x" }],\n  d: {},\n  e: []\n}');
  assert.equal(nodeText(shownOf(readValue("[1, 2, 3]"), { left: 9 }, 9, 2)), "[1, 2, \u2026]");
});
test("what a step suggests", () => {
  const known = [{ path: ["price"], types: ["double"], values: [] }, { path: ["maker", "city"], types: ["string"], values: [] }, { path: ["a.b"], types: ["int"], values: [] }], places = [{ name: "users", kind: "collection" }, { name: "low", kind: "view" }];
  const of = (op: string, s: string, asked = true) => (suggestStep(op, s.replace("|", ""), s.indexOf("|"), known, places, asked)?.list || []).map(x => x.label);
  assert.deepEqual(of("$group", '{ _id: "$|" }'), ["$price", "$maker.city"]);
  assert.deepEqual(of("$group", '{ _id: "$pri|" }', false), ["$price"]);
  assert.ok(of("$group", "{ _id: 1, n: { $s| } }").includes("$sum"));
  assert.ok(!of("$group", "{ _id: { $s| } }").includes("$sum"));
  assert.deepEqual(of("$lookup", '{ from: "|" }'), ["users", "low"]);
  assert.deepEqual(of("$lookup", '{ localField: "|" }'), ["price", "maker.city"]);
  assert.deepEqual(of("$lookup", "{ fro| }"), ["from"]);
  assert.deepEqual(of("$lookup", '{ as: "|" }'), []);
  assert.deepEqual(of("$out", '"|"'), ["users"]);
  assert.deepEqual(of("$merge", '{ whenMatched: "|" }'), ["merge", "replace", "keepExisting", "fail"]);
  assert.deepEqual(of("$unwind", '"$|"'), ["$price", "$maker.city"]);
  assert.ok(of("$project", "{ pr| }").includes("price"));
  assert.ok(of("$match", "{ pr| }").includes("price"));
});
