// Comparing rows between two products, and making them alike. A table that OwlShell
// copied from one to the other has to be the same in both. See db.live.test.ts for
// how these are run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";
import { Copier, type Side } from "../../app/db/copy.ts";
import { RowApplier } from "../../app/db/rowapply.ts";
import { RowComparer } from "../../app/db/rowcompare.ts";
import type { RowOp, RunAnswer } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
interface Server { product: SqlProduct; engine: SqlEngine; port: number; schema: string; env: string[]; own: string[] }
const PG: Server = { product: "PostgreSQL", engine: "postgres", port: 5432, schema: "public", env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"], own: ["psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "shop"] };
const MA: Server = { product: "MariaDB", engine: "mariadb", port: 3306, schema: "shop", env: ["MARIADB_ROOT_PASSWORD=root", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"], own: ["mariadb", "-ushop", "-ppw", "shop"] };
const MY: Server = { product: "MySQL", engine: "mariadb", port: 3306, schema: "shop", env: ["MYSQL_ROOT_PASSWORD=root", "MYSQL_USER=shop", "MYSQL_PASSWORD=pw", "MYSQL_DATABASE=shop"], own: ["mysql", "-ushop", "-ppw", "shop"] };
const ALL: RowOp[] = ["remove", "update", "add"];

// Name, type, two values, and `one`: it can only go one way, so it is not changed here.
type Kind = [name: string, type: string, a: string, b: string, one?: true];
const PGS: Kind[] = [["yes", "boolean", "true", "false"], ["n", "int", "-3", "7"], ["big", "bigint", "9007199254740993", "9007199254740992"], ["num", "numeric(20,6)", "1.5", "1.25"], ["f", "real", "0.1", "3.4e38"], ["d", "double precision", "1e300", "5e-324"],
  ["day", "date", "'2026-12-24'", "'0999-01-01'"], ["at", "timestamptz", "'2026-12-24 17:00:00.25+07'", "'1960-01-01 00:00:00+00'"], ["plain", "timestamp", "'2026-01-02 03:04:05'", "'2026-01-02 03:04:05.000001'"], ["hour", "time", "'10:20:30.5'", "'10:20:30'"],
  ["doc", "jsonb", `'{"b": [1, 2.50, 1e3], "a": "é"}'`, `'{"b": [1, 2.5, 1001], "a": "é"}'`], ["body", "text", "E'x\\\\y''z\\n\\t\" '", "'😀?$1'"], ["raw", "bytea", "'\\x00ff10'", "''"], ["own", "uuid", "'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'", "'ffffffff-9c0b-4ef8-bb6d-6bb9bd380a11'"],
  ["cash", "money", "'1234.5'", "'0.1'"], ["len", "interval", "'1 day 02:00'", "'3 mons'"], ["few", "char(5)", "'ab'", "'b'"], ["list", "text[]", `'{a,"b,c"}'`, "'{}'", true]];
const MYS: Kind[] = [["yes", "tinyint(1)", "1", "0"], ["n", "int unsigned", "3", "4294967295"], ["big", "bigint", "9007199254740993", "9007199254740992"], ["num", "decimal(20,6)", "1.5", "1.25"], ["f", "float", "0.1", "3.4e38"], ["d", "double", "1e300", "5e-324"],
  ["day", "date", "'2026-12-24'", "'1000-01-01'"], ["at", "timestamp(6) NULL", "'2026-12-24 10:00:00.25'", "'1999-01-01'"], ["plain", "datetime(6)", "'2026-01-02 03:04:05'", "'2026-01-02 03:04:05.000001'"], ["hour", "time(6)", "'10:20:30.5'", "'10:20:30'"],
  ["doc", "json", `'{"b": [1, 2.5, 1000], "a": "é"}'`, `'{"b": [1, 2.5, 1001], "a": "é"}'`], ["body", "longtext", "'x\\\\y''z\\n\\t\" '", "'😀?$1'"], ["raw", "longblob", "x'00ff10'", "''"], ["own", "char(36)", "'A0eebc99'", "'b'"],
  ["bits", "bit(9)", "b'101'", "b'111111111'"], ["few", "enum('a','b''c')", "'a'", "'b''c'"], ["y", "year", "2026", "1999"], ["place", "point", "ST_GeomFromText('POINT(1 2)')", "ST_GeomFromText('POINT(2 2)')", true]];
const KEYS = (pg: boolean): [string, string[]][] => pg
  ? [["bigint", ["-10", "-9", "0", "9", "10", "9007199254740993"]], ["numeric(20,5)", ["-1.5", "0.00001", "9", "10.25"]], ["varchar(60)", ["''", "'A'", "'_'", "'b'", "'a-c'", "'ab'", "'é'", "'Ω'", "'😀'", "'10'", "'9'"]], ["bytea", ["'\\x00'", "'\\x0a'", "'\\x7f'", "'\\xff'", "'\\xff00'"]],
    ["date", ["'1000-01-01'", "'1969-12-31'", "'9999-12-31'"]], ["timestamptz", ["'1960-05-05 00:00:00.5+00'", "'2026-01-02 03:04:05+00'", "'2026-01-02 03:04:05.000001+00'"]], ["time", ["'00:00:00'", "'09:00:00'", "'10:00:00.5'", "'10:00:00'"]],
    ["uuid", ["'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'", "'00000000-0000-1000-8000-000000000001'", "'ffffffff-0000-1000-8000-000000000000'", "'0189d1b2-0000-7000-8000-000000000000'"]]]
  : [["bigint", ["-10", "-9", "0", "9", "10", "9007199254740993"]], ["decimal(20,5)", ["-1.5", "0.00001", "9", "10.25"]], ["varchar(60)", ["''", "'C'", "'_'", "'b'", "'a-c'", "'ab'", "'é'", "'Ω'", "'😀'", "'10'", "'9'"]], ["varbinary(9)", ["x'00'", "x'0a'", "x'7f'", "x'ff'", "x'ff00'"]],
    ["date", ["'1000-01-01'", "'1969-12-31'", "'9999-12-31'"]], ["datetime(6)", ["'1960-05-05 00:00:00.5'", "'2026-01-02 03:04:05'", "'2026-01-02 03:04:05.000001'"]], ["time(6)", ["'00:00:00'", "'09:00:00'", "'10:00:00.5'", "'10:00:00'"]], ["enum('z','b','a')", ["'z'", "'b'", "'a'"]]];

for (const [a, b] of [[PG, MA], [PG, MY], [MA, PG], [MY, PG], [MA, MY], [MY, MA]]) describe(`rows from ${a.product} to ${b.product}`, { skip: !process.env.OWL_DOCKER }, () => {
  const nameOf = (s: Server) => `owlshell-across-${a.product.toLowerCase()}-${s.product.toLowerCase()}-${process.pid}`;
  const c = new Map<Server, ReturnType<typeof connections>>(), pg = a === PG;
  const run = async (s: Server, sql: string) => { const r = await c.get(s)!.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "w", sql, size: 1000 }); assert.equal(r.failed, undefined, `${s.product} ${JSON.stringify(r.failed)}\n${sql.slice(0, 600)}`); return r.page?.rows; };
  const side = (s: Server): Side => ({ at: { group: s.product, database: "shop", schema: s.schema }, product: s.product, readOnly: false, ask: x => c.get(s)!.links.ask("g", "shop", x) });
  const comparer = new RowComparer(), applier = new RowApplier(comparer);
  const compare = async (table: string) => { const r = await comparer.run("t", side(a), side(b), { here: table, there: table, without: [] }, () => {}); assert.ok(r.no === undefined, r.no); return r; };
  const differs = async (table: string) => { const r = await compare(table), rows = comparer.page("t", "changed", 0).rows; return { tally: [r.changed, r.here, r.there], in: [...new Set(rows.flatMap(x => x.off.map(i => `${r.columns[i].name}: ${JSON.stringify([x.here![i], x.there![i]])}`)))] }; };
  const SAME = { tally: [0, 0, 0], in: [] };
  const copy = async (table: string) => {
    const x = new Copier(), plan = await x.plan("j", side(a), side(b), { from: side(a).at, to: side(b).at, tables: [{ from: table, to: table }], what: "both", there: "stop", fresh: false });
    assert.equal(plan.no, undefined);
    const r = await x.run("j", plan.id, [], () => {});
    assert.ok("done" in r, `${JSON.stringify(r)}\n${plan.sql.map(s => s.text).join("\n")}`);
  };
  const kinds = pg ? PGS : MYS, q = (s: Server, n: string) => (s === PG ? `"${n}"` : `\`${n}\``);
  const fresh = async () => {
    for (const s of [a, b]) await run(s, "DROP TABLE IF EXISTS every");
    await run(a, `CREATE TABLE every (id int PRIMARY KEY, ${kinds.map(([n, t]) => `${q(a, n)} ${t}`).join(", ")}); INSERT INTO every VALUES (1, ${kinds.map(k => k[2]).join(", ")}), (2, ${kinds.map(k => k[3]).join(", ")}), (5, ${kinds.map(k => k[2]).join(", ")}); INSERT INTO every (id) VALUES (3)`);
    await copy("every");
  };

  before(async () => {
    for (const s of [a, b]) docker("run", "-d", "--rm", "--name", nameOf(s), ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, IMAGES[s.product as keyof typeof IMAGES]);
    await Promise.all([a, b].map(async s => {
      const x = connections({ engine: s.engine, port: Number(docker("port", nameOf(s)).split("\n")[0].split(":").pop()) });
      c.set(s, x);
      for (const end = Date.now() + 90000; ; await new Promise(r => setTimeout(r, 300))) {
        if ((await x.links.connect("g", { password: "pw", remember: false })).ok) break;
        if (Date.now() > end) throw new Error(`waited too long for ${s.product}`);
      }
      await run(s, s === PG ? "SET timezone = 'UTC'" : "SET time_zone = '+00:00'");
    }));
  });
  after(() => { for (const s of [a, b]) { c.get(s)?.links.closeAll(); try { docker("rm", "-f", "-v", nameOf(s)); } catch { /* gone already */ } } });

  test("a copy is the same, and each kind of value is seen when it changes", async () => {
    await fresh();
    assert.deepEqual(await differs("every"), SAME);
    const seen = (await compare("every")).columns.map(x => x.name), left = kinds.map(k => k[0]).filter(n => !seen.includes(n));
    assert.deepEqual(left, kinds.filter(k => k[0] === "place" && b === PG).map(k => k[0]));
    for (const [n] of kinds.filter(k => seen.includes(k[0]))) {
      await run(a, `UPDATE every SET ${q(a, n)} = ${kinds.find(k => k[0] === n)![3]} WHERE id = 1`);
      const r = await differs("every");
      assert.deepEqual([n, r.tally, r.in.length, r.in[0]?.split(":")[0]], [n, [1, 0, 0], 1, n], JSON.stringify(r.in));
      await run(a, `UPDATE every SET ${q(a, n)} = ${kinds.find(k => k[0] === n)![2]} WHERE id = 1`);
    }
  });

  for (const into of ["there", "here"] as const) test(`the ${into === "there" ? "destination" : "source"} is made like the other, by itself and from a file`, async () => {
    for (const file of [false, true]) {
      await fresh();
      // All of what can go both ways changes, one row is gone on each side, and one comes to NULL.
      const can = kinds.filter(k => !k[4]);
      await run(a, `UPDATE every SET ${can.map(k => `${q(a, k[0])} = ${k[3]}`).join(", ")} WHERE id = 1; UPDATE every SET ${can.map(k => `${q(a, k[0])} = NULL`).join(", ")} WHERE id = 2; DELETE FROM every WHERE id = 3`);
      await run(b, "DELETE FROM every WHERE id = 5");
      assert.deepEqual((await differs("every")).tally, [2, 1, 1]);
      const p = await applier.plan("t", into), wish = { id: p.id, ops: ALL, backup: false }, to = into === "there" ? b : a;
      assert.equal(p.no, undefined);
      if (file) {
        const at = path.join(tmp("across"), "x.sql"), r = await applier.save("t", wish, at, () => {});
        assert.ok("done" in r, JSON.stringify(r));
        execFileSync("docker", ["exec", "-i", nameOf(to), ...to.own], { input: fs.readFileSync(at), stdio: ["pipe", "pipe", "pipe"] });
      } else assert.deepEqual(await applier.run("t", wish, () => {}), { done: { remove: 1, update: 2, add: 1, backup: null } });
      assert.deepEqual(await differs("every"), SAME);
    }
  });

  for (const [type, keys] of KEYS(pg)) test(`a key of ${type}`, async () => {
    for (const s of [a, b]) await run(s, "DROP TABLE IF EXISTS k");
    await run(a, `CREATE TABLE k (id ${type} PRIMARY KEY, v int); INSERT INTO k VALUES ${keys.map((x, i) => `(${x}, ${i})`).join(", ")}`);
    await copy("k");
    assert.deepEqual(await differs("k"), SAME);
    const n = keys.length - 1;
    await run(b, `DELETE FROM k WHERE v = 0; UPDATE k SET v = v + 100 WHERE v < ${n}`);
    await run(a, `DELETE FROM k WHERE v = ${n}`);
    assert.deepEqual((await differs("k")).tally, [n - 1, 1, 1]);
    const p = await applier.plan("t", "there"), r = await applier.run("t", { id: p.id, ops: ALL, backup: false }, () => {});
    assert.deepEqual(r, { done: { remove: 1, update: n - 1, add: 1, backup: null } });
    assert.deepEqual(await differs("k"), SAME);
  });
});
