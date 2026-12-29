// Comparing rows on real servers, whose order of keys is what it hangs on. See
// db.live.test.ts for how these are run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { RowComparer } from "../../app/db/rowcompare.ts";
import type { Side } from "../../app/db/copy.ts";
import type { RowCompareSaid, RunAnswer } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const SERVERS: { product: SqlProduct; engine: SqlEngine; port: number; schema: string; env: string[] }[] = [
  { product: "PostgreSQL", engine: "postgres", port: 5432, schema: "public", env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"] },
  { product: "MariaDB", engine: "mariadb", port: 3306, schema: "shop", env: ["MARIADB_ROOT_PASSWORD=root", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"] },
  { product: "MySQL", engine: "mariadb", port: 3306, schema: "shop", env: ["MYSQL_ROOT_PASSWORD=root", "MYSQL_USER=shop", "MYSQL_PASSWORD=pw", "MYSQL_DATABASE=shop"] },
];
for (const s of SERVERS) describe(`comparing rows on ${s.product}`, { skip: !process.env.OWL_DOCKER }, () => {
  const name = `owlshell-rows-${s.product.toLowerCase()}-${process.pid}`, pg = s.engine === "postgres";
  let c: ReturnType<typeof connections>;
  const run = async (sql: string) => { const r = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "w", sql, size: 1000 }); assert.equal(r.failed, undefined, `${JSON.stringify(r.failed)}\n${sql.slice(0, 300)}`); return r.page?.rows; };
  const side = (): Side => ({ at: { group: "g", database: "shop", schema: s.schema }, product: s.product, readOnly: false, ask: a => c.links.ask("g", "shop", a) });
  const comparer = new RowComparer();
  const compare = async (here: string, there: string, without: string[] = []) => { const r = await comparer.run("t", side(), side(), { here, there, without }, () => {}); assert.equal(r.no, undefined); return r as Exclude<RowCompareSaid, { no: string }>; };
  const tally = (r: { changed: number; here: number; there: number; same: number }) => [r.changed, r.here, r.there, r.same];
  const connected = async () => Number((await run(pg ? "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'OwlShell'" : "SELECT count(*) FROM information_schema.processlist WHERE user = 'shop'"))![0][0]);

  before(async () => {
    docker("run", "-d", "--rm", "--name", name, ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, IMAGES[s.product as keyof typeof IMAGES]);
    c = connections({ engine: s.engine, port: Number(docker("port", name).split("\n")[0].split(":").pop()) });
    for (const end = Date.now() + 90000; ; await new Promise(r => setTimeout(r, 300))) {
      if ((await c.links.connect("g", { password: "pw", remember: false })).ok) break;
      if (Date.now() > end) throw new Error("waited too long");
    }
  });
  after(() => { c?.links.closeAll(); try { docker("rm", "-f", "-v", name); } catch { /* gone already */ } });

  const bytes = pg ? "bytea" : "varbinary(16)", hex = (h: string) => (pg ? `'\\x${h}'` : `x'${h}'`);
  // Each in an order that is wrong when it is taken for text, or for that of the server.
  const KEYS: [string, string[]][] = [
    ["bigint", ["-9223372036854775808", "-10", "-9", "0", "9", "10", "9007199254740992", "9007199254740993", "9223372036854775807"]],
    ["decimal(30,10)", ["-10.5", "-9.5", "0.0000000001", "9.5", "10.25", "12345678901234567890.0000000001"]],
    [pg ? "text" : "varchar(60)", ["''", "'A'", "'_'", "'b'", pg ? "'B'" : "'C'", "'a-c'", "'ab'", "'a d'", "'é'", "'z'", "'Ω'", "'\uffee'", "'😀'", "'10'", "'9'"]],
    [bytes, ["00", "00ff", "0a", "7f", "80", "ff", "ff00"].map(hex)],
    ["date", ["'1000-01-01'", "'1970-01-01'", "'2026-12-27'", "'9999-12-31'", ...(pg ? ["'0044-03-15 BC'", "'12026-01-01'", "'infinity'", "'-infinity'"] : [])]],
    [pg ? "timestamptz" : "datetime(6)", ["'2026-01-02 03:04:05'", "'2026-01-02 03:04:05.000001'", "'2026-01-02 03:04:05.5'", "'1960-05-05 00:00:00'"]],
    ...(s.product === "MySQL" ? [] : [["uuid", ["'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'", "'00000000-0000-1000-8000-000000000001'", "'ffffffff-0000-1000-8000-000000000000'", "'0189d1b2-0000-7000-8000-000000000000'"]] as [string, string[]]]),
    ...(pg ? [["boolean", ["true", "false"]], ["numeric", ["'NaN'", "'Infinity'", "1", "10", "9"]]] as [string, string[]][] : [["enum('z','b','a')", ["'z'", "'b'", "'a'"]], ["time", ["'-10:00:00'", "'-09:00:00'", "'100:00:00'", "'23:00:00'"]]] as [string, string[]][]),
  ];
  for (const [type, keys] of KEYS) test(`a key of ${type}`, async () => {
    await run(`DROP TABLE IF EXISTS ka; DROP TABLE IF EXISTS kb; CREATE TABLE ka (id ${type} PRIMARY KEY, v int); CREATE TABLE kb (id ${type} PRIMARY KEY, v int);
      INSERT INTO ka VALUES ${keys.map((k, i) => `(${k}, ${i})`).join(", ")}; INSERT INTO kb SELECT * FROM ka`);
    assert.deepEqual(tally(await compare("ka", "kb")), [0, 0, 0, keys.length]);
    // The first is only in one, the last only in the other, and what is between them changed.
    await run(`DELETE FROM kb WHERE v = 0; DELETE FROM ka WHERE v = ${keys.length - 1}; UPDATE kb SET v = v + 100 WHERE v < ${keys.length - 1}`);
    assert.deepEqual(tally(await compare("ka", "kb")), [keys.length - 2, 1, 1, 0]);
  });

  test("each kind of value is the same as itself, and is seen when it changes", async () => {
    const cols: [string, string, string][] = pg
      ? [["n", "numeric(20,6)", "2"], ["r", "real", "2"], ["b", "boolean", "false"], ["t", "text", "'x '"], ["j", "jsonb", `'{"a": 2}'`], ["raw", "bytea", "'\\x01'"], ["l", "text[]", "'{b}'"], ["at", "timestamptz", "'2027-01-01'"], ["i", "interval", "'2 days'"]]
      : [["n", "decimal(20,6)", "2"], ["r", "float", "2"], ["b", "tinyint(1)", "0"], ["t", "longtext", "'x '"], ["j", "json", `'{"a": 2}'`], ["raw", "longblob", "x'01'"], ["bits", "bit(9)", "b'11'"], ["at", "timestamp NULL", "'2027-01-01'"], ["p", "point", "ST_GeomFromText('POINT(1 2)')"]];
    const first = pg ? `1, 1.5, 0.1, true, 'x', '{"a": 1}', '\\x00', '{a}', '2026-01-01', '1 day'` : `1, 1.5, 0.1, 1, 'x', '{"a": 1}', x'00', b'1', '2026-01-01', ST_GeomFromText('POINT(1 1)')`;
    await run(`DROP TABLE IF EXISTS va; DROP TABLE IF EXISTS vb; CREATE TABLE va (id int PRIMARY KEY, ${cols.map(([n, t]) => `${n} ${t}`).join(", ")}); INSERT INTO va VALUES (${first}); INSERT INTO va (id) VALUES (2);
      CREATE TABLE vb (id bigint PRIMARY KEY, ${cols.map(([n, t]) => `${n} ${n === "n" ? t.replace("6", "8") : t}`).join(", ")}); INSERT INTO vb SELECT * FROM va`);
    assert.deepEqual(tally(await compare("va", "vb")), [0, 0, 0, 2]);
    for (const [n, , v] of cols) {
      const [was] = [cols.findIndex(x => x[0] === n) + 1];
      await run(`UPDATE vb SET ${n} = ${v}`);
      const r = await compare("va", "vb");
      assert.deepEqual([n, ...tally(r)], [n, 2, 0, 0, 0]);
      assert.deepEqual(comparer.page("t", "changed", 0).rows.map(x => x.off), [[was], [was]]);
      assert.deepEqual(tally(await compare("va", "vb", [n])), [0, 0, 0, 2]);
      await run("DELETE FROM vb; INSERT INTO vb SELECT * FROM va");
    }
  });

  test("a key of two columns, whose index has them in another order", async () => {
    await run(`DROP TABLE IF EXISTS pa; DROP TABLE IF EXISTS pb; CREATE TABLE pa (a int, b varchar(20), v int, PRIMARY KEY (b, a)); CREATE TABLE pb (v int, b varchar(20), a int, PRIMARY KEY (a, b));
      INSERT INTO pa (a, b, v) VALUES (1, 'x', 1), (2, 'x', 2), (10, 'x', 3), (1, 'B', 4), (1, 'a', 5); INSERT INTO pb (a, b, v) SELECT a, b, v FROM pa; UPDATE pb SET v = 0 WHERE a = 10; DELETE FROM pb WHERE b = 'B'`);
    assert.deepEqual(tally(await compare("pa", "pb")), [1, 1, 0, 3]);
    assert.deepEqual(comparer.page("t", "changed", 0).rows[0].here?.slice(0, 2), ["x", "10"]);
  });

  test("many rows, and exactly those that were changed", async () => {
    const many = pg ? "CREATE TABLE la AS SELECT i AS id, md5(i::text) AS v FROM generate_series(1, 200000) i; ALTER TABLE la ADD PRIMARY KEY (id)"
      : `${s.product === "MySQL" ? "SET SESSION cte_max_recursion_depth = 200000" : "SET SESSION max_recursive_iterations = 200000"}; CREATE TABLE la (id int PRIMARY KEY, v varchar(40)); INSERT INTO la WITH RECURSIVE t AS (SELECT 1 i UNION ALL SELECT i + 1 FROM t WHERE i < 200000) SELECT i, LEFT(SHA2(i, 256), 32) FROM t`;
    await run(`${many}; CREATE TABLE lb (id int PRIMARY KEY, v varchar(40)); INSERT INTO lb SELECT * FROM la; UPDATE lb SET v = 'new' WHERE id % 1000 = 7; DELETE FROM lb WHERE id % 5000 = 1; DELETE FROM la WHERE id > 199990`);
    const r = await compare("la", "lb");
    assert.deepEqual(tally(r), [200, 40, 10, 200000 - 250]);
    assert.deepEqual(comparer.page("t", "changed", 0).rows.slice(0, 2).map(x => x.here![0]), ["7", "1007"]);
  });

  test("stopped half way it leaves no connection behind", async () => {
    const had = await connected();
    const going = comparer.run("t", side(), side(), { here: "la", there: "lb", without: [] }, () => comparer.stop("t"));
    await assert.rejects(going, /Stopped/);
    for (const end = Date.now() + 10000; await connected() > had; await new Promise(r => setTimeout(r, 100))) if (Date.now() > end) assert.fail(`${await connected()} connections, and there were ${had}`);
  });
});
