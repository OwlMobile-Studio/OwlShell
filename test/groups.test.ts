import { test } from "node:test";
import assert from "node:assert/strict";
import { withIds, findById } from "../app/groups.ts";
import type { SavedGroup } from "../app/types/settings.ts";

const given = (groups: Partial<SavedGroup>[]) => withIds(groups) as Partial<SavedGroup>[];

test("groups from before there were ids are given one each, once", () => {
  const old = [{ name: "a", cwd: "~/a" }, { name: "b" }];
  const now = given(old);
  assert.ok(now[0].id && now[1].id && now[0].id !== now[1].id);
  assert.equal(now[0].cwd, "~/a");
  assert.equal("id" in old[0], false);
  // The same list back is what says there is nothing to write.
  assert.equal(withIds(now), now);
});

test("a copied id is not shared", () => {
  const out = given([{ id: "x", name: "a" }, { id: "x", name: "b" }]);
  assert.equal(out[0].id, "x");
  assert.notEqual(out[1].id, "x");
});

test("two groups of one name are each found with their own rules", () => {
  const groups = [{ id: "1", name: "Backend", cwd: "~/shop" },
                  { id: "2", name: "Backend", sandbox: { image: "node", folder: "~/blog" } }];
  assert.equal(findById(groups, "1")!.sandbox, undefined);
  assert.deepEqual(findById(groups, "2")!.sandbox, { image: "node", folder: "~/blog" });
});

test("nothing is found by a name, or by no id at all", () => {
  const groups = [{ id: "1", name: "Backend" }, { name: "Old" }];
  for (const id of ["Backend", "Old", "", undefined, null, {}]) assert.equal(findById(groups, id), null);
  assert.equal(findById(undefined, "1"), null);
});
