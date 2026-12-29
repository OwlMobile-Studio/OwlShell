import { test } from "node:test";
import assert from "node:assert/strict";
import { fitEdge, readEdge } from "../app/renderer/src/shared/edges.ts";

test("a dragged panel leaves room for what is beside it", () => {
  assert.equal(fitEdge(320.4, 160, 300, 1000), 320);
  assert.equal(fitEdge(-50, 160, 300, 1000), 160);
  assert.equal(fitEdge(5000, 160, 300, 1000), 700);
  assert.equal(fitEdge(400, 160, 300, 350), 160, "too little for both, so it has its least");
});

test("a size from the settings file is a number or nobody's choice", () => {
  assert.equal(readEdge(312.6), 313);
  for (const v of [undefined, null, "300", NaN, Infinity, -20, 0, {}]) assert.equal(readEdge(v), 0);
});
