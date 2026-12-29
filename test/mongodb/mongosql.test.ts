import { test } from "node:test";
import assert from "node:assert/strict";
import { translate } from "../../app/db/mongosql.ts";
import { Mistyped, readQuery } from "../../app/db/mongofind.ts";

const filter = (where: string) => translate(`select * from t where ${where}`).filter;
const fields = (what: string, from = "t") => translate(`select ${what} from ${from}`).fields;
const refused = (sql: string, re: RegExp, at?: number) => assert.throws(() => translate(sql), (e: unknown) => {
  assert.ok(e instanceof Mistyped, String(e));
  assert.match(e.message, re, sql);
  assert.equal(e.part, "sql");
  if (at !== undefined) assert.equal(e.at, at, `${sql}: ${e.message}`);
  return true;
});

test("fields, with other names and nested ones", () => {
  assert.deepEqual(translate("select id, name from users"), { collection: "users", filter: "", fields: "{ id: 1, name: 1, _id: 0 }", sort: "", skip: 0, limit: null, names: ["id", "name"], asksId: true, nulls: false, notes: [] });
  assert.equal(fields("*"), "");
  assert.equal(fields("*, a"), "");
  assert.equal(fields("u.*", "t u"), "");
  assert.equal(fields("_id, a"), "{ _id: 1, a: 1 }");
  assert.equal(fields("a.b, a.b.c.d.e as x, createdAt"), '{ "a.b": 1, x: "$a.b.c.d.e", createdAt: 1, _id: 0 }');
  assert.equal(fields("_id as id, a, a, a.b"), '{ id: "$_id", a: 1, _id: 0 }');
  assert.equal(fields("a as _id"), '{ _id: "$a" }');
  assert.equal(fields('`first name`, "a b".c as "x y", été'), '{ "first name": 1, "x y": "$a b.c", "été": 1, _id: 0 }');
  assert.deepEqual(translate("select b, a.c, a.d from t").names, ["b", "a"]);
});

test("the collection, and its name before a field", () => {
  assert.equal(translate("select * from fs.files").collection, "fs.files");
  assert.equal(translate("select * from `my users`;").collection, "my users");
  assert.equal(translate('select * from "Orders.2026"').collection, "Orders.2026");
  assert.equal(fields("u.name, u.a.b.c", "users as u"), '{ name: 1, "a.b.c": 1, _id: 0 }');
  assert.equal(fields("users.name", "users"), "{ name: 1, _id: 0 }");
  assert.equal(fields("users.name", "users u"), '{ "users.name": 1, _id: 0 }');
  assert.equal(fields("fs.files.length", "fs.files"), "{ length: 1, _id: 0 }");
});

test("comparing leaves out null and missing, as SQL does", () => {
  assert.equal(filter("a = 1 and b > 2.5 and c <= 'x'"), '{ a: 1, b: { $gt: 2.5 }, c: { $lte: "x" } }');
  assert.equal(filter("a <> 1"), "{ a: { $nin: [1, null] } }");
  assert.equal(filter("a != 1"), filter("not a = 1"));
  assert.equal(filter("5 < a"), "{ a: { $gt: 5 } }");
  assert.equal(filter("not a < 5"), "{ a: { $gte: 5 } }");
  assert.equal(filter("a in (1, 'x')"), '{ a: { $in: [1, "x"] } }');
  assert.equal(filter("a not in (1)"), "{ a: { $nin: [1, null] } }");
  assert.equal(filter("not (a in (1))"), "{ a: { $nin: [1, null] } }");
  assert.equal(filter("not a not in (1)"), "{ a: { $in: [1] } }");
  assert.equal(filter("a between 1 and 5"), "{ a: { $gte: 1, $lte: 5 } }");
  assert.equal(filter("a not between 1 and 5"), "{ $or: [{ a: { $lt: 1 } }, { a: { $gt: 5 } }] }");
  assert.equal(filter("a is null and b is not null"), "{ a: null, b: { $ne: null } }");
  assert.equal(filter("not a is null"), "{ a: { $ne: null } }");
});

test("and, or and not, with the brackets they need", () => {
  assert.equal(filter("a = 1 or b = 2 and c = 3"), "{ $or: [{ a: 1 }, { b: 2, c: 3 }] }");
  assert.equal(filter("a = 1 or b = 2 and c = 3 or d = 4 and e = 5"), "{ $or: [{ a: 1 }, { b: 2, c: 3 }, { d: 4, e: 5 }] }");
  assert.equal(filter("not (a = 1 or b = 2 and c = 3)"), "{ a: { $nin: [1, null] }, $or: [{ b: { $nin: [2, null] } }, { c: { $nin: [3, null] } }] }");
  assert.equal(filter("(a = 1 or b = 2) and c = 3"), "{ $or: [{ a: 1 }, { b: 2 }], c: 3 }");
  assert.equal(filter("a > 1 and a < 5 and a <> 3"), "{ $and: [{ a: { $gt: 1 } }, { a: { $lt: 5 } }, { a: { $nin: [3, null] } }] }");
  assert.equal(filter("(a = 1 or a = 2) and (b = 1 or b = 2)"), "{ $and: [{ $or: [{ a: 1 }, { a: 2 }] }, { $or: [{ b: 1 }, { b: 2 }] }] }");
  assert.equal(filter("not (a = 1 or b is null)"), "{ a: { $nin: [1, null] }, b: { $ne: null } }");
  assert.equal(filter("not (a = 1 and not b = 2)"), "{ $or: [{ a: { $nin: [1, null] } }, { b: 2 }] }");
  assert.equal(filter("a = 1 or a = 2 or a = 3"), "{ $or: [{ a: 1 }, { a: 2 }, { a: 3 }] }");
});

test("LIKE is about the whole text, and what is special in a pattern is not", () => {
  assert.equal(filter("a like 'La%'"), "{ a: /^La/ }");
  assert.equal(filter("a like '%mp'"), "{ a: /mp\\z/ }");
  assert.equal(filter("a like '%a.b(c)%'"), "{ a: /a\\.b\\(c\\)/ }");
  assert.equal(filter("a like 'a_c%e'"), "{ a: /^a.c.*e\\z/s }");
  assert.equal(filter("a like 'abc'"), '{ a: "abc" }');
  assert.equal(filter("a like '50\\%'"), '{ a: "50%" }');
  assert.equal(filter("a like '50\\%%'"), "{ a: /^50%/ }");
  assert.equal(filter("a like '%'"), "{ a: /^/ }");
  assert.equal(filter("a like 'a/b%'"), "{ a: /^a\\/b/ }");
  assert.equal(filter("a not like 'x%'"), "{ a: { $not: /^x/, $ne: null } }");
  assert.equal(filter("a not like 'x'"), '{ a: { $nin: ["x", null] } }');
});

test("a value comes through as it was typed", () => {
  assert.equal(filter("a = 9007199254740993 and b = -9007199254740993"), '{ a: NumberLong("9007199254740993"), b: NumberLong("-9007199254740993") }');
  assert.equal(filter("a = 5.0 and b = 1e3 and c = .5 and d = -5 and e = 0"), "{ a: Double(5), b: Double(1000), c: 0.5, d: -5, e: 0 }");
  assert.equal(filter("a = 'it''s \\n \"x\" `y` -- no'"), '{ a: "it\'s \\\\n \\"x\\" `y` -- no" }');
  assert.equal(filter("a = '' and b = '5' and c = TRUE and d = false"), '{ a: "", b: "5", c: true, d: false }');
  assert.equal(filter("a = ObjectId('65A1b2c3d4e5f60718293a4b')"), '{ a: ObjectId("65a1b2c3d4e5f60718293a4b") }');
  assert.equal(filter("a > isodate('2026-01-31') and b < date '2026-02-01'"), '{ a: { $gt: ISODate("2026-01-31T00:00:00.000Z") }, b: { $lt: ISODate("2026-02-01T00:00:00.000Z") } }');
  assert.equal(filter("a = NumberDecimal('0.1') and b = NumberLong(-5)"), '{ a: NumberDecimal("0.1"), b: NumberLong("-5") }');
  assert.equal(filter("`items.0.sku` = 'k'"), '{ "items.0.sku": "k" }');
  assert.equal(filter("a = 1 -- and b = 2\n and /* or */ c = 3"), "{ a: 1, c: 3 }");
  assert.equal(filter("q0 = 1 and `q1` = 'q2' and qq = 2"), '{ q0: 1, q1: "q2", qq: 2 }');
});

test("order, limit and offset", () => {
  const t = translate("select a as x, b from t order by x desc, b, a limit 5 offset 3");
  assert.deepEqual([t.sort, t.skip, t.limit], ["{ a: -1, b: 1 }", 3, 5]);
  assert.equal(t.nulls, true);
  assert.deepEqual(translate("select * from t order by a nulls first, b desc nulls last").nulls, false);
  assert.deepEqual([translate("select * from t offset 3").skip, translate("select * from t offset 3").limit, translate("select * from t limit 7").limit], [3, null, 7]);
});

test("a text that looks like something else is pointed out", () => {
  assert.match(translate("select * from t where _id = '65a1b2c3d4e5f60718293a4b'").notes[0]!, /write ObjectId\('65a1/);
  assert.match(translate("select * from t where d > '2026-01-01'").notes[0]!, /write ISODate\('2026-01-01'\)/);
  assert.match(translate("select `items.0.sku` from t").notes[0]!, /only in WHERE/);
});

test("what it cannot do is refused by its name", () => {
  for (const [sql, re] of [
    ["select count(distinct a) from t", /^DISTINCT/], ["select a, count(*) from t", /a has to be in GROUP BY/], ["select * from t group by a", /^\* does not go/], ["select a from t group by 1", /by a name/], ["select a from t group by lower(a)", /function lower/],
    ["select a from t where count(*) > 1", /goes after SELECT, HAVING/], ["select sum(a + 1) from t", /SUM takes one field/], ["select sum(*) from t", /SUM takes one field/], ["select max(a) over () from t", /^OVER/], ["select count(*) filter (where a = 1) from t", /^FILTER/], ["select group_concat(a) from t", /^GROUP_CONCAT/],
    ["select count(*), count(a) from t", /called count/], ["select a from t group by a having b = 1", /b has to be/], ["select a from t group by a order by b", /b has to be/], ["select count(`l.0`) from t", /by its place/], ["select a, a.b from t group by a, a.b", /called a/], ["select distinct a from t", /^DISTINCT/], ["select distinct on (a) a from t", /^DISTINCT/],
    ["select a from t join u on t.i = u.i", /^A join/], ["select a from t, u", /^More than one collection/], ["select a from t union select b from u", /^UNION/i], ["with x as (select 1) select * from x", /^WITH/],
    ["select a from (select a from t) x", /query inside/], ["select a from t where a in (select b from u)", /query inside/], ["select a from t where exists (select 1)", /query inside|EXISTS/], ["select a from t where not exists (select 1)", /EXISTS/],
    ["select a from t; drop table t", /one query/], ["delete from t", /not DELETE/], ["drop table t", /not DROP/], ["update t set a = 1", /not UPDATE/], ["insert into t (a) values (1)", /not INSERT/],
    ["select lower(a) from t", /function lower\(\)/], ["select a from t where lower(a) = 'x'", /function lower\(\)/], ["select a from t where a = now()", /function now\(\)/], ["select a + 1 from t", /^\+/], ["select a from t where a + 1 = 2", /^\+/],
    ["select a::text from t", /Changing a type/], ["select case when a = 1 then 2 end from t", /^CASE/], ["select 1 from t", /Only fields/], ["select 1", /which collection/], ["select a -> 'b' from t", /^->/],
    ["select a from t where a = b", /single quotes: 'b'/], ["select a from t where a = \"x\"", /single quotes: 'x'/], ["select a from t where a = null", /IS NULL/], ["select a from t where a in (1, null)", /NULL in a list/], ["select a from t where a is true", /= true/], ["select a from t where a", /a = true/],
    ["select a from t where a like 'x' escape '!'", /^ESCAPE/], ["select a from t where a ilike 'x'", /^ILIKE/], ["select a from t where (a, b) = (1, 2)", /list of values/], ["select a from t where 1 = 1", /side of a comparison/], ["select a from t where (a = 1) = true", /^=/],
    ["select *, a as b from t", /beside \*/], ["select a, b as a from t", /called a/], ["select a.b, c as a from t", /called a/], ["select a.* from t", /^a\.\*/], ["select a as `b.c` from t", /b\.c cannot/], ["select $x from t", /begins with \$/], ["select `a..b` from t", /not a field/],
    ["select a from t order by 1", /by a name/], ["select a from t order by a nulls last", /NULLS LAST/], ["select a from t order by lower(a)", /function lower/], ["select a from t limit 0", /LIMIT 0/], ["select a from t limit all", /whole number/], ["select a from t limit 1.5", /whole number/], ["select a from t limit 5 offset 99999999999", /whole number/],
    ["select a from t where a = 99999999999999999999", /too big.*NumberDecimal/], ["select a from t where a = 0.12345678901234567890", /rounded/], ["select a from t where a = ObjectId('x')", /24 digits/], ["select a from t where a = ISODate('2026-02-30')", /no such date/], ["select a from t where a = ObjectId(b)", /one value in quotes/],
    ["", /Write a SELECT/], ["-- x", /Write a SELECT/],
  ] as const) refused(sql, re);
});

test("a mistake says where it is, in what was typed", () => {
  refused("select a from t where a = 'it''s a long text' x", /"x" does not fit/, 46);
  refused("select a, from t", /does not fit/);
  refused("select a from t where a = 1 and", /too early/, 31);
  refused("select a from t where (a = 1", /not closed/, 22);
  refused("select a from t where a = 1)", /Nothing was opened/, 27);
  refused("select a from t where a = 'x", /text does not end/, 26);
  refused("select items[0].sku from t", /`items\.0\.sku`/, 12);
  refused("select a /* x", /comment/, 9);
  refused("select a from t where a = 0x1F", /not a number/, 26);
});

test("half of a query never takes long, and always ends in an answer or a mistake", () => {
  const s = "select u.a, `b c` as x from users u where not (a <> 1.5 or ((b in (1, 2) and c like 'x%'))) and d between 1 and 2 order by a desc limit 5 offset 2", began = Date.now();
  for (let i = 0; i <= s.length; i++) for (const t of [s.slice(0, i), s.slice(i), s.slice(0, i) + s.slice(i + 1)]) try { translate(t); } catch (e) { assert.ok(e instanceof Mistyped && e.at <= t.length, `${t}: ${e}`); }
  assert.ok(Date.now() - began < 8000, `${Date.now() - began} ms`);
  const one = Date.now();
  refused(`select a from t where ${"(".repeat(40)}a = 1`, /brackets in one another/);
  refused(`select a from t where ${"not (".repeat(6)}a = 1 x${")".repeat(6)}`, /"x"/);
  assert.ok(Date.now() - one < 1500);
});

test("what comes out is what a find reads", () => {
  const t = translate("select a as x from t where not (a like 'x/%' or b = 9007199254740993) order by x limit 3"), f = readQuery({ ...t, page: 0, size: 100 }, true);
  assert.deepEqual([f.filter.length, f.fields.length, f.sort.length, f.limit], [2, 2, 2, 3]);
  assert.equal(readQuery({ collection: "t", filter: "", fields: '{ _id: "$a" }', sort: "", page: 0, size: 100 }, true).way, 0);
  assert.equal(readQuery({ collection: "t", filter: "", fields: "{ _id: 1 }", sort: "", page: 0, size: 100 }, true).way, 1);
});

test("GROUP BY becomes steps, and nothing is in the filter then", () => {
  const steps = (sql: string) => { const t = translate(sql); assert.deepEqual([t.filter, t.fields, t.sort, t.skip, t.limit], ["", "", "", 0, null]); return t.steps!.map(s => `${s.op} ${s.text.replace(/\s+/g, " ")}`); };
  assert.equal(translate("select a from t").steps, undefined);
  assert.deepEqual(steps("select status, count(*) as n from t where x > 2 group by status having count(*) > 1 order by n desc limit 3 offset 2"),
    ["$match { x: { $gt: 2 } }", '$group { _id: "$status", n: { $sum: 1 } }', "$match { n: { $gt: 1 } }", "$sort { n: -1 }", "$skip 2", "$limit 3", '$project { _id: 0, status: "$_id", n: 1 }']);
  assert.deepEqual(steps("select u.a.b x, max(u.c) from t u group by u.a.b, d having max(c) > 1 and min(c) < 5"),
    ['$group { _id: { b: { $ifNull: [ "$a.b", null ] }, d: { $ifNull: [ "$d", null ] } }, max: { $max: "$c" }, min: { $min: "$c" } }', "$match { max: { $gt: 1 }, min: { $lt: 5 } }", '$project { _id: 0, x: "$_id.b", max: 1 }']);
  assert.deepEqual(steps("select _id, avg(`a b`) as _x from t group by _id"), ['$group { _id: "$_id", _x: { $avg: "$a b" } }', "$project { _id: 1, _x: 1 }"]);
  assert.deepEqual(translate("select b, count(*) n, a from t group by a, b").names, ["b", "n", "a"]);
  assert.match(translate("select count(*) from t").notes.join(), /not a 0/);
});
