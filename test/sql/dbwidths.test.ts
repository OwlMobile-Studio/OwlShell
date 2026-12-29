import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_WIDTH, MIN_WIDTH, allSized, cellRoom, clampWidth, rowNumWidth, withWidth } from "../../app/renderer/src/features/sql/dbwidths.ts";

test("a dragged width stays between the two limits, in whole pixels", () => {
  assert.equal(clampWidth(240.4), 240);
  assert.equal(clampWidth(-80), MIN_WIDTH);
  assert.equal(clampWidth(0), MIN_WIDTH);
  assert.equal(clampWidth(99999), MAX_WIDTH);
});

test("a grid lays out by the numbers only when every column has one", () => {
  const cols = [{ name: "id" }, { name: "name" }];
  assert.equal(allSized(cols, null), false);
  assert.equal(allSized(cols, { id: 60 }), false);
  assert.equal(allSized(cols, { id: 60, name: 200 }), true);
  assert.equal(allSized(cols, { id: 60, name: 200, gone: 90 }), true);      // a column of an earlier query
  assert.equal(allSized([], { id: 60 }), false);
});

test("one column changes and the others are left as they were", () => {
  const was = { id: 60, name: 200 };
  assert.deepEqual(withWidth(was, "name", 320), { id: 60, name: 320 });
  assert.deepEqual(was, { id: 60, name: 200 });
  assert.deepEqual(withWidth(was, "name", 10), { id: 60, name: MIN_WIDTH });
});

test("the row numbers are as wide as the last number needs", () => {
  assert.equal(rowNumWidth(0), 48);
  assert.equal(rowNumWidth(500), 48);
  assert.equal(rowNumWidth(12_000), 62);
  assert.equal(rowNumWidth(1_000_000), 78);
});

test("long text gets the room that the other columns leave", () => {
  const id = { name: "id", type: "bigint" }, body = { name: "body", type: "text" };
  assert.equal(cellRoom([id, body], [[2, 5], [3, 32]], 48), "320px");
  assert.equal(cellRoom([id, body], [], 48), "320px");
  assert.equal(cellRoom([id, body], [[2, 5], [3, 400]], 48), "max(320px, calc((100cqw - 8ch - 118px) / 1))");
  assert.equal(cellRoom([id, body, body], [[20, 50, 60]], 48), "max(320px, calc((100cqw - 20ch - 118px) / 2))");
});
