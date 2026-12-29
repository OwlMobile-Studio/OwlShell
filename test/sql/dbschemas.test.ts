// Which schemas of a PostgreSQL database are unfolded in the list.
import test from "node:test";
import assert from "node:assert/strict";
import { openSchemas } from "../../app/renderer/src/features/database/databases.ts";

const s = (name: string, shown = false) => ({ name, shown, count: 1 });

test("the schemas found without naming them are open at first", () => {
  assert.deepEqual(openSchemas([s("public", true), s("sales")], []), ["public"]);
  assert.deepEqual(openSchemas([s("hr"), s("sales")], []), []);
});
test("a schema that is alone is read though it is not public", () => {
  assert.deepEqual(openSchemas([s("sales")], []), ["sales"]);
  assert.deepEqual(openSchemas([s("sales")], ["public"]), ["public", "sales"], "also when public was dropped meanwhile");
});
test("what was unfolded stays so", () => assert.deepEqual(openSchemas([s("public", true), s("sales")], ["sales"]), ["sales"]));
