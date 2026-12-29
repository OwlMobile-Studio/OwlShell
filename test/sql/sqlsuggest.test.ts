// What the SQL editor suggests. The caret is at the |.
import test from "node:test";
import assert from "node:assert/strict";
import { quoteName, suggest, type Names } from "../../app/renderer/src/features/database/sqlsuggest.ts";
import { functions } from "../../app/renderer/src/features/database/sqlwords.ts";
import type { DbColumn } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";

const col = (name: string, fk?: [string, string, string?]): DbColumn => ({ name, type: "int", kind: "number", key: name === "id", ...(fk ? { fk: { schema: fk[2] || "public", table: fk[0], column: fk[1] } } : {}) });
const HAS: Record<string, DbColumn[]> = {
  "public.orders": [col("id"), col("customer_id", ["customers", "id"]), col("total"), col("order"), col("Placed At")],
  "public.customers": [col("id"), col("name"), col("city")],
  "public.order_items": [col("id"), col("order_id", ["orders", "id"]), col("qty")],
  "public.Big Table": [col("id")],
  "sales.leads": [col("id"), col("source"), col("customer_id", ["customers", "id"])],
};
const names = (asked: string[] = []): Names => ({
  tables: Object.keys(HAS).map(k => ({ schema: k.split(".")[0], name: k.split(".")[1], kind: "table" as const, shown: k.startsWith("public.") })), schemas: ["public", "sales"],
  columns: (s, t) => { asked.push(`${s}.${t}`); return HAS[`${s}.${t}`] || null; } });
const at = (sql: string, engine: SqlEngine = "postgres", asked = false, n = names()) => { const i = sql.indexOf("|"); return suggest(sql.slice(0, i) + sql.slice(i + 1), i, engine, n, asked); };
const inserts = (sql: string, engine: SqlEngine = "postgres", asked = false) => (at(sql, engine, asked)?.list || []).map(s => s.insert);
const first = (sql: string, engine: SqlEngine = "postgres", asked = false) => inserts(sql, engine, asked)[0];
const has = (sql: string, ...want: string[]) => { const l = inserts(sql); for (const w of want) assert.ok(l.includes(w), `${sql}: ${w} is not in ${l.slice(0, 12).join(", ")}`); };
const none = (sql: string, engine: SqlEngine = "postgres", asked = true) => assert.deepEqual(inserts(sql, engine, asked), [], sql);

test("a statement begins with a word of SQL, and FROM comes behind what is selected", () => {
  assert.equal(first("s|"), "SELECT");
  assert.equal(first("select 1; del|"), "DELETE FROM");
  assert.equal(first("SELECT * fr|"), "FROM");
  assert.equal(first("select * fr|"), "from");                                     // written small, as the rest is
  assert.equal(first("SELECT id FROM orders wh|"), "WHERE");
  assert.equal(first("SELECT id FROM orders WHERE id = 1 an|"), "AND");
  assert.equal(first("SELECT id FROM orders ORDER BY id de|"), "DESC");
});
test("tables where one is due", () => {
  assert.equal(first("select * from ord|"), "orders");
  has("select * from |", "orders", "customers", '"Big Table"', "sales.leads", "sales");
  assert.deepEqual(inserts("select * from\n|"), []);                               // a new line is not a question
  assert.equal(first("select * from orders, cu|"), "customers");
  assert.equal(first("update cu|"), "customers");
  assert.equal(first("insert into cu|"), "customers");
  assert.equal(first("delete from cu|"), "customers");
  assert.equal(first("select * from lea|"), "sales.leads");
  assert.equal(first("select * from sales.|"), "leads");
  assert.equal(first('select * from "Bi|'), '"Big Table"');
  assert.equal(first("with recent as (select 1) select * from re|"), "recent");
  assert.equal(first("select * from (select * from cus|) x"), "customers");
});
test("a table that a foreign key leads to comes first", () => {
  assert.deepEqual(inserts("select * from orders o join |").slice(0, 1), ["customers"]);
  assert.match(at("select * from orders o join |")!.list[0].note, /linked/);
});
test("columns of the tables in the query, also of those behind the caret", () => {
  assert.equal(first("select to| from orders"), "total");
  assert.equal(first("select * from orders where cust|"), "customer_id");
  assert.equal(first("select * from orders where total > 1 and cus|"), "customer_id");
  assert.equal(first("select id, to| from orders"), "total");
  assert.equal(first("select sum(to|) from orders"), "total");
  assert.equal(first("select * from orders order by to|"), "total");
  assert.equal(first("select * from sales.leads where so|"), "source");
  assert.equal(first("select to|tal from orders"), "total");
  assert.deepEqual([at("select to|tal from orders")!.from, at("select to|tal from orders")!.to], [7, 12]);
});
test("behind a dot only what is in it", () => {
  assert.deepEqual(inserts("select o.| from orders o"), ["id", "customer_id", "total", '"order"', '"Placed At"']);
  assert.deepEqual(inserts("select c.na| from orders o join customers c on c.id = o.customer_id"), ["name"]);
  assert.deepEqual(inserts("select customers.ci| from customers"), ["city"]);
  assert.deepEqual(inserts("select sales.leads.so|"), ["source"]);
  none("select x.| from orders o");
  none("select 1.|");
});
test("names that need it are quoted", () => {
  assert.equal(first("select ord| from orders"), '"order"');
  assert.equal(first("select plac| from orders", "mariadb"), "`Placed At`");
  assert.equal(first('select "pl| from orders'), '"Placed At"');
  assert.equal(quoteName('a"b', "postgres"), '"a""b"');
  assert.equal(quoteName("Orders", "postgres"), '"Orders"');
  assert.equal(quoteName("Orders", "mariadb"), "Orders");
  assert.equal(quoteName("rank", "mariadb"), "`rank`");
});
test("a column that two tables have says whose it is", () => {
  const l = inserts("select i| from orders o join customers c on c.id = o.customer_id");
  assert.deepEqual(l.slice(0, 2), ["o.id", "c.id"]);
  assert.equal(first("select cit| from orders o join customers c on c.id = o.customer_id"), "city");
});
test("ON begins with the foreign key, whichever side has it", () => {
  assert.equal(first("select * from orders o join customers c on |"), "c.id = o.customer_id");
  assert.equal(first("select * from customers c join orders o on |"), "o.customer_id = c.id");
  assert.equal(first("select * from orders o join order_items i on |"), "i.order_id = o.id");
  assert.equal(first("select * from orders join customers on |"), "customers.id = orders.customer_id");
  assert.equal(first("SELECT * FROM Orders O JOIN customers c ON |"), "c.id = O.customer_id");
  assert.equal(first("select * from orders o join customers c on c.na|"), "name");
});
test("inserting and updating", () => {
  has("insert into orders (|) values (1)".replace("(|", "(t|"), "total");
  assert.equal(first("insert into orders (id, to|"), "total");
  assert.equal(first("update orders set to|"), "total");
  assert.equal(first("update orders set total = 1, cus|"), "customer_id");
  assert.equal(first("update orders o set total = o.|"), "id");
  assert.equal(first("insert into orders (id) values (1) on conflict (id) do update set to|"), "total");
});
test("a query in brackets sees out, and is not seen into", () => {
  assert.equal(first("select * from orders o where exists (select 1 from customers c where c.id = o.cu|)"), "customer_id");
  none("select c.| from orders o where exists (select 1 from customers c)");
  none("select o.| from customers union select 1 from orders o");
  assert.equal(first("select 1 from customers union select to| from orders"), "total");
});
test("functions, with the caret between the brackets", () => {
  const s = at("select coal| from orders")!.list[0];
  assert.deepEqual([s.insert, s.back, s.note], ["coalesce()", 1, "a, b, \u2026"]);
  assert.equal(at("select now|")!.list[0].back, undefined);
  assert.equal(first("select ifn|", "mariadb"), "ifnull()");
  assert.ok(!inserts("select ifn|").includes("ifnull()"));
});
test("nothing where nothing can be known", () => {
  none("select 'or| from orders");
  none("select 1 -- or|");
  none("select /* or|");
  none("select $$ or|");
  none("select 12|");
  none("select total as t| from orders");
  assert.deepEqual(inserts("select * from orders o|"), []);                        // it may be its name
  assert.deepEqual(inserts("select |"), []);                                       // unless it is asked for
  has("select extract(year from i|) from orders", "id");
  assert.equal(first("select * from orders where id is distinct from to|"), "total");
});
test("only the tables that are named are asked for", () => {
  const asked: string[] = [];
  at("select to| from orders o where exists (select 1 from customers)", "postgres", false, names(asked));
  assert.deepEqual([...new Set(asked)], ["public.orders"]);
});
test("text cut off anywhere does no harm", () => {
  const sql = "with a as (select id, count(*) n from \"Big Table\" group by 1) insert into sales.leads (id, source) select o.id, 'it''s' || $$x$$ from orders o left join lateral (select * from a) z on z.id = o.id, customers where (o.total between 1 and 2.5) order by 1 desc -- end\n; update x set a = b";
  for (const e of ["postgres", "mariadb"] as const) for (let i = 0; i <= sql.length; i++) for (const asked of [true, false]) {
    const r = suggest(sql, i, e, names(), asked), cut = suggest(sql.slice(0, i), i, e, names(), asked);
    for (const x of [r, cut]) if (x) assert.ok(x.from <= i && x.to >= i && x.list.length > 0);
  }
  assert.equal(suggest(")".repeat(5000) + "(".repeat(5000), 9000, "postgres", names(), true) === undefined, false);
});
test("no function is listed twice", () => { for (const e of ["postgres", "mariadb"] as const) { const l = functions(e).map(f => f.name); assert.equal(new Set(l).size, l.length); } });
