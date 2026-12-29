import { test } from "node:test";
import assert from "node:assert/strict";
import { ageOf, blocked, bytesOf, exampleRule, secondsOf, traits, wordy } from "../../app/renderer/src/features/mongodb/docmade.ts";
import { readValue } from "../../app/db/mongosh.ts";

test("how long documents stay, in the largest unit that is whole", () => {
  assert.deepEqual([0, 1, 90, 7200, 86400, 2592000].map(ageOf), ["at that time", "after 1 second", "after 90 seconds", "after 2 hours", "after 1 day", "after 30 days"]);
  assert.deepEqual([secondsOf("", "day"), secondsOf("30", "day"), secondsOf(0, "hour"), secondsOf("1.5", "minute")], [null, 2592000, 0, 90]);
  assert.deepEqual([bytesOf(100), bytesOf(5e6), bytesOf(3 * 1024 ** 3)], ["1 KB", "4.8 MB", "3 GB"]);
});
test("what has to be read before it runs", () => {
  const p = { id: 1, command: "" };
  assert.deepEqual([wordy(p), wordy({ ...p, goes: 0, doubles: { count: 0, some: [] } }), wordy({ ...p, goes: 1 }), wordy({ ...p, goes: null }), wordy({ ...p, doubles: null })], [false, false, true, true, true]);
  assert.deepEqual([blocked(null), blocked({ ...p, doubles: null }), blocked({ ...p, doubles: { count: 2, some: [] } })], [false, false, true]);
  assert.deepEqual(traits({ name: "a", keys: "", unique: true, sparse: false, hidden: true, expires: 60, partial: null, used: null, bytes: null }), ["unique", "documents go after 1 minute", "hidden: queries do not use it"]);
});
test("the example is of fields that were seen, and can be read", () => {
  const s = exampleRule([{ path: ["_id"], types: ["objectId"] }, { path: ["a b"], types: ["string"] }, { path: ["x"], types: ["int", "string"] }, { path: ["y", "z"], types: ["int"] }]);
  assert.match(s, /required: \["a b"\]/); assert.ok(!/x|z|_id/.test(s)); assert.ok(readValue(s)); assert.ok(readValue(exampleRule([])));
});
