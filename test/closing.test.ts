import { test } from "node:test";
import assert from "node:assert/strict";
import { warning } from "../app/closing.ts";

const asked = (...a: Parameters<typeof warning>) => {
  const w = warning(...a);
  assert.ok(w);
  return { ...w, detail: w.detail ?? "", buttons: w.buttons ?? [], defaultId: w.defaultId ?? -1 };
};

test("no shell open, nothing asked", () => assert.equal(warning([], 0), null));

test("the safe answer is the default, and Escape", () => {
  const w = asked(["npm run dev"], 0);
  assert.equal(w.buttons[w.defaultId], "Keep open");
  assert.equal(w.cancelId, w.defaultId);
  assert.match(w.message, /^1 program is still running/);
  assert.match(w.detail, /npm run dev/);
});

test("a long list is cut short and says so", () => {
  const w = asked(["a", "b", "c", "d", "e", "f", "x".repeat(200)], 0);
  assert.match(w.message, /^7 programs/);
  assert.match(w.detail, /and 2 more$/);
});

test("sandboxed tabs are said to be unknown, not idle", () => {
  assert.match(asked([], 1).message, /end 1 sandboxed tab\?/);
  assert.match(asked(["vim"], 2).detail, /vim\n\n2 sandboxed tabs .* cannot tell/);
});

test("shells at their prompt are asked about as well", () => {
  assert.match(asked([], 0, 1).message, /end 1 shell\?/);
  assert.equal(asked([], 0, 3).detail, "Nothing is running in them.");
  assert.match(asked(["vim"], 0, 2).detail, /vim\n\n2 shells with nothing running/);
  assert.match(asked([], 1, 2).message, /1 sandboxed tab/);
});

test("rows that are not saved are said, and asked about by themselves", () => {
  assert.match(asked([], 0, 0, false, 1).message, /without saving/);
  assert.match(asked([], 0, 0, false, 1).detail, /^1 change to a database is not saved/);
  assert.match(asked(["vim"], 0, 0, true, 3).detail, /3 changes to databases/);
});

test("SQL that is in no file is said, for a window that does not keep it", () => {
  const w = asked([], 0, 0, false, 0, 2, "this window");
  assert.equal(w.message, "Close this window without saving?");
  assert.equal(w.detail, "The SQL of 2 queries is not in a file, and will be lost.");
  assert.match(asked([], 0, 1, false, 1, 1, "this window").detail, /1 change .* lost\.\nThe SQL of 1 query is/);
});
