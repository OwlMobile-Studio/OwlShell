import { test } from "node:test";
import assert from "node:assert/strict";
import { thingInfo, thingsIn, whereOf, type Lists } from "../app/renderer/src/features/groups/searchhits.ts";
import type { LocalGroup, Tab } from "../app/types/state.ts";

const group = (id: string, type: "shell" | "database", tabs: object[] = []) => ({ id, name: id, type, tabs }) as unknown as LocalGroup;
const tab = (t: object) => t as unknown as Tab;
const lists: Lists = {
  lists: { a: { in: { shop: { objects: { public: [{ name: "orders", kind: "table" }, { name: "order_view", kind: "view" }, { name: "orders_id_seq", kind: "sequence" }] as never } }, none: undefined } } },
  docLists: { m: { in: { cat: { list: [{ name: "orders", kind: "collection" }, { name: "carts", kind: "collection" }] }, unread: { list: null } } } },
};
const names = (words: string[], groups: LocalGroup[], current: unknown = null, most?: number) => thingsIn(groups, current, lists, words, g => g.name, most).map(t => `${t.group.id}.${t.database}.${t.schema}.${t.name}`);

test("a tab of a database says what it shows, and any other its folder", () => {
  assert.equal(whereOf(tab({ kind: "table", database: "shop", schema: "public", table: "orders", cwd: "" })), "Table or view  \u00b7  shop  \u00b7  public.orders");
  assert.equal(whereOf(tab({ kind: "query", database: "", cwd: "" })), "Query");
  assert.equal(whereOf(tab({ kind: "role", database: "s", of: { kind: "user", name: "x", db: "admin" }, cwd: "" })), "User  \u00b7  s");
  assert.equal(whereOf(tab({ cwd: "/tmp" })), "/tmp");
});
test("tables and collections are found by name, first in the group you are in", () => {
  const a = group("a", "database"), m = group("m", "database");
  assert.deepEqual(names(["order"], [a, m]), ["a.shop.public.orders", "a.shop.public.order_view", "m.cat.null.orders"]);
  assert.equal(names(["order"], [a, m], m)[0], "m.cat.null.orders");
  assert.deepEqual(names(["order", "cat"], [a, m]), ["m.cat.null.orders"]);          // the other words can be of where it is
  assert.deepEqual(names(["shop"], [a, m]), []);                                      // but not all of them
  assert.deepEqual([names([], [a, m]), names(["order"], [a, m], null, 2).length], [[], 2]);
  assert.equal(thingInfo({ group: a, database: "shop", schema: "public", name: "orders", kind: "table" }, "Live"), "Table  \u00b7  Live  \u00b7  shop.public");
});
test("what has a tab is not found twice, and a Shell group has no tables", () => {
  const a = group("a", "database", [{ kind: "table", database: "shop", schema: "public", table: "orders" }]), m = group("m", "database", [{ kind: "docs", database: "cat", collection: "orders" }]);
  assert.deepEqual(names(["orders"], [a, m]), []);
  assert.deepEqual(names(["order"], [group("a", "shell")]), []);
});
