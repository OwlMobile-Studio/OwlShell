import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Writer } from "../../app/db/rowapply.ts";
import { around, writeSql } from "../../app/db/sqlfile.ts";
import { tmp } from "../helpers/tmp.ts";

const col = (name: string, type: string, over: object = {}) => ({ name, type, there: type, into: type, key: false, kind: "text" as const, same: () => true, write: "?", fixed: false, ...over });
const columns = [col("id", "bigint", { key: true, kind: "number" }), col("what?", "text"), col("raw", "bytea", { kind: "binary", write: "decode(?, 'hex')" }), col("sum", "bigint", { fixed: true })];
const f = (off: number[]) => ({ here: null, there: null, off });

test("values are parameters when it runs, whatever the names of columns have in them", () => {
  const w = new Writer("PostgreSQL", '"s"."t"', columns);
  assert.deepEqual(w.asked(p => w.update(["7", "it's $1 ?", "00ff", "9"], f([1, 2, 3]), p)), { sql: `UPDATE "s"."t" SET "what?" = $1, "raw" = decode($2, 'hex') WHERE "id" = $3`, params: ["it's $1 ?", "00ff", "7"] });
  assert.deepEqual(w.asked(p => w.remove([["7", null, null, null], ["8", null, null, null]], p)), { sql: 'DELETE FROM "s"."t" WHERE "id" IN ($1, $2)', params: ["7", "8"] });
  assert.deepEqual(w.sets(f([3])), []);             // worked out by the database
  assert.deepEqual(w.values(["7", "a", null, "9"]), ["7", "a", null]);
});
test("in a file they are in the SQL, and end where they should", () => {
  const w = new Writer("PostgreSQL", "t", columns), my = new Writer("MySQL", "t", [columns[0], columns[1], { ...columns[0], name: "b" }]);
  assert.equal(w.update(["7", "it's $& ?", null, "9"], f([1, 2]), w.told()), `UPDATE t SET "what?" = 'it''s $& ?', "raw" = NULL WHERE "id" = 7`);
  assert.equal(w.add([["7", "a\\", "00ff", "9"]], w.told()), `INSERT INTO t ("id", "what?", "raw") OVERRIDING SYSTEM VALUE VALUES\n  (7, 'a\\', decode('00ff', 'hex'))`);
  assert.equal(my.update(["7", "a\\'\n", "8"], f([1]), my.told()), "UPDATE t SET `what?` = 'a\\\\''\\n' WHERE `id` = 7 AND `b` = 8");
  assert.equal(my.remove([["7", null, "8"]], my.told()), "DELETE FROM t WHERE (`id`, `b`) IN ((7, 8))");
});
test("a name in the first lines of a file cannot end its comment", () => {
  for (const p of ["PostgreSQL", "MySQL"] as const) assert.ok(around(p, ["a\nDROP TABLE x;"], true).head.split("\n")[0].includes("a DROP TABLE x;"));
  assert.ok(!/COMMIT/.test(around("MariaDB", [], false).foot) && /COMMIT/.test(around("MariaDB", [], true).foot));
});
test("a file has its name only when it is whole, and one that was there stays when it fails", async () => {
  const dir = tmp("sqlfile"), file = path.join(dir, "a.sql");
  assert.deepEqual(await writeSql(file, ["a", "é"]), { done: { path: file, bytes: 3 } });
  const r = await writeSql(file, (async function* () { yield "half"; throw new Error("Stopped."); })());
  assert.deepEqual([r, fs.readFileSync(file, "utf8"), fs.readdirSync(dir)], [{ failed: { error: "Stopped." } }, "aé", ["a.sql"]]);
});
