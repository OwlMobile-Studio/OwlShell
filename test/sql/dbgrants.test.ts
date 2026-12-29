import { test } from "node:test";
import assert from "node:assert/strict";
import { fits, readGrant, rightsOn, sourcesOf, type Grant } from "../../app/db/grants.ts";
import { shownRight } from "../../app/renderer/src/features/sql/dbroles.ts";

const read = (l: string) => readGrant(l) as Grant, W = { fold: false, wild: true };
test("what SHOW GRANTS says is read", () => {
  assert.deepEqual(read("GRANT SELECT (`id`), INSERT, UPDATE (`id`, `a``, b`) ON `shop`.`t` TO `anna`@`10.%` WITH GRANT OPTION"),
    { rights: [{ right: "SELECT", columns: ["id"] }, { right: "INSERT" }, { right: "UPDATE", columns: ["id", "a`, b"] }], on: { kind: "table", schema: "shop", name: "t" }, to: { name: "anna", host: "10.%" }, more: true });
  assert.deepEqual(read("GRANT `r`@`%`,`s`@`%` TO `anna`@`%` WITH ADMIN OPTION"), { roles: [{ name: "r", host: "%" }, { name: "s", host: "%" }], to: { name: "anna", host: "%" }, more: true });
  assert.deepEqual(read("GRANT EXECUTE ON PROCEDURE `shop`.`p` TO `x`").on, { kind: "routine", schema: "shop", name: "p", what: "procedure" });
  assert.deepEqual(read("REVOKE INSERT, DROP ON `shop`.* FROM `a`@`%`"), { rights: [{ right: "INSERT" }, { right: "DROP" }], on: { kind: "database", schema: "", name: "shop" }, to: { name: "a", host: "%" }, takes: true, more: false });
  assert.deepEqual(read("GRANT INSERT ON `shop`.* TO PUBLIC").to, { name: "PUBLIC" });
  assert.deepEqual(read("GRANT SELECT ON `to`.`on` TO `grant`@`%`").on, { kind: "table", schema: "to", name: "on" });
  assert.deepEqual(readGrant("SET DEFAULT ROLE `r` FOR `a`@`%`"), { default: "r" });
  assert.equal(readGrant("GRANT PROXY ON ''@'%' TO 'root'@'localhost' WITH GRANT OPTION"), null);
  assert.equal(readGrant("DENY SELECT ON x TO y"), "unknown");
});
test("a password in it goes nowhere", () => {
  const g = readGrant("GRANT ALL PRIVILEGES ON *.* TO `a`@`%` IDENTIFIED BY PASSWORD '*81F5E21E35407D884A6CD4A731AEBFB6AF209E1B' WITH GRANT OPTION");
  assert.ok(!JSON.stringify(g).includes("81F5"));
  assert.equal((g as Grant).more, true);
});
test("a pattern fits a database as the server has it", () => {
  assert.deepEqual([fits("sh\\_p%", "sh_p1", W), fits("sh\\_p%", "shxp1", W), fits("sh_p", "shxp", W), fits("a.c", "abc", W), fits("sh_p", "shxp", { ...W, wild: false }), fits("Shop", "shop", W), fits("Shop", "shop", { ...W, fold: true })], [true, false, true, false, false, false, true]);
});
test("only the closest pattern counts, and a role that is not on counts later", () => {
  const all = new Map<string, Grant[]>([["a@%", [read("GRANT INSERT ON `sh%`.* TO `a`@`%`"), read("GRANT SELECT ON `shop`.* TO `a`@`%`"), read("GRANT `r` TO `a`@`%`")]], ["r", [read("GRANT DELETE ON `shop`.`t` TO `r`"), read("GRANT `in` TO `r`")]], ["in", [read("GRANT DROP ON *.* TO `in`"), read("GRANT `r` TO `in`")]]]);
  const every = ["SELECT", "INSERT", "DELETE", "DROP"], t = { kind: "table" as const, schema: "shop", name: "t" };
  const off = rightsOn(t, sourcesOf({ name: "a", host: "%" }, all, () => false, []), every, W), on = rightsOn(t, sourcesOf({ name: "a", host: "%" }, all, () => true, []), every, W);
  assert.deepEqual([off.can, on.can], [["SELECT"], ["SELECT", "DELETE", "DROP"]]);
  assert.deepEqual([shownRight(off, "DELETE"), shownRight(on, "DROP").text, shownRight(on, "SELECT").text, shownRight(on, "INSERT").has], [{ has: "part", text: "after SET ROLE r", why: "through r, after SET ROLE" }, "via in", "all of shop", "no"]);
});
test("a right on all databases that one of them leaves out", () => {
  const all = new Map([["a@%", [read("GRANT SELECT, INSERT ON *.* TO `a`@`%`"), read("REVOKE INSERT ON `shop`.* FROM `a`@`%`")]]]);
  assert.deepEqual(rightsOn({ kind: "table", schema: "shop", name: "t" }, sourcesOf({ name: "a", host: "%" }, all, () => true, []), ["SELECT", "INSERT"], { ...W, wild: false }).can, ["SELECT"]);
});
test("some columns are not the whole table", () => {
  const o = rightsOn({ kind: "table", schema: "shop", name: "t" }, [{ by: "own", grants: [read("GRANT SELECT (`id`) ON `shop`.`t` TO `a`")] }], ["SELECT"], W);
  assert.deepEqual([o.can, shownRight(o, "SELECT")], [[], { has: "part", text: "some columns", why: "given directly, only on id" }]);
});
