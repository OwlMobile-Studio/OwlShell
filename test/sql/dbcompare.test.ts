import test from "node:test";
import assert from "node:assert/strict";
import { copiedAtFirst, isBackup, pairUp, partsOf, sameColumn, sizeOf, todosOf, sayColumn, sayIndex, typeOf } from "../../app/renderer/src/features/sql/dbcompare.ts";
import { backupName } from "../../app/db/shape.ts";
import type { Structure, StructureColumn, StructureIndex } from "../../app/types/db.ts";

const col = (name: string, type = "text", over: Partial<StructureColumn> = {}): StructureColumn => ({ name, type, nullable: true, default: "", key: false, ...over });
const index = (name: string, columns: string[] | null, over: Partial<StructureIndex> = {}): StructureIndex => ({ name, shown: columns ? columns.join(", ") : "(lower(a))", columns, unique: false, method: "btree", key: false, ...over });
const made = (over: Partial<Structure> = {}): Structure => ({ view: false, columns: [], indexes: [], types: [], methods: [], ...over });

test("tables are matched by their names, on whichever side they are", () => {
  assert.deepEqual(pairUp(["b", "a"], ["c", "b"]), [{ here: "a", there: null }, { here: "b", there: "b" }, { here: null, there: "c" }]);
  assert.deepEqual(pairUp(["A"], ["a"]).length, 2);
});

test("types that hold the same are the same between two products, and only there", () => {
  const same = [["character varying(20)", "varchar(20)"], ["bigint", "bigint(20)"], ["integer", "int(11)"], ["numeric(12,2)", "decimal(12,2)"], ["boolean", "tinyint(1)"], ["timestamp with time zone", "datetime"],
    ["timestamp(3) without time zone", "datetime(3)"], ["timestamp with time zone", "timestamp"], ["jsonb", "json"], ["bytea", "longblob"], ["double precision", "double"], ["real", "float"], ["text", "longtext"], ["character(2)", "char(2)"]];
  for (const [a, b] of same) assert.ok(sameColumn(col("c", a), col("c", b), false) && !sameColumn(col("c", a), col("c", b), true), `${a}: ${typeOf(a)}, ${b}: ${typeOf(b)}`);
  for (const [a, b] of [["varchar(20)", "varchar(30)"], ["bigint", "bigint(20) unsigned"], ["bigint", "integer"], ["tinyint(1)", "tinyint(4)"], ["decimal(12,2)", "decimal(12,3)"], ["integer[]", "integer"], ["text", "varchar(200)"]])
    assert.ok(!sameColumn(col("c", a), col("c", b), false), `${a}: ${typeOf(a)}, ${b}: ${typeOf(b)}`);
});

test("defaults are the same however each product writes them", () => {
  const eq = (a: string, b: string, one = false) => sameColumn(col("c", "text", { default: a }), col("c", "text", { default: b }), one);
  for (const [a, b] of [["'it''s'::character varying", "'it''s'"], ["now()", "current_timestamp()"], ["CURRENT_TIMESTAMP", "now()"], ["false", "0"], ["0", "0.00"], ["1.50", "1.5"], ["'5'::numeric", "5"]]) assert.ok(eq(a, b) && !eq(a, b, true), `${a}, ${b}`);
  for (const [a, b] of [["", "''"], ["1", "10"], ["10", "100"], ["'a'", "'b'"], ["1", ""]]) assert.equal(eq(a, b), a === "" && b === "''", `${a}, ${b}`);
  // Each has a sequence of its own, by another name.
  assert.ok(eq("nextval('a_id_seq'::regclass)", "nextval('b_id_seq'::regclass)", true));
  assert.ok(sameColumn(col("id", "bigint", { default: "nextval('a'::regclass)" }), col("id", "bigint(20)", { auto: true }), false));
});

test("every part that differs is told, with both sides as they are", () => {
  const fk = (table: string) => ({ schema: "s", table, column: "id" });
  const a = made({ columns: [col("id", "bigint", { key: true, nullable: false }), col("of", "bigint", { fk: fk("orders") }), col("gone"), col("same")], indexes: [index("pk", ["id"], { key: true }), index("by_of", ["of"]), index("odd", null)] });
  const b = made({ columns: [col("id", "bigint", { key: true, nullable: false }), col("of", "bigint", { fk: fk("bills") }), col("same"), col("new", "text", { comment: "it's" })], indexes: [index("by_of", ["of"], { unique: true }), index("odd", null)] });
  assert.deepEqual(partsOf(a, b, true).filter(p => !p.same).map(({ kind, name, here, there }) => [kind, name, here, there]), [
    ["column", "of", "bigint REFERENCES orders (id)", "bigint REFERENCES bills (id)"], ["column", "gone", "text", null], ["column", "new", null, "text COMMENT 'it''s'"], ["index", "by_of", "(of)", "unique (of)"]]);
  assert.ok(partsOf(a, a, true).every(p => p.same));
  assert.equal(sayColumn(a.columns[0]), "bigint NOT NULL PRIMARY KEY");
  assert.deepEqual([sayIndex(index("i", ["a", "b"], { method: "hash" })), sayIndex(index("i", null))], ["(a, b) hash", "(lower(a))"]);
});

test("views are compared by their query, within one product", () => {
  const v = (definition?: string) => made({ view: true, columns: [col("a")], definition });
  assert.deepEqual([partsOf(v("SELECT 1"), v("SELECT 1 "), true), partsOf(v("SELECT 1"), v("SELECT 2"), true), partsOf(v("SELECT 1"), v("select 1"), false)].map(p => p.filter(x => !x.same).map(x => x.kind)), [[], ["query"], []]);
  assert.deepEqual(partsOf(v("SELECT 1"), made(), true), [{ kind: "kind", name: "", here: "view", there: "table", same: false }]);
});

const brief = (m: Parameters<typeof todosOf>[0]) => todosOf(m, "s").map(t => `${t.table}: ${t.what} ${t.name}${t.change ? "" : " no"}${t.loses ? " loses" : ""}`);

test("what is to be done comes in an order that works, and says what takes values with it", () => {
  const refers = (table: string) => col("of", "bigint", { fk: { schema: "s", table, column: "id" } });
  const from = made({ columns: [col("a", "bigint"), col("new")], indexes: [index("on_new", ["new"]), index("both", ["a"], { unique: true })] });
  const to = made({ columns: [col("a", "int"), col("old")], indexes: [index("on_old", ["old"]), index("both", ["a"])] });
  assert.deepEqual(brief([{ name: "gone", from: null, to }, { name: "t", from, to }, { name: "child", from: made({ columns: [refers("parent")] }), to: null }, { name: "parent", from: made({ columns: [col("id", "bigint", { key: true })] }), to: null }]),
    ["parent: create ", "child: create ", "t: remove index on_old", "t: add column new", "t: change column a loses", "t: add index on_new", "t: change index both", "t: remove column old loses", "gone: drop  loses"]);
  assert.deepEqual(brief([{ name: "t", from, to: from }, { name: "v", from: made({ view: true }), to: null }, { name: "w", from: null, to: made({ view: true }) }]), []);
});

test("what cannot be changed here is told, and never half done in silence", () => {
  const one = (a: StructureColumn | null, b: StructureColumn | null) => todosOf([{ name: "t", from: made({ columns: a ? [a] : [] }), to: made({ columns: b ? [b] : [] }) }], "s")[0];
  assert.match(one(col("c", "text", { comment: "x" }), col("c")).why, /comment cannot/);
  const part = one(col("c", "varchar(9)", { comment: "x" }), col("c"));
  assert.ok(part.change && /comment stays/.test(part.notes[0]));
  assert.ok(!one(null, col("c", "text", { key: true })).change && !one(col("c", "text", { fixed: "x" }), null).change);
  const t = todosOf([{ name: "t", from: made({ columns: [col("id", "bigint", { default: "nextval('s.t_id_seq'::regclass)", key: true })], indexes: [index("pk", ["id"], { key: true }), index("i", ["id"]), index("odd", null)] }), to: null }], "s")[0];
  assert.ok(t.change?.to.what === "table" && t.change.to.columns[0].auto && t.change.to.columns[0].default === "" && t.change.also?.length === 1 && t.notes.some(n => /index odd/.test(n)));
});

test("sizes are told in MB or GB, and copies have names that fit", () => {
  const M = 1024 ** 2;
  assert.deepEqual([null, 0, M, 350.4 * M, 1024 * M, 12.34 * 1024 * M].map(sizeOf), ["size not known", "less than 1 MB", "about 1 MB", "about 350 MB", "about 1 GB", "about 12.3 GB"]);
  // Big tables are not copied unless you say so, and it is their sum that counts.
  assert.deepEqual([[500, 500], [500, 524]].map(l => copiedAtFirst(l.map((n, i) => ({ table: `t${i}`, bytes: n * M })))), [["t0", "t1"], []]);
  const at = new Date(2026, 11, 5, 9, 8, 7);
  assert.equal(backupName("orders", at), "orders_backup_20261205_090807");
  for (const n of ["x".repeat(63), "é".repeat(40), "😀".repeat(16)]) { const b = backupName(n, at); assert.ok(Buffer.byteLength(b) <= 63 && isBackup(b) && !b.includes("\ufffd"), b); }
  assert.ok(!isBackup("orders_backup"));
});
