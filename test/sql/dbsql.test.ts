import { test } from "node:test";
import assert from "node:assert/strict";
import { countSql, deleteSql, heldSql, insertSql, labelOf, lookSql, updateSql, mariadb, pageSql, postgres, toCell, valueSql } from "../../app/db/sql.ts";
import { sizeOf } from "../../app/db/rules.ts";
import type { DbColumn, Filter, TableQuery } from "../../app/types/db.ts";

const col = (name: string, over: Partial<DbColumn> = {}): DbColumn => ({ name, type: "text", kind: "text", key: false, ...over });
const COLUMNS = [col("id", { type: "bigint", kind: "number", key: true }), col("status"), col("doc", { type: "jsonb", kind: "json" }), col("file", { type: "bytea", kind: "binary" })];
const q = (over: Partial<TableQuery> = {}): TableQuery => ({ schema: "public", table: "orders", filters: [], any: false, sort: null, page: 0, size: 500, ...over });
const f = (column: string, op: Filter["op"], value = ""): Filter => ({ column, op, value });
const tail = (s: string) => s.slice(s.indexOf(" FROM "));

test("what you filter by is a parameter, and never in the text", () => {
  const evil = "x'; DROP TABLE orders; --";
  for (const d of [postgres, mariadb]) for (const op of ["=", "<>", ">", "<", "contains"] as const) {
    const s = pageSql(d, q({ filters: [f("status", op, evil)] }), COLUMNS);
    assert.ok(!s.sql.includes("DROP"), s.sql);
    assert.ok(s.params[0].includes("DROP"));
  }
});

test("names are quoted, and have to be there", () => {
  assert.equal(tail(pageSql(postgres, q({ table: 'a"b' }), []).sql), ' FROM "public"."a""b" AS owl_rows LIMIT 501 OFFSET 0');
  assert.equal(tail(pageSql(mariadb, q({ table: "a`b" }), []).sql), " FROM `public`.`a``b` AS owl_rows LIMIT 501 OFFSET 0");
  for (const bad of [q({ filters: [f("x", "=", "1")] }), q({ sort: { column: "id; --", desc: false } })])
    assert.throws(() => pageSql(postgres, bad, COLUMNS), /no column called/);
  assert.throws(() => pageSql(postgres, q({ filters: [f("status", "; DROP" as Filter["op"], "1")] }), COLUMNS), /not a rule/);
  assert.throws(() => pageSql(postgres, q({ table: "a\0b" }), COLUMNS), /not a name/);
  for (const page of [-1, 1.5, NaN, "0; --" as unknown as number]) assert.throws(() => pageSql(postgres, q({ page }), COLUMNS), /no such page/);
});

test("a page has one of the sizes there are", () => {
  assert.match(pageSql(postgres, q({ size: 100, page: 3 }), COLUMNS).sql, /LIMIT 101 OFFSET 300$/);
  for (const size of [0, 501, -1, 1e9, "500; --" as unknown as number]) assert.throws(() => pageSql(postgres, q({ size }), COLUMNS), /not a size/);
  assert.deepEqual([sizeOf(1000), sizeOf(7), sizeOf("500"), sizeOf(undefined)], [1000, 500, 500, 500]);
});

test("all or any of several, and an order that does not change between pages", () => {
  const filters = [f("status", "=", "open"), f("id", ">", " 5 "), f("doc", "is not NULL")];
  assert.equal(tail(pageSql(postgres, q({ filters, page: 2 }), COLUMNS).sql),
    ' FROM "public"."orders" AS owl_rows WHERE ("status" = $1) AND ("id" > $2) AND ("doc" IS NOT NULL) ORDER BY owl_rows."id" LIMIT 501 OFFSET 1000');
  const s = pageSql(postgres, q({ filters, any: true, sort: { column: "status", desc: true } }), COLUMNS);
  assert.match(s.sql, /\) OR \(.*ORDER BY owl_rows."status" DESC, owl_rows."id" LIMIT/);
  assert.deepEqual(s.params, ["open", "5"]);
  assert.match(pageSql(postgres, q({ sort: { column: "id", desc: true } }), COLUMNS).sql, /ORDER BY owl_rows."id" DESC LIMIT/);
  assert.match(countSql(mariadb, q({ filters }), COLUMNS).sql, /^SELECT CAST\(COUNT\(\*\) AS CHAR\) FROM/);
});

test("a number is compared as one, and something else is refused before it is sent", () => {
  assert.match(pageSql(mariadb, q({ filters: [f("id", "=", "9007199254740993")] }), COLUMNS).sql, /`id` = CAST\(\? AS DECIMAL\(65,30\)\)/);
  for (const v of ["", "abc", "1 OR 1", "0x10"]) assert.throws(() => pageSql(postgres, q({ filters: [f("id", "=", v)] }), COLUMNS), /not a number/, v);
  assert.throws(() => pageSql(postgres, q({ filters: [f("file", "=", "x")] }), COLUMNS), /binary/);
});

test("one value is asked for by the whole key", () => {
  const two = [col("a", { key: true }), col("b", { key: true, kind: "binary", type: "bytea" }), col("v")];
  assert.equal(valueSql(postgres, q(), two, "v", ["1", "ff"], c => c).sql, `SELECT "v" FROM "public"."orders" WHERE "a" = $1 AND "b" = decode($2, 'hex')`);
  assert.throws(() => valueSql(postgres, q(), two, "v", ["1"], c => c), /cannot be found/);
  assert.throws(() => valueSql(postgres, q(), [col("v")], "v", [], c => c), /cannot be found/);
});

test("a cell says that it is cut, how big it is, or what it begins with", () => {
  const t = col("t"), j = COLUMNS[2], b = COLUMNS[3];
  assert.equal(toCell(null, b), null);
  assert.equal(toCell("x".repeat(200), t), "x".repeat(200));
  assert.deepEqual(toCell("x".repeat(201), t), { cut: "x".repeat(200) });
  assert.equal(toCell("🦉".repeat(150), t), "🦉".repeat(150));          // two of ours each, one of the database's
  assert.deepEqual(toCell("\u0001300000", j), { big: 300000 });
  assert.equal(toCell("\u0001300000", t), "\u0001300000");
  assert.deepEqual(toCell("12:89504e", b), { bytes: 12, head: "89504e" });
});

test("saving: values are parameters, and what is shown has them in it", () => {
  const evil = "x'; DROP TABLE orders; --", at = { schema: "public", table: "orders" };
  const u = updateSql(postgres, at, COLUMNS, { key: ["9007199254740993"], set: { status: evil, doc: null } });
  assert.deepEqual([u.sql, u.params], ['UPDATE "public"."orders" SET "status" = $1, "doc" = NULL WHERE "id" = $2', [evil, "9007199254740993"]]);
  assert.equal(u.shown, `UPDATE "public"."orders" SET "status" = 'x\'\'; DROP TABLE orders; --', "doc" = NULL WHERE "id" = 9007199254740993;`);
  const m = updateSql(mariadb, at, COLUMNS, { key: ["5"], set: { status: "a\\" } });
  assert.equal(m.sql, "UPDATE `public`.`orders` SET `status` = ? WHERE `id` = CAST(? AS SIGNED)");
  assert.match(m.shown, /SET `status` = 'a\\\\' WHERE `id` = 5;$/);
  assert.equal(deleteSql(postgres, at, COLUMNS, ["5"]).shown, 'DELETE FROM "public"."orders" WHERE "id" = 5;');
  assert.equal(insertSql(postgres, at, COLUMNS, {}).sql, 'INSERT INTO "public"."orders" DEFAULT VALUES');
  assert.equal(insertSql(mariadb, at, COLUMNS, {}).sql, "INSERT INTO `public`.`orders` () VALUES ()");
  assert.equal(insertSql(postgres, at, COLUMNS, { id: "1", status: "" }).shown, `INSERT INTO "public"."orders" ("id", "status") VALUES (1, '');`);
  assert.match(heldSql(postgres, at, COLUMNS, ["5"], ["status"]).sql, /, "status"::text FROM "public"."orders" WHERE "id" = \$1 FOR UPDATE$/);
  // A word where a number belongs is shown as the text it is, for the database to refuse.
  assert.match(updateSql(postgres, at, COLUMNS, { key: ["5"], set: { id: "1; --" } }).shown, /SET "id" = '1; --'/);
  assert.throws(() => updateSql(postgres, at, COLUMNS, { key: ["5"], set: { nope: "1" } }), /no column called/);
  assert.throws(() => updateSql(postgres, at, COLUMNS, { key: [], set: { status: "1" } }), /cannot be found/);
  assert.throws(() => updateSql(postgres, at, COLUMNS, { key: ["5"], set: { file: "1" } }), /binary/);
});

test("the rows a value could point to", () => {
  const c = (name: string, kind: DbColumn["kind"] = "text"): DbColumn => ({ name, type: kind, kind, key: name === "id" });
  const best = (...names: string[]) => labelOf([c("id", "number"), ...names.map(n => c(n))], "id")?.name ?? null;
  assert.deepEqual([best("note", "email", "full_name"), best("note", "username"), best("note", "code"), best("note"), best("password_hash", "api_token"), best()], ["full_name", "username", "code", "note", null, null]);
  assert.equal(labelOf([c("name")], "name"), null);                            // it is the key itself
  const at = { schema: "public", table: "people" }, columns = [c("id", "number"), c("name")];
  assert.deepEqual(lookSql(postgres, at, columns, "id", { has: "50%_!" }).params, ["50!%!_!!%", "%50!%!_!!%"]);
  assert.match(lookSql(postgres, at, columns, "id", { is: "7" }).sql, /"id" = \$1 ORDER BY .*"id" LIMIT 21$/);
  assert.match(lookSql(mariadb, at, columns, "id", null).sql, /IS NOT NULL ORDER BY/);
  assert.match(lookSql(postgres, at, [c("id", "number")], "id", { has: "7" }).sql, /, NULL FROM/);
  assert.throws(() => lookSql(postgres, at, [c("id", "binary")], "id", null), /binary/);
  assert.throws(() => lookSql(postgres, at, columns, "gone", null), /no column/);
});
