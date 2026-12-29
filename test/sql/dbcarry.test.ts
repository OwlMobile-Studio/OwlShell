import test from "node:test";
import assert from "node:assert/strict";
import { carry, defaultFor, makeTable, short, typeFor, valuesOf, type End } from "../../app/db/carry.ts";
import { newer } from "../../app/db/mariadb.ts";
import { inOrder } from "../../app/db/copy.ts";
import type { Column, Index, Table } from "../../app/db/ddl.ts";

const end = (product: End["product"], types: string[] = product === "MariaDB" ? ["uuid", "inet4", "inet6"] : []): End => ({ product, schema: "s", types });
const col = (name: string, type: string, over: Partial<Column> = {}): Column => ({ name, type, nullable: true, default: "", key: false, ...over });
const index = (name: string, columns: string[] | null, over: Partial<Index> = {}): Index => ({ name, columns, shown: (columns || ["lower(a)"]).join(", "), uses: [], unique: false, method: "btree", key: false, ...over });
const table = (columns: Column[], indexes: Index[] = [], over: Partial<Table> = {}): Table => ({ view: false, columns, indexes, types: [], methods: [], ...over });

test("a type gets the one that holds the same, and what is lost is said", () => {
  const to = (type: string, held = false, product: End["product"] = "MariaDB") => typeFor(col("c", type), "PostgreSQL", end(product), held);
  for (const [a, b] of [["integer", "int"], ["bigint", "bigint"], ["numeric(12,2)", "decimal(12,2)"], ["boolean", "tinyint(1)"], ["character varying(20)", "varchar(20)"], ["character varying(20000)", "longtext"], ["timestamp(3) without time zone", "datetime(3)"], ["bytea", "longblob"], ["oid8", "bigint unsigned"], ["uuid", "uuid"], ["text", "longtext"], ["jsonb", "json"]])
    assert.deepEqual(to(a), { type: b });
  for (const [a, b] of [["numeric", "decimal(65,30)"], ["numeric(80,40)", "decimal(65,30)"], ["timestamp with time zone", "datetime(6)"], ["text[]", "json"], ["interval", "longtext"], ["mood", "longtext"]]) { const t = to(a); assert.ok(t.type === b && t.say, `${a}: ${JSON.stringify(t)}`); }
  assert.ok(to("text", true).type === "varchar(255)" && to("bytea", true).type === "varbinary(255)" && to("uuid", false, "MySQL").type === "char(36)" && to("jsonb", false, "MySQL").say);
  const back = (type: string, over: Partial<Column> = {}) => typeFor(col("c", type, over), "MySQL", end("PostgreSQL"), false).type;
  for (const [a, b] of [["int(10) unsigned", "bigint"], ["bigint(20) unsigned", "numeric(20,0)"], ["mediumint", "integer"], ["smallint unsigned", "integer"], ["tinyint(4)", "smallint"], ["datetime", "timestamp(0) without time zone"], ["timestamp(6)", "timestamp(6) with time zone"], ["enum('a','b')", "text"], ["varchar(9)", "character varying(9)"], ["varbinary(9)", "bytea"], ["year", "smallint"], ["double unsigned", "double precision"]])
    assert.equal(back(a), b, a);
  assert.equal(back("bigint unsigned", { auto: true }), "bigint");
  // Its own types stay when the other server has them.
  assert.equal(typeFor(col("c", "mood"), "PostgreSQL", end("PostgreSQL", ["mood"]), false).type, "mood");
  assert.equal(typeFor(col("c", "mood[]"), "PostgreSQL", end("PostgreSQL"), false).type, "text[]");
});

test("a MariaDB that has no uuid gets varchar(36), and that is said", () => {
  const before = (["10.4.34", "10.6.28", "10.7.1", "10.11.2", "11.4.14"] as const).map(v => newer("MariaDB", v));
  assert.deepEqual([...before, newer("MySQL", "9.7.4")], [[], ["inet6"], ["uuid", "inet6"], ["uuid", "inet4", "inet6"], ["uuid", "inet4", "inet6"], []]);
  const old = end("MariaDB", newer("MariaDB", "10.6.28")), say = "becomes varchar(36), as this version of MariaDB has no type uuid.";
  for (const from of ["PostgreSQL", "MariaDB"] as const) for (const held of [true, false]) assert.deepEqual(typeFor(col("c", "uuid"), from, old, held), { type: "varchar(36)", say });
  assert.deepEqual([typeFor(col("c", "inet4"), "MariaDB", old, false).type, typeFor(col("c", "inet6"), "MariaDB", old, false).type, typeFor(col("c", "uuid"), "PostgreSQL", { ...old, schema: null, types: [] }, false).type], ["varchar(45)", "inet6", "uuid"]);
});

test("defaults are said in the other engine's words, or left out", () => {
  const my = (v: string, type = "varchar(9)") => defaultFor(v, "postgres", "mariadb", type), pg = (v: string, type = "text") => defaultFor(v, "mariadb", "postgres", type);
  assert.deepEqual([my("'it''s'::character varying"), my("'a\\b'::text"), my("now()", "datetime(6)"), my("true", "tinyint(1)"), my("'x'::text", "longtext"), my("(0)::numeric", "decimal(9,2)"), my("NULL::text"), my("gen_random_uuid()"), my("lower('A'::text)")],
    ["'it''s'", "'a\\\\b'", "CURRENT_TIMESTAMP(6)", "1", "('x')", "0", "", null, null]);
  assert.deepEqual([pg("'a\\\\b'"), pg("current_timestamp()", "timestamp(0) with time zone"), pg("1", "boolean"), pg("'0'", "boolean"), pg("b'101'", "numeric(20,0)"), pg("(uuid())"), pg("'x'); DROP TABLE t; --'")], ["'a\\b'", "CURRENT_TIMESTAMP", "true", "false", "5", null, null]);
});

test("an enum stays held to its values", () => {
  const values = ["new", "it's", "a\\b", "A", "a"], c = col("mood", "mood", { values, default: "'it''s'::mood" });
  const my = makeTable(table([c]), "PostgreSQL", end("MySQL"), "t", "t").create[0];
  assert.match(my, /`mood` enum\('new','it''s','a\\\\b','A','a'\) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT 'it''s'/);
  const type = /enum\(.*?\)/.exec(my)![0];
  assert.deepEqual(valuesOf(type), values);
  const rule = `CHECK ("mood" IN ('new', 'it''s', 'a\\b', 'A', 'a'))`;
  assert.ok(makeTable(table([col("mood", type)]), "MySQL", end("PostgreSQL"), "t", "t").create[0].includes(`"mood" text ${rule}`));
  assert.ok(makeTable(table([c]), "PostgreSQL", end("PostgreSQL"), "t", "t").create[0].includes(rule));
  assert.ok(!makeTable(table([c]), "PostgreSQL", end("PostgreSQL", ["mood"]), "t", "t").create[0].includes("CHECK"));
  assert.equal(typeFor({ ...c, values: ["a "] }, "PostgreSQL", end("MariaDB"), false).type, "longtext");
  assert.equal(typeFor(col("s", "set('a','b')"), "MySQL", end("PostgreSQL"), false).only, undefined);
});

test("bytes only go where bytes are", () => {
  assert.equal(typeof carry("PostgreSQL", "bytea", "MariaDB", "longtext"), "string");
  assert.equal(typeof carry("MariaDB", "int", "PostgreSQL", "bytea"), "string");
  const w = carry("PostgreSQL", "bytea", "MariaDB", "longblob");
  assert.ok(typeof w !== "string" && w.write === "UNHEX(?)" && w.read('"a"') === `encode("a", 'hex')`);
});

test("a table is made whole, with what does not come along said", () => {
  const t = table([col("id", "bigint", { key: true, nullable: false, default: "nextval('s.t_id_seq'::regclass)" }), col("k", "text", { nullable: false, comment: "it's" }), col("g", "numeric", { fixed: "Its values are worked out by the database.", default: "(id * 2)" })],
    [index("t_pkey", ["id"], { key: true, unique: true }), index("t_k", ["k"], { unique: true }), index("odd", null)]);
  const m = makeTable(t, "PostgreSQL", end("MySQL"), "u", "t");
  assert.equal(m.create.join(), "CREATE TABLE `s`.`u` (\n  `id` bigint NOT NULL AUTO_INCREMENT,\n  `k` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'it''s',\n  `g` decimal(65,30),\n  PRIMARY KEY (`id`)\n) DEFAULT CHARSET=utf8mb4");
  assert.deepEqual([m.indexes, m.auto], [["CREATE UNIQUE INDEX `u_k` ON `s`.`u` (`k`)"], "id"]);
  assert.ok(["k:", "g:", "odd"].every(x => m.say.some(s => s.includes(x))), m.say.join("\n"));
  const p = makeTable(t, "PostgreSQL", end("PostgreSQL"), "u", "t");
  assert.match(p.create[0], /"id" bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL|"id" bigint +GENERATED/);
  assert.equal(p.create[1], `COMMENT ON COLUMN "s"."u"."k" IS 'it''s'`);
  // The words come from a server, and must not become more than a type.
  assert.throws(() => makeTable(table([col("a", "bigint); DROP TABLE x; --")]), "MySQL", end("MariaDB"), "u", "t"), /cannot have/);
  assert.ok(Buffer.byteLength(short("é".repeat(50))) <= 63);
});

test("tables that others refer to come first, also in a circle", () => {
  const refers: Record<string, string[]> = { bills: ["people", "gone"], people: ["people"], a: ["b"], b: ["a"] };
  assert.deepEqual(inOrder(["bills", "a", "people", "b"], n => refers[n]), ["people", "bills", "b", "a"]);
});
