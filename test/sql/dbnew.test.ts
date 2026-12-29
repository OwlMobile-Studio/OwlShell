import { test } from "node:test";
import assert from "node:assert/strict";
import { createSql, dropSql, newSide, planDatabase, wrongName, wrongSchema } from "../../app/db/newdb.ts";
import { Connections } from "../../app/db/index.ts";
import type { Ask } from "../../app/db/link.ts";
import type { Product } from "../../app/types/ipc.ts";
import type { Database } from "../../app/types/settings.ts";

// The connections of a group, with a server that only keeps names.
function fake(product: Product, { readOnly = false, full = false } = {}) {
  const there = ["shop"], ran: string[] = [];
  let shown = ["shop"];
  const links = new Connections({ databases: { find: () => ({ id: "g", readOnly, databases: shown }) as Database, choose: (_: string, n: string[]) => { if (full) throw new Error("the disk is full"); shown = n; } } as never, servers: {} as never, secrets: {} as never, changed: () => {} });
  links.open.set("g", { product, ask: async (_: string | null, a: Ask) => {
    if (a.what === "databases") return there.map(name => ({ name, allowed: true }));
    if (a.what === "alone") { ran.push(a.sql); const n = a.sql.split(/["`]/)[1]; if (a.sql.startsWith("CREATE")) there.push(n); else there.splice(there.indexOf(n), 1); }
    return null;
  } } as never);
  return { links, there, ran, shown: () => shown };
}

test("the SQL of a new database, with any name quoted", () => {
  assert.equal(createSql("PostgreSQL", 'a"b'), 'CREATE DATABASE "a""b"');
  assert.equal(createSql("MySQL", "a`b"), "CREATE DATABASE `a``b` CHARACTER SET utf8mb4");
  assert.equal(dropSql("MariaDB", "x"), "DROP DATABASE `x`");
});
test("names that will not do", () => {
  assert.match(wrongName("PostgreSQL", " ", []) || "", /Give/);
  assert.match(wrongName("PostgreSQL", "é".repeat(32), []) || "", /too long/);       // PostgreSQL would cut it short without a word
  assert.equal(wrongName("MariaDB", "é".repeat(64), []), undefined);
  assert.match(wrongName("MariaDB", "shop", ["shop"]) || "", /already/);
});
test("it is made, shown, and only then", async () => {
  const f = fake("PostgreSQL");
  assert.deepEqual(await planDatabase(f.links, "g", "two"), { sql: 'CREATE DATABASE "two"' });
  assert.deepEqual(f.ran, []);
  assert.equal(await f.links.create("g", "two"), "two");
  assert.deepEqual(f.shown(), ["shop", "two"]);
});
test("a read-only group makes none", async () => {
  const f = fake("MariaDB", { readOnly: true });
  assert.match((await planDatabase(f.links, "g", "two")).no || "", /read-only/);
  await assert.rejects(() => f.links.create("g", "two"));
  assert.deepEqual(f.ran, []);
});
test("one that could not be added to the group does not stay behind", async () => {
  const f = fake("MariaDB", { full: true });
  await assert.rejects(() => f.links.create("g", "two"), /disk is full/);
  assert.deepEqual(f.there, ["shop"]);
});
test("the schema a copy goes into is made too, unless the database has it already", async () => {
  const f = fake("PostgreSQL"), side = (s?: string) => newSide(f.links, "g", "two", s);
  assert.deepEqual([side().at.schema, side().fresh!.schema], ["public", null]);
  assert.deepEqual([side('sa"les').at.schema, side('sa"les').fresh!.schema], ['sa"les', 'CREATE SCHEMA "sa""les"']);
  assert.match((await side("pg_mine").fresh!.plan()).no || "", /keeps that/);
  assert.match(wrongSchema(" ") || "", /Give/);
  assert.match(wrongSchema("é".repeat(32)) || "", /too long/);
  const m = newSide(fake("MariaDB").links, "g", "two", "sales");
  assert.deepEqual([m.at.schema, m.fresh!.schema], ["two", null]);     // a database is its own schema there
});
test("a copy that made none drops none", async () => {
  const f = fake("PostgreSQL"), s = newSide(f.links, "g", "shop");
  await s.fresh!.drop();
  assert.deepEqual(f.ran, []);
});
