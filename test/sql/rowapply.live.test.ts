// Making the rows of one table like those of another on real servers, and the same from
// a file with each server's own program. See db.live.test.ts for how these are run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";
import { RowApplier } from "../../app/db/rowapply.ts";
import { RowComparer } from "../../app/db/rowcompare.ts";
import type { Side } from "../../app/db/copy.ts";
import { around, writeSql } from "../../app/db/sqlfile.ts";
import { todosOf } from "../../app/renderer/src/features/sql/dbcompare.ts";
import type { MatchPlan, RowOp, RunAnswer, Structure } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const SERVERS: { product: SqlProduct; engine: SqlEngine; port: number; schema: string; env: string[]; own: string[] }[] = [
  { product: "PostgreSQL", engine: "postgres", port: 5432, schema: "public", env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"], own: ["psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "shop"] },
  { product: "MariaDB", engine: "mariadb", port: 3306, schema: "shop", env: ["MARIADB_ROOT_PASSWORD=root", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"], own: ["mariadb", "-ushop", "-ppw", "shop"] },
  { product: "MySQL", engine: "mariadb", port: 3306, schema: "shop", env: ["MYSQL_ROOT_PASSWORD=root", "MYSQL_USER=shop", "MYSQL_PASSWORD=pw", "MYSQL_DATABASE=shop"], own: ["mysql", "-ushop", "-ppw", "shop"] },
];
const ALL: RowOp[] = ["remove", "update", "add"];
for (const s of SERVERS) describe(`applying rows on ${s.product}`, { skip: !process.env.OWL_DOCKER }, () => {
  const name = `owlshell-apply-${s.product.toLowerCase()}-${process.pid}`, pg = s.engine === "postgres", q = (n: string) => (pg ? `"${n}"` : `\`${n}\``);
  let c: ReturnType<typeof connections>;
  const run = async (sql: string, tab = "w") => { const r = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab, sql, size: 1000 }); assert.equal(r.failed, undefined, `${JSON.stringify(r.failed)}\n${sql.slice(0, 400)}`); return r.page?.rows; };
  const side = (readOnly = false): Side => ({ at: { group: "g", database: "shop", schema: s.schema }, product: s.product, readOnly, ask: a => c.links.ask("g", "shop", a) });
  const comparer = new RowComparer(), applier = new RowApplier(comparer);
  const tally = async (without: string[] = [], readOnly = false, here = "a", there = "b") => { const r = await comparer.run("t", side(), side(readOnly), { here, there, without }, () => {}); assert.ok(r.no === undefined, r.no); return [r.changed, r.here, r.there]; };
  const apply = async (into: "here" | "there", ops = ALL, backup = false) => { const p = await applier.plan("t", into); return { p, r: await applier.run("t", { id: p.id, ops, backup }, () => {}) }; };
  const connected = async () => Number((await run(pg ? "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'OwlShell'" : "SELECT count(*) FROM information_schema.processlist WHERE user = 'shop'"))![0][0]);

  const T = pg ? `(id bigserial, ${q("k?")} varchar(20), n numeric(20,6), r real, yes boolean, body text, doc jsonb, raw bytea, l text[], at timestamptz, twice bigint GENERATED ALWAYS AS (id * 2) STORED, code int UNIQUE, seen timestamptz DEFAULT now(), PRIMARY KEY (id, ${q("k?")}))`
    : `(id bigint AUTO_INCREMENT, ${q("k?")} varchar(20), n decimal(20,6), r float, yes tinyint(1), body longtext, doc json, raw longblob, l bit(9), at timestamp(6) NULL, twice bigint GENERATED ALWAYS AS (code * 2) STORED, code int UNIQUE, seen datetime DEFAULT now(), PRIMARY KEY (id, ${q("k?")}))`;
  const cols = `(id, ${q("k?")}, n, r, yes, body, doc, raw, l, at, code, seen)`;
  const row = (id: number, k: string, x: number) => pg
    ? `(${id}, '${k}', ${x}.25, 0.${x}, ${x % 2 === 0}, E'it''s \\\\ ${x}\\n\\t"', '{"b": 9007199254740993, "a": [${x}, "é"]}', '\\x00${x}f', '{a,"b,${x}"}', '2026-01-0${x} 10:00:00.5+07', ${id}${x}, '2026-05-05')`
    : `(${id}, '${k}', ${x}.25, 0.${x}, ${x % 2}, 'it''s \\\\ ${x}\\n\\t"', '{"b": 90071992547, "a": [${x}, "é"]}', x'00${x}f', b'${x % 2}1', '2026-01-0${x} 10:00:00.5', ${id}${x}, '2026-05-05')`;
  // Every kind of value changes in 3, one goes to NULL in 4, 5 is new, and 9 has to go before 6 can have its code.
  const fill = () => run(`DROP TABLE IF EXISTS a; DROP TABLE IF EXISTS b; CREATE TABLE a ${T}; CREATE TABLE b ${T};
    INSERT INTO a ${cols} VALUES ${row(1, "x", 1)}, ${row(3, "A''", 3)}, ${row(4, "x", 4)}, ${row(5, "é", 5)}, ${row(6, "😀", 6)}; INSERT INTO b ${cols} VALUES ${row(1, "x", 1)}, ${row(3, "A''", 2)}, ${row(4, "x", 4)}, ${row(9, "z", 9)};
    UPDATE a SET body = NULL, doc = NULL WHERE id = 4; UPDATE b SET code = 66 WHERE id = 9`);

  before(async () => {
    docker("run", "-d", "--rm", "--name", name, ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, IMAGES[s.product as keyof typeof IMAGES]);
    c = connections({ engine: s.engine, port: Number(docker("port", name).split("\n")[0].split(":").pop()) });
    for (const end = Date.now() + 90000; ; await new Promise(r => setTimeout(r, 300))) {
      if ((await c.links.connect("g", { password: "pw", remember: false })).ok) break;
      if (Date.now() > end) throw new Error("waited too long");
    }
    await run(pg ? "SET timezone = 'UTC'" : "SET time_zone = '+00:00'");
  });
  after(() => { c?.links.closeAll(); try { docker("rm", "-f", "-v", name); } catch { /* gone already */ } });

  for (const into of ["there", "here"] as const) for (const held of [Infinity, 0]) test(`the ${into === "there" ? "destination" : "source"} becomes like the other, ${held ? "with all of it held here" : "read once for each kind"}`, async () => {
    await fill();
    assert.deepEqual(await tally(), [2, 2, 1]);
    applier.held = held;
    const { p, r } = await apply(into, ALL, true);
    applier.held = Infinity;
    assert.deepEqual(r, { done: into === "there" ? { remove: 1, update: 2, add: 2, backup: p.backup.as } : { remove: 2, update: 2, add: 1, backup: p.backup.as } });
    assert.deepEqual(await tally(), [0, 0, 0]);
    assert.equal(Number((await run(`SELECT count(*) FROM ${p.backup.as}`))![0][0]), into === "there" ? 4 : 5);
    await run(`DROP TABLE ${p.backup.as}`);
    // Its numbers go on after the highest one.
    if (into === "there") { await run(`INSERT INTO b (${q("k?")}) VALUES ('next')`); assert.equal(String((await run(`SELECT id FROM b WHERE ${q("k?")} = 'next'`))![0][0]), pg ? "7" : "10"); }
  });

  test("saved to a file, the server's own program does the same with it", async () => {
    for (const held of [Infinity, 0]) {
      await fill();
      await tally([], true);
      applier.held = held;
      const p = await applier.plan("t", "there"), file = path.join(tmp("rowapply"), "x.sql");
      assert.match(p.no || "", /read-only/);                  // which is no reason not to save it
      const r = await applier.save("t", { id: p.id, ops: ALL, backup: true }, file, () => {});
      applier.held = Infinity;
      assert.ok("done" in r, JSON.stringify(r));
      assert.deepEqual(await tally(), [2, 2, 1]);             // nothing was changed by that
      execFileSync("docker", ["exec", "-i", name, ...s.own], { input: fs.readFileSync(file), stdio: ["pipe", "pipe", "pipe"] });
      assert.deepEqual(await tally(), [0, 0, 0]);
      await run(`DROP TABLE ${p.backup.as}`);
    }
  });

  test("only what was chosen is done, and a column that was left out stays", async () => {
    await fill();
    await run("UPDATE b SET seen = '2020-01-01'");
    assert.deepEqual(await tally(["seen"]), [2, 2, 1]);
    assert.deepEqual((await apply("there", ["update"])).r, { done: { remove: 0, update: 2, add: 0, backup: null } });
    assert.deepEqual(await tally(["seen"]), [0, 2, 1]);
    assert.equal(Number((await run("SELECT count(*) FROM b WHERE seen < '2021-01-01'"))![0][0]), 4);
    await apply("there", ["remove", "add"]);
    assert.equal(Number((await run("SELECT count(*) FROM b WHERE seen > '2026-01-01'"))![0][0]), 2);       // new rows have it
  });

  test("rows that changed since then stop it, and so does one that fails: all is as it was", async () => {
    await fill();
    await tally();
    await run("UPDATE b SET n = 99 WHERE id = 9");
    const late = (await apply("there", ALL, true)).r;
    assert.ok("failed" in late && /have changed since/.test(late.failed.error) && !late.left.length, JSON.stringify(late));
    await run("UPDATE a SET code = 13 WHERE id = 5; UPDATE b SET code = 13 WHERE id = 9");
    assert.deepEqual(await tally(), [2, 2, 1]);
    const { p, r } = await apply("there", ["update", "add"], true);       // 9 stays, and has the code of 5
    assert.ok("failed" in r && !r.left.length, JSON.stringify(r));
    assert.deepEqual(await tally(), [2, 2, 1]);
    const tables = await run(`SELECT table_name FROM information_schema.tables WHERE table_name = '${p.backup.as}'`);
    assert.equal(tables!.length, 0);
  });

  test("a table that somebody is writing to is waited for, and then left alone", async () => {
    await fill();
    await tally();
    await run(`${pg ? "BEGIN" : "START TRANSACTION"}; UPDATE b SET n = 5 WHERE id = 1`, "other");
    const { r } = await apply("there");
    assert.ok("failed" in r && /Somebody else/.test(r.failed.error), JSON.stringify(r));
    await run("ROLLBACK", "other");
  });

  test("how a table is made, saved to a file, is what the server's own program can run", async () => {
    // An index has its name in the whole schema of PostgreSQL.
    const own = pg ? "twin" : s.schema;
    await run(`${pg ? "CREATE SCHEMA twin; " : ""}CREATE TABLE ${own}.sa (id int PRIMARY KEY, v varchar(50) NOT NULL DEFAULT 'it''s ${pg ? "\\" : "\\\\"} é', fresh int); CREATE INDEX on_fresh ON ${own}.sa (fresh); CREATE TABLE sb (id int PRIMARY KEY, v varchar(20), old text); INSERT INTO sb VALUES (1, 'a', 'x')`);
    const look = (schema: string, table: string) => c.links.ask<Structure>("g", "shop", { what: "structure", schema, table });
    const todos = async () => { const [from, to] = await Promise.all([look(own, "sa"), look(s.schema, "sb")]); return todosOf([{ name: "sb", from, to }], own); };
    const all = await todos();
    assert.ok(all.length && all.every(t => t.change), JSON.stringify(all));
    const p = await c.links.ask<MatchPlan>("g", "shop", { what: "match", tab: "C", schema: s.schema, changes: all.map(t => t.change!) }), file = path.join(tmp("matchsave"), "x.sql");
    assert.deepEqual(p.steps.map(x => x.no).filter(Boolean), []);
    const { head, foot } = around(s.product, ["how it is made"], false), sql = [...p.backups.flatMap(b => b.sql), ...p.steps.flatMap(x => x.sql)];
    assert.ok("done" in await writeSql(file, [head, ...sql.map(x => `${x};\n`), foot]));
    execFileSync("docker", ["exec", "-i", name, ...s.own], { input: fs.readFileSync(file), stdio: ["pipe", "pipe", "pipe"] });
    assert.deepEqual((await todos()).map(t => `${t.what} ${t.name}`), []);
    assert.deepEqual(await run(`SELECT old FROM ${p.backups[0].as}`), [["x"]]);
  });

  test("many rows, stopped half way and then done", async () => {
    await run(pg ? "CREATE TABLE la AS SELECT i AS id, md5(i::text) AS v FROM generate_series(1, 60000) i; ALTER TABLE la ADD PRIMARY KEY (id)"
      : `${s.product === "MySQL" ? "SET SESSION cte_max_recursion_depth = 200000" : "SET SESSION max_recursive_iterations = 200000"}; CREATE TABLE la (id int PRIMARY KEY, v varchar(40)); INSERT INTO la WITH RECURSIVE t AS (SELECT 1 i UNION ALL SELECT i + 1 FROM t WHERE i < 60000) SELECT i, LEFT(SHA2(i, 256), 32) FROM t`);
    await run("CREATE TABLE lb (id int PRIMARY KEY, v varchar(40)); INSERT INTO lb SELECT * FROM la WHERE id > 20000; UPDATE lb SET v = 'new' WHERE id % 20 = 0; DELETE FROM la WHERE id > 55000");
    const was = await tally([], false, "la", "lb"), had = await connected();
    assert.deepEqual(was, [1750, 20000, 5000]);
    const p = await applier.plan("t", "there"), stopped = await applier.run("t", { id: p.id, ops: ALL, backup: false }, x => { if (x.doing === "write") applier.leave("t"); });
    assert.deepEqual(stopped, { failed: { error: "Stopped." }, left: [] });
    for (const end = Date.now() + 10000; await connected() > had; await new Promise(r => setTimeout(r, 100))) if (Date.now() > end) assert.fail("a connection stayed");
    const r = await applier.run("t", { id: p.id, ops: ALL, backup: false }, () => {});         // as it was shown
    assert.deepEqual(r, { done: { remove: 5000, update: 1750, add: 20000, backup: null } });
    assert.deepEqual(await tally([], false, "la", "lb"), [0, 0, 0]);
  });
});
