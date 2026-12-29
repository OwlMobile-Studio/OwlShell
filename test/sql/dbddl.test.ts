import { test } from "node:test";
import assert from "node:assert/strict";
import { mariadbDdl as my, piece, postgresDdl as pg, readCreate, readView, type Column, type Index } from "../../app/db/ddl.ts";
import type { ColumnShape, IndexShape, NewColumn, SequenceMade, SequenceShape, ViewShape } from "../../app/types/db.ts";

const at = { schema: "shop", table: "orders" };
const col = (name: string, over: Partial<Column> = {}): Column => ({ name, type: "text", nullable: true, default: "", key: false, ...over });
const to = (c: Column, over: Partial<ColumnShape> = {}): ColumnShape => ({ what: "column", was: c.name, name: c.name, type: c.type, nullable: c.nullable, default: c.default, ...over });
const fresh = (over: Partial<ColumnShape>): ColumnShape => ({ what: "column", was: null, name: "n", type: "int", nullable: true, default: "", ...over });
const ix = (name: string, over: Partial<Index> = {}): Index => ({ name, shown: "a", columns: ["a"], uses: ["a"], unique: false, method: "btree", key: false, ...over });
const toIx = (i: Index, over: Partial<IndexShape> = {}): IndexShape => ({ what: "index", was: i.name, name: i.name, columns: i.columns, unique: i.unique, method: i.method, ...over });

test("a type or a default is one piece, and cannot end the statement", () => {
  for (const ok of ["numeric(12, 2)", "enum('a;b','--c')", "'it''s, (fine'", "now()", "nextval('a_seq'::regclass)", "-1", "(1 - -2)", '"My type"[]', ""]) for (const m of [true, false]) assert.equal(piece(` ${ok} `, m, "type"), ok);
  for (const bad of ["int; DROP TABLE x", "int, DROP COLUMN b", "int -- ", "int--", "int /* x */", "int)", "f(1", "'open", "(1 -- )\n)", "(1 /* ) */", "a\0b", "f(1;2)"])
    for (const m of [true, false]) assert.throws(() => piece(bad, m, "type"), bad);
  assert.throws(() => piece("int # x", true, "type"));
  assert.throws(() => piece("$$'$$ , DROP COLUMN a --'", false, "default"));
  assert.throws(() => piece("a$x$b", false, "default"));
  assert.equal(piece("'\\', x'", true, "default"), "'\\', x'");                 // still in the text, for MySQL
  assert.throws(() => piece("'\\', x", false, "default"), /comma/);               // and not for PostgreSQL
  assert.equal(piece("E'\\', x'", false, "default"), "E'\\', x'");
});

test("PostgreSQL: a column is added and changed, a step for each thing", () => {
  assert.deepEqual(pg.column(at, null, fresh({ name: 'a"b', nullable: false, default: "0" })), ['ALTER TABLE "shop"."orders" ADD COLUMN "a""b" int NOT NULL DEFAULT 0']);
  const c = col("status", { type: "character varying(20)", default: "'open'::character varying" });
  assert.deepEqual(pg.column(at, c, to(c)), []);
  const a = 'ALTER TABLE "shop"."orders" ALTER COLUMN "status"';
  assert.deepEqual(pg.column(at, c, to(c, { name: "state", nullable: false, default: "" })), [`${a} DROP DEFAULT`, `${a} SET NOT NULL`, 'ALTER TABLE "shop"."orders" RENAME COLUMN "status" TO "state"']);
  assert.deepEqual(pg.column(at, c, to(c, { type: "mood", default: "'ok'" })), [`${a} DROP DEFAULT`, `${a} TYPE mood USING "status"::mood`, `${a} SET DEFAULT 'ok'`]);
  // Never cut to fit.
  assert.deepEqual(pg.column(at, col("status"), to(col("status"), { type: "varchar(5)" })), [`${a} TYPE varchar(5) USING "status"::text`]);
  const own = col("status", { collation: 'pg_catalog."C"' });
  assert.deepEqual(pg.column(at, own, to(own, { type: "varchar(5)" })), [`${a} TYPE varchar(5) COLLATE pg_catalog."C" USING "status"::text`]);
  assert.deepEqual(pg.column(at, own, to(own, { type: "int" })), [`${a} TYPE int USING "status"::int`]);
  assert.deepEqual(pg.drop(at, "column", c), ['ALTER TABLE "shop"."orders" DROP COLUMN "status"']);
});

test("PostgreSQL: an index, and one that is a rule of the table", () => {
  const i = ix("i"), rule = ix("u", { unique: true, constraint: true }), odd = ix("o", { columns: null });
  assert.deepEqual(pg.index(at, null, { ...toIx(i), was: null, columns: ["a", "b"], unique: true }), ['CREATE UNIQUE INDEX "i" ON "shop"."orders" ("a", "b")']);
  assert.deepEqual(pg.index(at, i, toIx(i, { name: "j" })), ['ALTER INDEX "shop"."i" RENAME TO "j"']);
  assert.deepEqual(pg.index(at, i, toIx(i, { method: "gin" })), ['DROP INDEX "shop"."i"', 'CREATE INDEX "i" ON "shop"."orders" USING "gin" ("a")']);
  assert.deepEqual(pg.index(at, rule, toIx(rule, { columns: ["b"] })), ['ALTER TABLE "shop"."orders" DROP CONSTRAINT "u"', 'ALTER TABLE "shop"."orders" ADD CONSTRAINT "u" UNIQUE ("b")']);
  assert.deepEqual(pg.index(at, odd, toIx(odd, { name: "p" })), ['ALTER INDEX "shop"."o" RENAME TO "p"']);
  for (const d of [pg, my]) {
    assert.throws(() => d.index(at, odd, toIx(odd, { columns: ["a"] })), /more to this index/);
    assert.throws(() => d.index(at, ix("p", { key: true }), toIx(i)), /primary key/);
    assert.throws(() => d.index(at, i, toIx(i, { columns: [] })), /needs a column/);
    assert.throws(() => d.index(at, i, toIx(i, { method: "btree (a); --" })), /not a kind/);
  }
});

const CREATE = [
  "CREATE TABLE `orders` (",
  "  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT COMMENT 'it''s, \\\\ the `number`',",
  "  `sta``tus` enum('a,b','c)') CHARACTER SET latin1 COLLATE latin1_bin NOT NULL DEFAULT 'c)' COMMENT 'state',",
  "  `at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),",
  "  `doc` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`doc`) and `doc` <> '`doc`'),",
  "  `twice` int(11) GENERATED ALWAYS AS (`id` * 2) VIRTUAL,",
  "  `hid` int DEFAULT (1 + 2) /*!80023 INVISIBLE */,",
  "  `odd` int SOMETHING NEW,",
  "  PRIMARY KEY (`id`),",
  "  UNIQUE KEY `u` (`at`,`id`) USING HASH,",
  "  KEY `cut` (`doc`(10),`id`),",
  "  KEY `call` ((lower(`sta``tus`))),",
  "  FULLTEXT KEY `ft` (`doc`) /*!50100 WITH PARSER `ngram` */ ,",
  "  FULLTEXT KEY `words` (`doc`),",
  "  CONSTRAINT `fk` FOREIGN KEY (`id`) REFERENCES `x` (`id`)",
  ") ENGINE=InnoDB COMMENT='  `not` a column'",
].join("\n");
const read = readCreate(CREATE), made = (n: string): Column => ({ ...col(n), ...read.columns.get(n) });

test("MariaDB and MySQL: a table is read as the server writes it", () => {
  assert.deepEqual([...read.columns.keys()], ["id", "sta`tus", "at", "doc", "twice", "hid"]);
  assert.deepEqual([made("id").type, made("id").auto, made("id").comment, made("id").nullable], ["bigint(20) unsigned", true, "it's, \\ the `number`", false]);
  assert.deepEqual([made("sta`tus").type, made("sta`tus").default], ["enum('a,b','c)')", "'c)'"]);
  assert.deepEqual([made("at").default, made("at").nullable, made("doc").default], ["current_timestamp()", true, ""]);
  assert.ok(made("twice").fixed && !made("hid").fixed);
  assert.deepEqual(read.indexes.map(i => [i.name, i.columns, i.unique, i.method, i.uses]), [
    ["PRIMARY", ["id"], true, "btree", ["id"]], ["u", ["at", "id"], true, "hash", ["at", "id"]], ["cut", null, false, "btree", ["doc", "id"]],
    ["call", null, false, "btree", ["sta`tus"]], ["ft", null, false, "fulltext", ["doc"]], ["words", ["doc"], false, "fulltext", ["doc"]]]);
});

test("MariaDB and MySQL: what the form does not show is kept", () => {
  const change = (n: string, over: Partial<ColumnShape>) => { const c = made(n), [sql, ...more] = my.column(at, c, to(c, over)); assert.equal(more.length, 0); return sql?.replace("ALTER TABLE `shop`.`orders` CHANGE COLUMN ", ""); };
  assert.equal(change("id", {}), undefined);
  assert.equal(change("id", { name: "nr" }), "`id` `nr` bigint(20) unsigned NOT NULL AUTO_INCREMENT COMMENT 'it''s, \\\\ the `number`'");
  assert.equal(change("sta`tus", { nullable: true, default: "" }), "`sta``tus` `sta``tus` enum('a,b','c)') CHARACTER SET latin1 COLLATE latin1_bin COMMENT 'state'");
  assert.equal(change("sta`tus", { type: "int", default: "0" }), "`sta``tus` `sta``tus` int NOT NULL DEFAULT 0 COMMENT 'state'");
  assert.equal(change("at", { nullable: false }), "`at` `at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()");
  assert.equal(change("at", { default: "" }), "`at` `at` timestamp NULL ON UPDATE current_timestamp()");
  assert.equal(change("at", { type: "date", default: "" }), "`at` `at` date");
  assert.equal(change("doc", { name: "d" }), "`doc` `d` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin CHECK (json_valid(`d`) and `d` <> '`doc`')");
  assert.equal(change("hid", { name: "h" }), "`hid` `h` int DEFAULT (1 + 2) /*!80023 INVISIBLE */");
  assert.throws(() => my.column(at, col("odd"), to(col("odd"), { name: "o" })), /cannot read/);
});

test("MariaDB and MySQL: a call as a default is in brackets, and an index changes in one statement", () => {
  const add = (type: string, value: string) => my.column(at, null, fresh({ type, default: value }))[0].split(" DEFAULT ")[1];
  for (const v of ["0", "-1.5", "'a (b)'", "NULL", "now()", "CURRENT_TIMESTAMP(6)", "current_timestamp on update current_timestamp", "(uuid())"]) assert.equal(add("varchar(9)", v), v);
  assert.equal(add("char(36)", "uuid()"), "(uuid())");
  assert.equal(add("text", "'x'"), "('x')");
  const i = ix("i");
  assert.deepEqual(my.index(at, i, toIx(i, { unique: true })), ["ALTER TABLE `shop`.`orders` DROP INDEX `i`, ADD UNIQUE INDEX `i` (`a`)"]);
  assert.deepEqual(my.index(at, i, toIx(i, { name: "j" })), ["ALTER TABLE `shop`.`orders` RENAME INDEX `i` TO `j`"]);
  assert.deepEqual(my.index(at, null, { ...toIx(i), was: null, method: "fulltext" }), ["CREATE FULLTEXT INDEX `i` ON `shop`.`orders` (`a`)"]);
  assert.deepEqual(my.drop(at, "index", i), ["DROP INDEX `i` ON `shop`.`orders`"]);
});

const view = (over: Partial<ViewShape> = {}): ViewShape => ({ what: "view", was: "v", name: "v", query: "SELECT 1", ...over });
test("a view is replaced with all that was said of it", () => {
  assert.deepEqual(pg.view(at, null, view({ was: null, query: " SELECT 1; " })), ['CREATE VIEW "shop"."v" AS\nSELECT 1']);
  assert.deepEqual(pg.view(at, { query: "SELECT 2", head: "security_invoker='true'" }, view({ name: "w" })),
    [`CREATE OR REPLACE VIEW "shop"."v" WITH (security_invoker='true') AS\nSELECT 1`, 'ALTER VIEW "shop"."v" RENAME TO "w"']);
  assert.deepEqual(pg.view(at, { query: "SELECT 1", material: true }, view({ name: "w" })), ['ALTER MATERIALIZED VIEW "shop"."v" RENAME TO "w"']);
  assert.throws(() => pg.view(at, { query: "SELECT 2", material: true }, view()), /stored/);
  const head = readView("CREATE ALGORITHM=MERGE DEFINER=`a VIEW `` b`@`%` SQL SECURITY INVOKER VIEW `shop`.`v` (`x)`,`y`) AS select 1");
  assert.deepEqual(head, { head: "ALGORITHM=MERGE DEFINER=`a VIEW `` b`@`%` SQL SECURITY INVOKER", names: "(`x)`,`y`)" });
  assert.deepEqual(my.view(at, { query: "select 2", ...head, tail: "WITH LOCAL CHECK OPTION" }, view({ query: "select 1 -- x", name: "w" })),
    [`CREATE OR REPLACE ${head!.head} VIEW \`shop\`.\`v\` ${head!.names} AS\nselect 1 -- x\nWITH LOCAL CHECK OPTION`, "RENAME TABLE `shop`.`v` TO `shop`.`w`"]);
  for (const d of [pg, my]) for (const query of ["", " ;", "-- x", "SELECT 1; DROP TABLE a"]) assert.throws(() => d.view(at, null, view({ was: null, query })));
});

test("a sequence is only put back when you say so", () => {
  const made: SequenceMade = { next: "51", step: "1", min: "1", max: "9223372036854775807", cycle: false };
  const to = (over: Partial<SequenceShape> = {}): SequenceShape => ({ what: "sequence", was: "s", name: "s", step: made.step, min: made.min, max: made.max, cycle: false, next: null, ...over });
  assert.deepEqual([pg.sequence(at, { ...made, next: "60" }, to()), my.sequence(at, made, to())], [[], []]);
  assert.deepEqual(pg.sequence(at, made, to({ next: "9007199254740993", max: "", cycle: true, name: "t" })),
    ['ALTER SEQUENCE "shop"."s" NO MAXVALUE RESTART WITH 9007199254740993 CYCLE', 'ALTER SEQUENCE "shop"."s" RENAME TO "t"']);
  assert.deepEqual(my.sequence(at, null, to({ was: null, next: "1", min: "", max: "" })), ["CREATE SEQUENCE `shop`.`s` INCREMENT BY 1 START WITH 1"]);
  for (const bad of ["1; DROP", "", "1.5", "x"]) assert.throws(() => pg.sequence(at, made, to({ step: bad })), /whole number/);
  for (const bad of ["1 CYCLE", ""]) assert.throws(() => my.sequence(at, made, to({ next: bad })), /whole number/);
});

test("a new table, with its key and what it refers to", () => {
  const c = (name: string, over: Partial<NewColumn> = {}): NewColumn => ({ name, type: "int", key: false, auto: false, nullable: true, default: "", refers: null, ...over });
  const columns = [c("id", { type: "bigint", key: true, auto: true, default: "ignored" }), c("of", { nullable: false, refers: { table: "orders", column: "id" } }), c("at", { type: "timestamp" }), c("code", { default: "f(1)" })];
  assert.deepEqual(pg.table(at, { what: "table", was: null, name: "t", columns }), [`CREATE TABLE "shop"."t" (
  "id" bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  "of" int NOT NULL,
  "at" timestamp,
  "code" int DEFAULT f(1),
  PRIMARY KEY ("id"),
  FOREIGN KEY ("of") REFERENCES "shop"."orders" ("id")
)`]);
  assert.match(my.table(at, { what: "table", was: null, name: "t", columns })[0], /`id` bigint NOT NULL AUTO_INCREMENT,\n  `of` int NOT NULL,\n  `at` timestamp NULL,\n  `code` int DEFAULT \(f\(1\)\),/);
  assert.throws(() => pg.table(at, { what: "table", was: null, name: "t", columns: [c("a", { type: "int, b int" })] }), /comma/);
  assert.throws(() => pg.table(at, { what: "table", was: null, name: "t", columns: [] }), /needs a column/);
});
