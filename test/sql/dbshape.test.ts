import { test } from "node:test";
import assert from "node:assert/strict";
import { afterColumn, canAuto, filled, indexName, lost, missing, newColumn, ready, settled } from "../../app/renderer/src/features/sql/dbshape.ts";
import type { ColumnShape, Filter, IndexShape, NewColumn, TableShape } from "../../app/types/db.ts";

const column = (was: string | null, name: string): ColumnShape => ({ what: "column", was, name, type: "int", nullable: true, default: "" });
const index = (columns: string[] | null): IndexShape => ({ what: "index", was: null, name: "i", columns, unique: false, method: "btree" });
const f = (c: string): Filter => ({ column: c, op: "=", value: "1" });

test("a form is asked about once it is filled in", () => {
  assert.deepEqual([ready(column(null, " ")), ready(column(null, "a")), ready({ ...column(null, "a"), type: "" }), ready(index([])), ready(index(["a"])), ready(index(null)), ready({ what: "drop", kind: "index", name: "x" })],
    [false, true, false, false, true, true, true]);
});

test("an index is named after its columns, as long as that fits", () => {
  assert.deepEqual([indexName("orders", ["status", "at"]), indexName("orders", [])], ["orders_status_at_idx", ""]);
  const long = indexName("đơn_hàng", Array(20).fill("trạng_thái"));
  assert.ok(new TextEncoder().encode(long).length <= 63 && long.endsWith("_idx") && !long.includes("\ufffd"));
});

test("a tab goes on with the new name of a column, and without one that is gone", () => {
  const t = { filters: [f("a"), f("b")], any: true, sort: { column: "a", desc: true }, page: 3 };
  assert.deepEqual(afterColumn(t, column("a", "z")), { ...t, filters: [f("z"), f("b")], sort: { column: "z", desc: true } });
  assert.deepEqual(afterColumn(t, { what: "drop", kind: "column", name: "a" }), { filters: [f("b")], any: false, sort: null, page: 0 });
  for (const same of [column(null, "a"), column("a", "a"), column("c", "d")]) assert.deepEqual(afterColumn(t, same), t);
});

test("a new table says what is still missing, and leaves empty lines out", () => {
  const t = (name: string, ...columns: NewColumn[]): TableShape => ({ what: "table", was: null, name, columns }), id = newColumn("bigint", { name: " id ", key: true, auto: true });
  assert.deepEqual([t("", id), t("t", newColumn("text")), t("t", newColumn("text", { default: "1" })), t("t", id, id), t("t", newColumn(" ", { name: "a" })), t("t", id, newColumn("int", { name: "b", auto: true })), t("t", id, newColumn("text"))].map(missing),
    ["Give the table a name.", "Add at least one column.", "Column 1 needs a name.", "Two columns are called id.", "a needs a type.", "Only one column can number itself.", ""]);
  assert.deepEqual(filled(t(" t ", id, newColumn("text"))), t("t", { ...id, name: "id" }));
});

test("one box of a new column decides on the others", () => {
  const id = newColumn("bigint", { key: true, auto: true, nullable: true, default: "5" });
  assert.deepEqual(settled(id), { ...id, nullable: false, default: "" });
  for (const over of [{ key: false }, { type: "text" }, { refers: { table: "a", column: "id" } }]) assert.deepEqual([canAuto({ ...id, ...over }), settled({ ...id, ...over }).auto, settled({ ...id, ...over }).default], [false, false, "5"]);
});

test("a view or a sequence is asked about once it can be", () => {
  const seq = { what: "sequence", was: "s", name: "s", next: null, step: "1", min: "", max: "", cycle: false } as const;
  assert.deepEqual([ready({ what: "view", was: null, name: "v", query: " " }), ready({ what: "view", was: null, name: "v", query: "x" }), ready(seq), ready({ ...seq, next: "" }), ready({ ...seq, step: "" })], [false, true, true, false, false]);
});

test("what goes with the rows of a table, before and after they are counted", () => {
  assert.deepEqual([null, 0, 1, 1234567].map(n => lost(true, n)), [
    "The table and all its rows are deleted. This cannot be undone. Its indexes go too.", "The table is deleted, and has no rows. This cannot be undone. Its indexes go too.",
    "The table and its row are deleted. This cannot be undone. Its indexes go too.", "The table and all its 1,234,567 rows are deleted. This cannot be undone. Its indexes go too."]);
  const stay = " The table, its columns and its indexes stay.";
  assert.deepEqual([null, 0, 1, 50].map(n => lost(false, n)), [`All rows are deleted. This cannot be undone.${stay}`, `This table has no rows.${stay}`, `The only row is deleted. This cannot be undone.${stay}`, `All 50 rows are deleted. This cannot be undone.${stay}`]);
});
