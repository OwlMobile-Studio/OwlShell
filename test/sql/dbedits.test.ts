import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, changesOf, clashed, count, dropDone, dropLost, idOf, likeBefore, meant, rebase, revertCell, savedRows, setCell, summary, toggleGone } from "../../app/renderer/src/features/sql/dbedits.ts";
import type { DbCell, DbColumn, TablePage } from "../../app/types/db.ts";

const col = (name: string, over: Partial<DbColumn> = {}): DbColumn => ({ name, type: "text", kind: "text", key: false, nullable: true, ...over });
const COLUMNS = [col("id", { kind: "number", key: true, nullable: false }), col("status"), col("body")];
const page = (...rows: DbCell[][]): TablePage => ({ columns: COLUMNS, rows, keys: rows.map(r => [String(r[0])]), more: false, ms: 0 });
const P = page(["1", "open", null], ["2", "paid", { cut: "long" }], ["3", "", "x"]);
const one = idOf(["1"]), two = idOf(["2"]);

test("a cell that is as it was is no change", () => {
  const e = blank();
  setCell(e, P, 0, "status", "paid");
  setCell(e, P, 0, "body", "");                 // which is not NULL
  assert.deepEqual([count(e), e.rows[one].set], [1, { status: "paid", body: "" }]);
  setCell(e, P, 0, "status", "open");
  setCell(e, P, 0, "body", null);
  assert.equal(count(e), 0);
  setCell(e, P, 1, "body", "long and more", "long and more");       // looked at and left
  assert.equal(count(e), 0);
  toggleGone(e, P, 0); toggleGone(e, P, 0);
  assert.equal(count(e), 0);
});

test("one value goes back, and the others stay changed", () => {
  const e = blank();
  setCell(e, P, 1, "status", "open");
  setCell(e, P, 1, "body", null, "long and more");
  assert.deepEqual(changesOf(e, "public", "t").changed[0].full, { body: "long and more" });      // so that saving sees all of what goes
  revertCell(e, ["2"], "body");
  assert.deepEqual([e.rows[two].set, e.rows[two].full], [{ status: "open" }, {}]);
  revertCell(e, ["2"], "status");
  revertCell(e, ["9"], "status");
  assert.equal(count(e), 0);
});

test("what is sent, and how it is told", () => {
  const e = blank();
  setCell(e, P, 0, "status", "paid");
  setCell(e, P, 1, "body", "new", "long and more");
  toggleGone(e, P, 2);
  e.added.push({ id: 1, set: { status: null } });
  const c = changesOf(e, "s", "t");
  assert.deepEqual(c.gone.map(r => r.key), [["3"]]);
  assert.deepEqual(c.changed.map(r => [r.key, r.set, r.full]), [[["1"], { status: "paid" }, {}], [["2"], { body: "new" }, { body: "long and more" }]]);
  assert.deepEqual([c.added, summary(e)], [[{ status: null }], "2 changed, 1 deleted, 1 added"]);
  assert.deepEqual([savedRows(4), savedRows(1)], ["Saved 4 rows", "Saved 1 row"]);
  dropDone(e, 2);                               // the deleted one, and the first that was changed
  assert.deepEqual([Object.keys(e.rows), e.added.length], [[two], 1]);
  dropDone(e, 2);
  assert.equal(count(e), 0);
});

test("loaded again: theirs is seen, and what was saved after all is no change", () => {
  const e = blank();
  setCell(e, P, 0, "status", "paid");
  rebase(e, page(["1", "open", "a note"]));     // another column: nothing to say about it
  assert.deepEqual([e.rows[one].theirs, e.rows[one].was.body], [{}, "a note"]);
  rebase(e, page(["1", "refunded", "a note"]));
  assert.deepEqual([e.rows[one].theirs, e.rows[one].set], [{ status: "refunded" }, { status: "paid" }]);
  rebase(e, page(["1", "paid", "a note"]));
  assert.equal(count(e), 0);
});

test("refused rows learn what is there now", () => {
  const e = blank();
  setCell(e, P, 0, "status", "paid");
  setCell(e, P, 1, "body", "new", "long and more");
  clashed(e, [{ key: ["1"], now: null, full: {} }, { key: ["2"], now: { id: "2", status: "paid", body: { cut: "long" } }, full: { body: "long and theirs" } }]);
  assert.equal(e.rows[one].lost, true);
  assert.deepEqual([e.rows[two].full, e.rows[two].theirs], [{ body: "long and theirs" }, { body: { cut: "long" } }]);
  dropLost(e);
  assert.deepEqual(Object.keys(e.rows), [two]);
});

test("ends of lines, and what nothing means", () => {
  assert.equal(likeBefore("a\nb\n", "x\r\ny"), "a\r\nb\r\n");
  assert.equal(likeBefore("a\nb", "x\ny"), "a\nb");
  assert.deepEqual([meant("", COLUMNS[1]), meant("", col("n", { kind: "number" })), meant("", COLUMNS[0])], ["", null, ""]);
});

test("a file in the place of bytes", () => {
  const columns = [col("id", { kind: "number", key: true }), col("b", { kind: "binary" })], old = { bytes: 9, head: "00ff" }, on = (b: DbCell): TablePage => ({ columns, rows: [["1", b]], keys: [["1"]], more: false, ms: 0 });
  const file = { file: 3, name: "x.bin", bytes: 9, head: "00ff" }, e = blank();
  setCell(e, on(old), 0, "b", file);
  rebase(e, on(old));                            // as long, and begins the same, and still not the same
  assert.deepEqual(changesOf(e, "s", "t").changed[0].set, { b: file });
  rebase(e, on({ bytes: 5, head: "11" }));       // somebody else's
  assert.deepEqual(e.rows[one].theirs, { b: { bytes: 5, head: "11" } });
  rebase(e, on(old));                            // it was saved after all
  assert.equal(count(e), 0);
});
