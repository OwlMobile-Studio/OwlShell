import { test } from "node:test";
import assert from "node:assert/strict";
import { fitOf, held, wheeled } from "../app/renderer/src/features/files/zoom.ts";

test("a picture is fitted by its longer side, and a small one is left as it is", () => {
  const room = { w: 400, h: 300 };
  assert.equal(fitOf({ w: 800, h: 300 }, room), 0.5);
  assert.equal(fitOf({ w: 400, h: 1200 }, room), 0.25);
  assert.equal(fitOf({ w: 16, h: 16 }, room), 1);
  assert.equal(fitOf({ w: 800, h: 600 }, { w: 0, h: 0 }), 1);      // out of sight, nothing to fit
});

test("zoom stays within bounds, and can always get back to fitted", () => {
  assert.equal(held(1000, 0.5), 16);
  assert.equal(held(0.0001, 0.5), 0.05);
  assert.equal(held(0.0001, 0.01), 0.01);
  assert.ok(wheeled(1, -100) > 1 && wheeled(1, 100) < 1);
  assert.ok(Math.abs(wheeled(wheeled(1, -100), 100) - 1) < 1e-9);
});
