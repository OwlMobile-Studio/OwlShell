import { test } from "node:test";
import assert from "node:assert/strict";
import { grantSql } from "../../app/db/granting.ts";
import { changed, presetOf, shownRight } from "../../app/renderer/src/features/sql/dbroles.ts";
import type { RightChange, RightsOn, RoleView, RoleWish } from "../../app/types/db.ts";

const T = ["SELECT", "INSERT", "UPDATE", "DELETE"];
const on = (name: string, from: RightsOn["from"] = {}, kind: RightsOn["kind"] = "table", schema = "public"): RightsOn => ({ kind, schema, name, from, can: Object.keys(from).filter(r => from[r].some(f => !f.later && !f.columns)) });
const view = (over: Partial<RoleView> = {}): RoleView => ({ role: { name: "anna", login: true, super: false, me: false }, database: "shop", facts: [], groups: [], members: [], others: [], notes: [], rights: { table: T, schema: ["USAGE", "CREATE"], database: ["CREATE"], sequence: ["USAGE"] },
  on: [on("shop", {}, "database", ""), on("public", { USAGE: [{ by: "everyone" }] }, "schema", ""), on("a"), on("b"), on("c", { SELECT: [{ by: "own" }, { by: "role", name: "readers" }], DELETE: [{ by: "own" }] })], ...over });
const c = (name: string, right: string, give = true, kind: RightChange["kind"] = "table", schema = "public"): RightChange => ({ kind, schema, name, right, give });
const wish = (rights: RightChange[], groups: RoleWish["groups"] = []): RoleWish => ({ who: { name: "anna" }, rights, groups });

test("PostgreSQL: what changes alike is one statement, given before it is taken", () => {
  const p = grantSql("PostgreSQL", view(), wish([c("c", "DELETE", false), c("a", "SELECT"), c("a", "INSERT"), c("b", "SELECT"), c("b", "INSERT"), c("public", "CREATE", true, "schema", ""), c("c", "SELECT")], [{ name: 'odd"r', give: true }]));
  assert.deepEqual(p.sql, ['GRANT "odd""r" TO "anna"', 'GRANT SELECT, INSERT ON TABLE "public"."a", "public"."b" TO "anna"', 'GRANT CREATE ON SCHEMA "public" TO "anna"', 'REVOKE DELETE ON TABLE "public"."c" FROM "anna"']);
  assert.deepEqual(p.notes, []);
});
test("only names and rights that the server has get into it", () => {
  assert.match(grantSql("PostgreSQL", view(), wish([c("nope", "SELECT")])).no!, /no table called nope/);
  assert.match(grantSql("PostgreSQL", view(), wish([c("a", "SELECT ON x TO y; DROP TABLE a; --")])).no!, /no right/);
  assert.match(grantSql("PostgreSQL", view({ on: [on("a", { SELECT: [{ by: "owner" }] })] }), wish([c("a", "SELECT", false)])).no!, /owns a/);
});
test("what to know before is said", () => {
  assert.match(grantSql("PostgreSQL", view(), wish([c("c", "SELECT", false)])).notes.join(), /They keep SELECT on c \(through readers\)/);
  assert.deepEqual(grantSql("PostgreSQL", view({ groups: [{ name: "readers", on: true, more: false }] }), wish([c("c", "SELECT", false)], [{ name: "readers", give: false }])).notes, []);
  assert.match(grantSql("PostgreSQL", view({ on: [on("hid", {}, "schema", ""), on("a", {}, "table", "hid")] }), wish([c("a", "SELECT", true, "table", "hid")])).notes.join(), /Without USAGE on the schema hid/);
  assert.deepEqual(grantSql("PostgreSQL", view({ on: [on("hid", {}, "schema", ""), on("a", {}, "table", "hid")] }), wish([c("a", "SELECT", true, "table", "hid"), c("hid", "USAGE", true, "schema", "")])).notes, []);
  assert.match(grantSql("PostgreSQL", view({ role: { name: "anna", login: true, super: false, me: true } }), wish([c("a", "SELECT")])).notes[0], /lock you out/);
});
test("PostgreSQL: rights on what is made later go by who makes it", () => {
  const n = (schema: string, name = "root", from: RightsOn["from"] = {}, kind: RightsOn["kind"] = "newtable") => on(name, from, kind, schema), base = view();
  const v = view({ rights: { ...base.rights, newtable: T, newsequence: ["USAGE", "SELECT"] }, on: [...base.on, on("hid", {}, "schema", ""), n("public"), n("hid"), n("public", 'app"s'), n("public", "anna", { SELECT: [{ by: "owner" }] }), n("public", "root", {}, "newsequence"), n("wide", "root", { SELECT: [{ by: "own" }, { by: "own", over: "all schemas" }] })] });
  const w = (schema: string, right: string, give = true, name = "root", kind: RightChange["kind"] = "newtable") => c(name, right, give, kind, schema);
  const p = grantSql("PostgreSQL", v, wish([w("public", "SELECT"), w("hid", "SELECT"), w("public", "SELECT", true, 'app"s'), w("public", "USAGE", true, "root", "newsequence"), w("wide", "SELECT", false)]));
  assert.deepEqual(p.sql, ['ALTER DEFAULT PRIVILEGES FOR ROLE "root" IN SCHEMA "public", "hid" GRANT SELECT ON TABLES TO "anna"', 'ALTER DEFAULT PRIVILEGES FOR ROLE "app""s" IN SCHEMA "public" GRANT SELECT ON TABLES TO "anna"', 'ALTER DEFAULT PRIVILEGES FOR ROLE "root" IN SCHEMA "public" GRANT USAGE ON SEQUENCES TO "anna"',
    'ALTER DEFAULT PRIVILEGES FOR ROLE "root" IN SCHEMA "wide" REVOKE SELECT ON TABLES FROM "anna"']);
  assert.match(p.notes.join("\n"), /They keep SELECT on tables that root makes later in wide \(given on all schemas\)/); assert.match(p.notes.join("\n"), /what root, app"s make from now on/); assert.match(p.notes.join("\n"), /Without USAGE on the schema hid/);
  assert.match(grantSql("PostgreSQL", v, wish([w("public", "SELECT", false, "anna")])).no!, /make themselves/); assert.match(grantSql("PostgreSQL", v, wish([w("public", "SELECT", true, "nobody")])).no!, /cannot be made/);
});
const my = (over: Partial<RoleView> = {}) => view({ role: { name: "anna", host: "10.%", login: true, super: false, me: false }, starts: "one", pattern: { name: "sh\\_op", other: false }, on: [on("sh_op", {}, "database", ""), on("a", {}, "table", "sh_op")], ...over });
test("MariaDB: a database goes by its pattern, and never cuts off a wider one", () => {
  assert.deepEqual(grantSql("MariaDB", my(), wish([c("sh_op", "CREATE", true, "database", ""), c("a", "SELECT", true, "table", "sh_op")])).sql, ["GRANT CREATE ON `sh\\_op`.* TO `anna`@`10.%`", "GRANT SELECT ON `sh_op`.`a` TO `anna`@`10.%`"]);
  assert.match(grantSql("MariaDB", my({ pattern: { name: "sh%", other: true } }), wish([c("sh_op", "CREATE", true, "database", "")])).no!, /fit sh%/);
});
test("a role that is joined is on when they connect, as far as the server has that", () => {
  const r = { name: "r", on: true, more: false }, sql = (v: RoleView, g: RoleWish["groups"], p: "MariaDB" | "MySQL" = "MariaDB") => grantSql(p, v, wish([], g));
  assert.deepEqual(sql(my(), [{ name: "n", give: true }]).sql, ["GRANT `n` TO `anna`@`10.%`", "SET DEFAULT ROLE `n` FOR `anna`@`10.%`"]);
  assert.deepEqual(sql(my({ groups: [r] }), [{ name: "n", give: true }]).sql, ["GRANT `n` TO `anna`@`10.%`"]);
  assert.match(sql(my({ groups: [r] }), [{ name: "n", give: true }]).notes.join(), /r stays the one/);
  assert.deepEqual(sql(my({ groups: [r] }), [{ name: "r", give: false }]).sql, ["SET DEFAULT ROLE NONE FOR `anna`@`10.%`", "REVOKE `r` FROM `anna`@`10.%`"]);
  assert.deepEqual(sql(my({ groups: [r] }), [{ name: "r", give: false }, { name: "n", give: true }]).sql, ["GRANT `n` TO `anna`@`10.%`", "SET DEFAULT ROLE NONE FOR `anna`@`10.%`", "SET DEFAULT ROLE `n` FOR `anna`@`10.%`", "REVOKE `r` FROM `anna`@`10.%`"]);
  assert.deepEqual(sql(my({ starts: "list", groups: [{ ...r, host: "%" }] }), [{ name: "n", host: "%", give: true }], "MySQL").sql, ["GRANT `n`@`%` TO `anna`@`10.%`", "SET DEFAULT ROLE `r`@`%`, `n`@`%` TO `anna`@`10.%`"]);
});
test("a right as it will be", () => {
  const o = view().on[4];
  assert.deepEqual([shownRight(changed(o, "SELECT", false), "SELECT").text, shownRight(changed(o, "DELETE", false), "DELETE").has, shownRight(changed(o, "UPDATE", true), "UPDATE").text], ["via readers", "no", "\u2713"]);
  assert.deepEqual(presetOf("write", [...T, "TRUNCATE"]), T);
});
