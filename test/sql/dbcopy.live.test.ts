// Copying tables between real servers, each pair of engines and both ways. A
// file of its own, as it needs all of them at once. See db.live.test.ts.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { SEEN } from "../helpers/types.ts";
import { isKnown } from "../../app/db/carry.ts";
import { Copier, type Side } from "../../app/db/copy.ts";
import { newSide } from "../../app/db/newdb.ts";
import { Exporter } from "../../app/db/export.ts";
import { Importer } from "../../app/db/import.ts";
import { Scripts } from "../../app/db/script.ts";
import type { Ask } from "../../app/db/link.ts";
import { partsOf } from "../../app/renderer/src/features/sql/dbcompare.ts";
import { tmp } from "../helpers/tmp.ts";
import type { CopyAnswer, CopyPlan, CopyWish, ExportWish, ImportWish, RunAnswer, Structure } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
interface Server { product: SqlProduct; engine: SqlEngine; image: string; port: number; env: string[]; schema: string; c?: ReturnType<typeof connections> }
const PG: Server = { product: "PostgreSQL", engine: "postgres", image: IMAGES.PostgreSQL, port: 5432, schema: "public", env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"] };
const MA: Server = { product: "MariaDB", engine: "mariadb", image: IMAGES.MariaDB, port: 3306, schema: "shop", env: ["MARIADB_ROOT_PASSWORD=root", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"] };
const MY: Server = { product: "MySQL", engine: "mariadb", image: IMAGES.MySQL, port: 3306, schema: "shop", env: ["MYSQL_ROOT_PASSWORD=root", "MYSQL_USER=shop", "MYSQL_PASSWORD=pw", "MYSQL_DATABASE=shop"] };
const SERVERS = [PG, MA, MY];
const nameOf = (s: Server) => `owlshell-copy-${s.product.toLowerCase()}-${process.pid}`;
const ask = <T>(s: Server, a: Ask) => s.c!.links.ask<T>("g", "shop", a);
const run = async (s: Server, sql: string, tab = "w") => { const r = await ask<RunAnswer>(s, { what: "run", tab, sql, size: 1000 }); assert.equal(r.failed, undefined, `${s.product}: ${JSON.stringify(r.failed)}\n${sql.slice(0, 300)}`); return r.page?.rows; };
const count = async (s: Server, table: string) => Number((await run(s, `SELECT count(*) FROM ${table}`))![0][0]);
const tables = async (s: Server) => (await run(s, `SELECT table_name FROM information_schema.tables WHERE table_schema = '${s.schema}' ORDER BY 1`))!.map(r => String(r[0]));
const side = (s: Server): Side => ({ at: { group: s.product, database: "shop", schema: s.schema }, product: s.product, readOnly: false, ask: a => ask(s, a) });
const wish = (a: Server, b: Server, names: [string, string][], over: Partial<CopyWish> = {}): CopyWish => ({ from: side(a).at, to: side(b).at, tables: names.map(([from, to]) => ({ from, to })), what: "both", there: "stop", fresh: false, ...over });
const planOf = (c: Copier, a: Server, b: Server, w: CopyWish): Promise<CopyPlan> => c.plan("j", side(a), side(b), w);
async function copy(a: Server, b: Server, names: [string, string][], over: Partial<CopyWish> = {}, backups: string[] = []): Promise<{ plan: CopyPlan; answer: CopyAnswer }> {
  const c = new Copier(), plan = await planOf(c, a, b, wish(a, b, names, over));
  assert.equal(plan.no, undefined);
  return { plan, answer: await c.run("j", plan.id, backups, () => {}) };
}
const rowsIn = (r: { plan: CopyPlan; answer: CopyAnswer }) => { assert.ok("done" in r.answer, `${JSON.stringify(r.answer)}\n${r.plan.sql.map(s => s.text).join("\n")}`); return r.answer.done.rows; };

const EVERY = (pg: boolean) => pg
  ? `CREATE TABLE every (id numeric(10,2) PRIMARY KEY, yes boolean DEFAULT true, small smallint, big bigint, n numeric(20,6), f real, d double precision, day date, at timestamptz DEFAULT now(), plain timestamp, hour time, doc jsonb, body text DEFAULT 'it''s \\ ok', file bytea, own uuid, few varchar(20) NOT NULL DEFAULT 'x');
     INSERT INTO every VALUES (1, true, -3, 9007199254740993, 1.5, 0.1, 1.7976931348623157e308, '2026-12-24', '2026-12-24 17:00:00.25+07', '2026-01-02 03:04:05', '10:20:30.5', '{"b": [1, 2.50], "a": "é"}', E'x\\\\y''z\\n\\t"', '\\x00ff10', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '😀?$1'),
      (2.5, false, 0, 0, 0, 3.4028235e38, 0.1, '1970-01-01', '1970-01-01 00:00:01+00', '1970-01-01', '00:00:00', '[]', '', '', NULL, ''), (10, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NULL'),
      (11, true, 1, -9223372036854775808, 12345678901234.123456, 1.17549435e-38, 5e-324, '9999-12-31', '2026-12-24', '2026-12-24', '23:59:59.999999', '{"a": 1}', repeat('é', 500000) || 'end', decode(repeat('00ff', 300000), 'hex'), NULL, 'b')`
  : `CREATE TABLE every (id decimal(10,2) PRIMARY KEY, yes tinyint(1) DEFAULT 1, small smallint, big bigint, n decimal(20,6), f float, d double, day date, at timestamp(6) NULL DEFAULT CURRENT_TIMESTAMP(6), plain datetime(6), hour time(6), doc json, body longtext, file longblob, own char(36), few varchar(20) NOT NULL DEFAULT 'x') DEFAULT CHARSET utf8mb4;
     INSERT INTO every VALUES (1, 1, -3, 9007199254740993, 1.5, 0.1, 1.7976931348623157e308, '2026-12-24', '2026-12-24 10:00:00.25', '2026-01-02 03:04:05', '10:20:30.5', '{"a": "é", "b": [1, 2.5]}', 'x\\\\y''z\\n\\t"', x'00ff10', 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', '😀?$1'),
      (2.5, 0, 0, 0, 0, 3.4028234e38, 0.1, '1970-01-01', '1970-01-01 00:00:01', '1970-01-01', '00:00:00', '[]', '', '', NULL, ''), (10, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'NULL'),
      (11, 1, 1, -9223372036854775808, 12345678901234.123456, 1.17549435e-38, 5e-324, '9999-12-31', '2026-12-24', '2026-12-24', '23:59:59.999999', '{"a": 1}', CONCAT(REPEAT('é', 500000), 'end'), UNHEX(REPEAT('00ff', 300000)), NULL, 'b')`;
// All of a table in words that mean the same wherever it has been.
const read = async (s: Server, table: string, by = run) => by(s, s.engine === "postgres"
  ? `SELECT id::text, yes::text, small::text, big::text, n::text, f::text, d::text, day::text, replace(at::text, '+00', ''), plain::text, hour::text, doc::text, md5(body), length(body)::text, md5(file), own::text, few FROM ${table} ORDER BY id`
  : `SELECT CAST(id AS CHAR), yes+0, small, big, n, f+0e0, d, day, at, plain, hour, ${s === MY ? "CAST(doc AS JSON)" : "JSON_COMPACT(doc)"}, SHA2(body, 256), CHAR_LENGTH(body), SHA2(file, 256), own, few FROM ${table} ORDER BY id`);

describe("copying between servers", { skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    for (const s of SERVERS) docker("run", "-d", "--rm", "--name", nameOf(s), ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, s.image);
    await Promise.all(SERVERS.map(async s => {
      const port = Number(docker("port", nameOf(s)).split("\n")[0].split(":").pop());
      s.c = connections({ engine: s.engine, port });
      for (const end = Date.now() + 90000; ; await new Promise(r => setTimeout(r, 300))) {
        if ((await s.c.links.connect("g", { password: "pw", remember: false })).ok) break;
        if (Date.now() > end) throw new Error(`waited too long for ${s.product}`);
      }
      const pg = s === PG, id = pg ? "bigserial" : "bigint AUTO_INCREMENT", text = pg ? "text" : "varchar(200)";
      await run(s, `${pg ? "SET timezone = 'UTC'" : "SET time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'"}; ${EVERY(pg)};
        CREATE TABLE people (id ${id} PRIMARY KEY, name ${text} NOT NULL, boss bigint, FOREIGN KEY (boss) REFERENCES people (id)); CREATE UNIQUE INDEX people_name ON people (name);
        CREATE TABLE bills (id ${id} PRIMARY KEY, person bigint NOT NULL, sum decimal(12,2), FOREIGN KEY (person) REFERENCES people (id)); CREATE INDEX bills_person ON bills (person);
        INSERT INTO people (id, name, boss) VALUES (0, 'zero', NULL), (7, 'Ann', NULL), (8, 'Bob', 7); INSERT INTO people (id, name, boss) VALUES (5, 'Cy', 8);
        INSERT INTO bills (id, person, sum) VALUES (3, 7, 1.10), (40, 5, 2)`);
      await run(s, pg ? "CREATE TABLE lots AS SELECT i AS id, repeat(md5(i::text), 4) AS v FROM generate_series(1, 150000) i; ALTER TABLE lots ADD PRIMARY KEY (id)"
        : "SET SESSION cte_max_recursion_depth = 200000".replace(/^/, s === MY ? "" : "-- ") + "\n;" + (s === MY ? "" : "SET SESSION max_recursive_iterations = 200000;")
          + "CREATE TABLE lots (id int PRIMARY KEY, v varchar(200)); INSERT INTO lots WITH RECURSIVE t AS (SELECT 1 i UNION ALL SELECT i + 1 FROM t WHERE i < 150000) SELECT i, REPEAT(LEFT(SHA2(i, 256), 32), 4) FROM t");
    }));
  });
  after(() => { for (const s of SERVERS) { s.c?.links.closeAll(); try { docker("rm", "-f", "-v", nameOf(s)); } catch { /* gone already */ } } });

  for (const a of SERVERS) for (const b of SERVERS) test(`${a.product} to ${b.product}, and back: every value is the same`, async () => {
    const there = `e_${a.product}`.toLowerCase(), back = `${there}_${b.product}`.toLowerCase();
    assert.equal(rowsIn(await copy(a, b, [["every", there]])), 4);
    assert.equal(rowsIn(await copy(b, a, [[there, back]])), 4);
    const was = await read(a, "every"), now = await read(a, back);
    // MySQL keeps a number in json as a double, which is said.
    const plain = (rows: typeof was) => (b === MY ? JSON.stringify(rows).replaceAll("2.50", "2.5") : JSON.stringify(rows));
    assert.equal(plain(now), plain(was));
    await run(b, `DROP TABLE ${there}`);
    await run(a, `DROP TABLE ${back}`);
  });

  test("PostgreSQL: into a new database, in a schema of the same name", async () => {
    const links = PG.c!.links, S = 'sa"les', q = '"sa""les"';
    await run(PG, `CREATE SCHEMA ${q}; CREATE TABLE ${q}.who (id serial PRIMARY KEY, name text); CREATE TABLE ${q}.bill (id int PRIMARY KEY, who int REFERENCES ${q}.who (id)); CREATE INDEX ON ${q}.bill (who); INSERT INTO ${q}.who (name) VALUES ('a'), ('b'); INSERT INTO ${q}.bill VALUES (1, 2)`);
    const from: Side = { ...side(PG), at: { ...side(PG).at, schema: S } }, start = async (n: string, tables: string[]) => {
      const c = new Copier(), to = newSide(links, "g", n, S), plan = await c.plan("j", from, to, { from: from.at, to: to.at, tables: tables.map(t => ({ from: t, to: t })), what: "both", there: "skip", fresh: true });
      return { c, plan, go: () => c.run("j", plan.id, [], () => {}) };
    };
    try {
      const x = await start("kept", ["bill", "who"]), r = await x.go();
      assert.ok(x.plan.sql.some(s => s.text.startsWith(`CREATE SCHEMA ${q}`)));
      assert.ok("done" in r && r.done.rows === 3, JSON.stringify(r));
      const at = <T>(a: Ask) => links.ask<T>("g", "kept", a);
      assert.deepEqual((await at<{ name: string; kind: string }[]>({ what: "objects", schema: S })).filter(o => o.kind === "table").map(o => o.name), ["bill", "who"]);
      assert.deepEqual(await at({ what: "objects", schema: "public" }), []);
      assert.deepEqual((await at<Structure>({ what: "structure", schema: S, table: "bill" })).columns.find(c => c.name === "who")?.fk, { schema: S, table: "who", column: "id" });
      const more = await at<RunAnswer>({ what: "run", tab: "w", sql: `INSERT INTO ${q}.who (name) VALUES ('c') RETURNING id`, size: 10 });
      assert.equal(String(more.page?.rows[0][0]), "3", JSON.stringify(more));           // its numbers go on
    } finally {
      if ((await links.names("g")).some(d => d.name === "kept")) await links.drop("g", "kept");
      await run(PG, `DROP SCHEMA ${q} CASCADE`);
    }
  });
  for (const [a, b] of [[MY, PG], [PG, MA], [MA, MY], [PG, PG], [MA, MA]] as const) test(`${a.product} to ${b.product}: into a new database`, async () => {
    const links = b.c!.links, name = `new "${a.product}" \`x`, has = async (n = name) => (await links.names("g")).some(d => d.name === n), chosen = () => b.c!.databases.find("g").databases || ["shop"];
    const root = (sql: string) => { if (b !== PG) docker("exec", nameOf(b), b === MA ? "mariadb" : "mysql", "-uroot", "-proot", "-e", sql); };
    const start = async (n: string, tables: [string, string][], over: Partial<CopyWish> = {}) => {
      const c = new Copier(), to = newSide(links, "g", n), plan = await c.plan("j", side(a), to, { ...wish(a, b, tables, over), to: to.at, fresh: true });
      return { c, plan, to, go: (tell: () => void = () => {}) => c.run("j", plan.id, [], tell) };
    };
    const names: [string, string][] = [["bills", "bills"], ["people", "people"]];
    if (b !== PG) {                                // one who may not make any
      const r = await (await start("notmine", names)).go();
      assert.ok("failed" in r && !r.left.length, JSON.stringify(r));
      assert.deepEqual([await has("notmine"), chosen()], [false, ["shop"]]);
      root("GRANT ALL ON *.* TO shop");
      await links.connect("g", { password: "pw", remember: false });
    }
    try {
      const x = await start(name, names);
      assert.equal(x.plan.no, undefined);
      assert.match(x.plan.sql[0].text, /^CREATE DATABASE /);
      assert.equal(await has(), false);            // looking at it makes nothing
      const r = await x.go();
      assert.ok("done" in r && r.done.rows === 6 && r.done.database === name, JSON.stringify(r));
      assert.deepEqual(chosen(), ["shop", name]);
      const at = (what: "objects" | "structure", table = "") => links.ask<never>("g", name, what === "objects" ? { what, schema: x.to.at.schema } : { what, schema: x.to.at.schema, table });
      assert.deepEqual((await at("objects") as { name: string; kind: string }[]).filter(o => o.kind === "table").map(o => o.name), ["bills", "people"]);
      assert.equal((await at("structure", "bills") as Structure).columns.find(c => c.name === "person")?.fk?.table, "people");
      // One that is there is never touched.
      assert.match((await start(name, names)).plan.no || "", /already a database/);
      await assert.rejects(() => links.create("g", name));
      assert.equal(await has(), true);
      // Made after it was looked at: it is not this copy's, so it stays.
      const late = await start("late", names);
      await links.create("g", "late");
      const r2 = await late.go();
      assert.ok("failed" in r2 && !r2.left.length, JSON.stringify(r2));
      assert.equal(await has("late"), true);
      // Stopped on its way, it goes again.
      const y = await start("halfway", [["lots", "lots"]]);
      const r3 = await y.go(() => y.c.stop("j"));
      assert.ok("failed" in r3 && r3.failed.error === "Stopped." && !r3.left.length, JSON.stringify(r3));
      assert.deepEqual([await has("halfway"), chosen()], [false, ["shop", name, "late"]]);
    } finally {
      for (const n of [name, "late"]) if (await has(n)) await links.drop("g", n);
      if (b !== PG) { root("REVOKE ALL PRIVILEGES ON *.* FROM shop; GRANT ALL ON shop.* TO shop"); await links.connect("g", { password: "pw", remember: false }); }
    }
    assert.deepEqual([await has(), chosen()], [false, ["shop"]]);
  });

  for (const [a, b] of [[PG, MA], [MA, MY], [MY, PG], [PG, PG], [MA, MA]] as const) test(`${a.product} to ${b.product}: many, with their links and numbers`, async () => {
    const names: [string, string][] = [["bills", "c_bills"], ["people", "c_people"]];
    const r = await copy(a, b, names);
    assert.equal(rowsIn(r), 6);
    const made = async (t: string) => ask<Structure>(b, { what: "structure", schema: b.schema, table: t });
    const bills = await made("c_bills"), people = await made("c_people");
    assert.deepEqual([bills.columns.find(c => c.name === "person")?.fk?.table, people.columns.find(c => c.name === "boss")?.fk?.table], ["c_people", "c_people"]);
    assert.ok(people.indexes.some(i => i.unique && !i.key && i.shown === "name") && people.columns[0].key, JSON.stringify(people.indexes));
    // The next number is past the highest, and the 0 stayed a 0.
    await run(b, "INSERT INTO c_people (name) VALUES ('next')");
    assert.deepEqual(await run(b, "SELECT id FROM c_people ORDER BY id"), [["0"], ["5"], ["7"], ["8"], ["9"]]);

    // Rows only: the same keys are refused, and all of it is taken back.
    const twice = await copy(a, b, names, { what: "rows", there: "add" }, ["c_bills", "c_people"]);
    assert.ok("failed" in twice.answer && /same key/.test(twice.answer.failed.error) && !twice.answer.left.length, JSON.stringify(twice.answer));
    assert.deepEqual([await count(b, "c_people"), await count(b, "c_bills"), (await tables(b)).filter(t => /backup/.test(t))], [5, 2, []]);
    // Deleted first, with a copy of one of them.
    const again = await copy(a, b, names, { what: "rows", there: "empty" }, ["c_people"]);
    assert.equal(rowsIn(again), 6);
    const saved = (await tables(b)).filter(t => /backup/.test(t));
    assert.deepEqual([saved.length, "done" in again.answer && again.answer.done.backups, await count(b, saved[0]), await count(b, "c_people")], [1, saved, 5, 4]);
    // A link to a row that is not there is found, whatever order they come in.
    if (b !== PG) {
      await run(b, "CREATE TABLE c_loose (id bigint PRIMARY KEY, boss bigint, FOREIGN KEY (boss) REFERENCES c_loose (id))");
      if (a === b) {
        await run(b, "CREATE TABLE c_src (id bigint PRIMARY KEY, boss bigint); INSERT INTO c_src VALUES (1, 99)");
        const loose = await copy(b, b, [["c_src", "c_loose"]], { what: "rows", there: "add" });
        assert.ok("failed" in loose.answer && /refers to one that is not there/.test(loose.answer.failed.error) && await count(b, "c_loose") === 0, JSON.stringify(loose.answer));
        await run(b, "DROP TABLE c_src");
      }
      await run(b, "DROP TABLE c_loose");
    }
    // Others refer to it, so it is not emptied by itself.
    assert.match((await planOf(new Copier(), a, b, wish(a, b, [["people", "c_people"]], { what: "rows", there: "empty" }))).no || "", /c_bills has a foreign key/);
    // Already there, with many: left alone.
    const skip = await planOf(new Copier(), a, b, wish(a, b, [...names, ["lots", "c_lots"]], { there: "skip" }));
    assert.deepEqual(skip.tables.map(t => t.as), ["skip", "skip", "new"]);
    await run(b, `DROP TABLE c_bills; DROP TABLE c_people; DROP TABLE ${saved[0]}`);
  });

  for (const [a, b] of [[PG, MA], [MA, MY], [MY, PG]] as const) test(`${a.product} to ${b.product}: stopped half way, it is as it was`, async () => {
    const before = await tables(b), c = new Copier(), names: [string, string][] = [["people", "s_people"], ["lots", "s_lots"]];
    await run(b, "CREATE TABLE s_old (id int PRIMARY KEY, v varchar(200)); INSERT INTO s_old VALUES (-1, 'mine')");
    for (const w of [wish(a, b, names), wish(a, b, [["lots", "s_old"]], { what: "rows", there: "empty" })]) {
      const plan = await planOf(c, a, b, w);
      let seen = 0;
      const r = await c.run("j", plan.id, ["s_old"], (_t, _n, rows) => { if (rows > 5000 && !seen) { seen = rows; c.stop("j"); } });
      assert.ok(seen && seen < 150000 && "failed" in r && r.failed.error === "Stopped." && !r.left.length, JSON.stringify([seen, r]));
      assert.deepEqual(await run(b, "SELECT id, v FROM s_old"), [["-1", "mine"]]);
      assert.deepEqual(await tables(b), [...before, "s_old"].sort());
    }
    // And all of it, when it is let go on.
    assert.equal(rowsIn(await copy(a, b, [["lots", "s_old"]], { what: "rows", there: "empty" })), 150000);
    assert.equal(await count(b, "s_old"), 150000);
    await run(b, "DROP TABLE s_old");
  });

  // A new version can bring a new type. Then this fails, and it is time to say in
  // carry.ts what becomes of it, and to add its name to helpers/types.ts.
  for (const s of SERVERS) test(`${s.product}: every type that it has is known`, async () => {
    const all = s === PG ? (await run(PG, `SELECT format_type(oid, NULL) FROM pg_type WHERE typnamespace = 'pg_catalog'::regnamespace AND typtype IN ('b', 'r', 'm') AND typcategory <> 'A'`))!.map(r => String(r[0])).filter(t => !isKnown(t))
      // Neither has a list of its types. What it has is help for them, and MariaDB a plugin for some.
      : docker("exec", nameOf(s), s === MA ? "mariadb" : "mysql", "-uroot", "-proot", "-N", "-e", `SELECT LOWER(t.name) FROM mysql.help_category c JOIN mysql.help_topic t USING (help_category_id) WHERE c.name LIKE '%Data Types%'${s === MA ? " UNION SELECT plugin_name FROM information_schema.plugins WHERE plugin_type = 'DATA TYPE'" : ""}`).split("\n");
    assert.ok(s === PG || all.length > 30, String(all.length));
    assert.deepEqual([...new Set(all)].filter(t => !SEEN[s.product].includes(t)).sort(), []);
  });

  test("vectors and XML, where the server has them", async () => {
    const has = async (s: Server, sql: string) => { const r = await ask<RunAnswer>(s, { what: "run", tab: "w", sql, size: 1 }); return !r.failed; };
    const VEC = new Map([[MA, ["VEC_FromText", "VEC_ToText"]], [MY, ["STRING_TO_VECTOR", "VECTOR_TO_STRING"]]]), able: Server[] = [];
    for (const s of [MA, MY]) if (await has(s, "CREATE TABLE vec (id int PRIMARY KEY, v vector(3))")) { able.push(s); await run(s, `INSERT INTO vec VALUES (1, ${VEC.get(s)![0]}('[1,2.5,-0.1]')), (2, NULL)`); }
    if (!process.env.OWL_DB_SET) assert.equal(able.length, 2);
    for (const a of able) {
      for (const b of able) {
        assert.equal(rowsIn(await copy(a, b, [["vec", "vec_copy"]])), 2);
        assert.deepEqual(await run(b, "SELECT id, HEX(v) FROM vec_copy ORDER BY id"), [["1", "0000803F00002040CDCCCCBD"], ["2", null]]);
        await run(b, "DROP TABLE vec_copy");
      }
      const r = await copy(a, PG, [["vec", "vec"]]);
      assert.equal(rowsIn(r), 2);
      assert.deepEqual(JSON.parse(String((await run(PG, "SELECT v FROM vec WHERE id = 1"))![0][0])), [1, 2.5, -0.1]);
      // And from the text into a table that is made for them.
      assert.equal(rowsIn(await copy(PG, a, [["vec", "vec"]], { what: "rows", there: "empty" })), 2);
      assert.deepEqual(await run(a, "SELECT HEX(v) FROM vec WHERE id = 1"), [["0000803F00002040CDCCCCBD"]]);
      await run(PG, "DROP TABLE vec");
    }
    for (const s of able) await run(s, "DROP TABLE vec");
    if (await has(MA, "CREATE TABLE marked (id int PRIMARY KEY, x xmltype)")) {
      await run(MA, "INSERT INTO marked VALUES (1, '<a>é</a>')");
      for (const b of [PG, MY]) { assert.equal(rowsIn(await copy(MA, b, [["marked", "marked"]])), 1); assert.deepEqual(await run(b, "SELECT x FROM marked"), [["<a>é</a>"]]); await run(b, "DROP TABLE marked"); }
      await run(MA, "DROP TABLE marked");
    } else assert.ok(process.env.OWL_DB_SET);
  });

  test("a type of an extension stays when the other side has it too", async () => {
    await run(PG, "CREATE EXTENSION citext; CREATE TABLE loose (id int PRIMARY KEY, w citext); INSERT INTO loose VALUES (1, 'Ab')");
    const r = await copy(PG, PG, [["loose", "loose2"]]);
    assert.deepEqual([rowsIn(r), await run(PG, "SELECT id FROM loose2 WHERE w = 'aB'")], [1, [["1"]]]);
    await run(PG, "DROP TABLE loose; DROP TABLE loose2; DROP EXTENSION citext");
  });

  test("an enum is held to its values wherever it goes", async () => {
    await run(PG, `CREATE TYPE state AS ENUM ('new', 'it''s', 'a\\b', 'A', 'a'); CREATE TABLE stated (id int PRIMARY KEY, s state NOT NULL DEFAULT 'it''s', u state); CREATE UNIQUE INDEX stated_u ON stated (u);
      INSERT INTO stated VALUES (1, 'a\\b', 'A'), (2, 'a', 'a'), (3, DEFAULT, NULL)`);
    const was = await run(PG, "SELECT id, s::text, u::text FROM stated ORDER BY id");
    for (const b of [MA, MY]) {
      assert.equal(rowsIn(await copy(PG, b, [["stated", "stated"]])), 3);
      assert.deepEqual(await run(b, "SELECT id, s, u FROM stated ORDER BY id"), was);
      assert.match((await ask<Structure>(b, { what: "structure", schema: b.schema, table: "stated" })).columns[1].type, /^enum\(/);
      assert.equal(rowsIn(await copy(b, PG, [["stated", "stated_back"]])), 3);
      assert.deepEqual(await run(PG, "SELECT id, s, u FROM stated_back ORDER BY id"), was);
      await run(PG, "INSERT INTO stated_back (id) VALUES (4)");
      const no = await ask<RunAnswer>(PG, { what: "run", tab: "w", sql: "INSERT INTO stated_back VALUES (5, 'other')", size: 1 });
      assert.match(no.failed?.error || "", /check constraint/);
      await run(PG, "DROP TABLE stated_back");
      await run(b, "DROP TABLE stated");
    }
    await run(PG, "DROP TABLE stated; DROP TYPE state");
  });

  // ---- into files, which the servers' own programs read again
  const client = (s: Server, sql: string | Buffer) => execFileSync("docker", ["exec", "-i", ...(s === PG ? ["-e", "PGOPTIONS=-c search_path=fresh"] : []), nameOf(s),
    ...(s === PG ? ["psql", "-qU", "shop", "-v", "ON_ERROR_STOP=1", "shop"] : [s === MA ? "mariadb" : "mysql", "-uroot", "-proot", "--default-character-set=utf8mb4", "fresh"])], { input: sql, encoding: "utf8", maxBuffer: 1 << 28 });
  const fresh = (s: Server) => { if (s === PG) client(s, "DROP SCHEMA IF EXISTS fresh CASCADE; CREATE SCHEMA fresh"); else docker("exec", nameOf(s), s === MA ? "mariadb" : "mysql", "-uroot", "-proot", "-e", "DROP DATABASE IF EXISTS fresh; CREATE DATABASE fresh; GRANT ALL ON fresh.* TO shop"); };
  const exported = async (s: Server, names: string[], over: Partial<ExportWish>) => {
    const x = new Exporter(), plan = await x.plan("x", side(s), { from: side(s).at, tables: names.map(name => ({ name, without: [] })), look: null, format: "sql", gzip: false, what: "both", product: s.product, drop: false, separator: ",", nil: "", names: true, bom: false, lines: false, ...over });
    assert.equal(plan.no, undefined);
    const file = path.join(tmp("owl-export-"), plan.name), r = await x.run("x", plan.id, file, () => {});
    assert.ok("done" in r, JSON.stringify(r));
    return { file, plan, done: r.done };
  };
  const made = (s: Server, schema: string, table: string) => ask<Structure>(s, { what: "structure", schema, table });

  for (const a of SERVERS) for (const b of SERVERS) test(`${a.product} into a file for ${b.product}: every value is the same`, async () => {
    fresh(b);
    const { file, done } = await exported(a, ["bills", "every", "people"], { product: b.product });
    assert.deepEqual(done.tables.map(t => t.rows).sort(), [2, 4, 4]);
    client(b, fs.readFileSync(file));
    // The copy is known to be right.
    await copy(a, b, [["every", "e_like"], ["people", "p_like"], ["bills", "b_like"]]);
    assert.deepEqual(await read(b, "fresh.every"), await read(b, "e_like"));
    for (const [x, y, by] of [["people", "p_like", "id"], ["bills", "b_like", "id"]]) assert.deepEqual(await run(b, `SELECT * FROM fresh.${x} ORDER BY ${by}`), await run(b, `SELECT * FROM ${y} ORDER BY ${by}`));
    // The next number comes after those that came with it.
    await run(b, "INSERT INTO fresh.people (name, boss) VALUES ('next', 5)");
    assert.equal(String((await run(b, "SELECT id FROM fresh.people WHERE name = 'next'"))![0][0]), "9");
    if (a === b) for (const t of ["bills", "every", "people"]) assert.deepEqual(partsOf(await made(a, a.schema, t), await made(b, "fresh", t), true).filter(p => !p.same), [], t);
    // It can be read a second time only when it drops them first.
    assert.throws(() => client(b, fs.readFileSync(file)));
    client(b, fs.readFileSync((await exported(a, ["bills", "every", "people"], { product: b.product, drop: true })).file));
    assert.equal(Number((await run(b, "SELECT count(*) FROM fresh.people"))![0][0]), 4);
    await run(b, "DROP TABLE b_like; DROP TABLE p_like; DROP TABLE e_like");
  });

  test("many rows go into a file, stopped or whole", async () => {
    for (const s of SERVERS) {
      const x = new Exporter(), dir = tmp("owl-export-"), w: ExportWish = { from: side(s).at, tables: [{ name: "lots", without: [] }], look: null, format: "json", gzip: false, what: "both", product: s.product, drop: false, separator: ",", nil: "", names: true, bom: false, lines: true };
      let plan = await x.plan("x", side(s), w);
      assert.deepEqual(await x.run("x", plan.id, path.join(dir, "a"), (_t, _n, rows) => { if (rows > 3000) x.stop("x"); }), { failed: { error: "Stopped." } });
      assert.deepEqual(fs.readdirSync(dir), []);
      plan = await x.plan("x", side(s), w);
      assert.ok("done" in await x.run("x", plan.id, path.join(dir, "a"), () => {}));
      const lines = fs.readFileSync(path.join(dir, "a"), "utf8").trim().split("\n");
      assert.deepEqual([lines.length, new Set(lines.map(l => (JSON.parse(l) as { id: number }).id)).size], [150000, 150000]);
      fresh(s);
      client(s, fs.readFileSync((await exported(s, ["lots"], {})).file));
      assert.equal(Number((await run(s, "SELECT count(*) FROM fresh.lots"))![0][0]), 150000);
    }
  });

  test("the rows of a CSV file are read by PostgreSQL as they were", async () => {
    fresh(PG);
    const { file } = await exported(PG, ["every"], { format: "csv" });
    client(PG, "CREATE TABLE fresh.every (LIKE public.every)");
    client(PG, Buffer.concat([Buffer.from("COPY fresh.every FROM STDIN (FORMAT csv, HEADER match);\n"), fs.readFileSync(file), Buffer.from("\\.\n")]));
    assert.deepEqual(await read(PG, "fresh.every"), await read(PG, "every"));
  });

  // MariaDB keeps JSON as a text, and does not say that it is any.
  test("CSV and JSON say the same on every server", async () => {
    for (const s of SERVERS) {
      const rows = JSON.parse(fs.readFileSync((await exported(s, ["every"], { format: "json" })).file, "utf8")) as Record<string, unknown>[], [r] = rows.filter(x => x.id === 1);
      assert.equal(rows.length, 4);
      assert.deepEqual([r.yes === (s === PG ? true : 1), r.small, r.n, r.f, r.d, r.day, r.doc, r.body, r.file, r.few, r.own], [true, -3, 1.5, 0.1, 1.7976931348623157e308, "2026-12-24", s === MA ? '{"a": "é", "b": [1, 2.5]}' : { a: "é", b: [1, 2.5] }, "x\\y'z\n\t\"", "\\x00ff10", "😀?$1", "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"], s.product);
      const csv = fs.readFileSync((await exported(s, ["people"], { format: "csv", separator: ";", nil: "NULL" })).file, "utf8").trim().split("\n");
      assert.deepEqual([csv[0], ...csv.slice(1).sort()], ["id;name;boss", "0;zero;NULL", "5;Cy;8", "7;Ann;NULL", "8;Bob;7"]);
    }
  });

  // ---- the result of SQL
  const resulted = async (s: Server, format: ExportWish["format"], over: Partial<NonNullable<ExportWish["result"]>> = {}, stop = false) => {
    const x = new Exporter(), plan = await x.plan("r", side(s), { from: side(s).at, tables: [{ name: "query 1", without: [] }], look: null, format, gzip: false, what: "rows", product: s.product, drop: false, separator: ",", nil: "", names: true, bom: false, lines: true, result: { tab: "w", sort: null, all: true, into: "every", ...over } });
    assert.equal(plan.no, undefined);
    const dir = tmp("owl-export-"), file = path.join(dir, plan.name), r = await x.run("r", plan.id, file, (_t, _n, rows) => { if (stop && rows > 3000) x.stop("r"); });
    return { dir, file, plan, r, text: () => fs.readFileSync(file, "utf8") };
  };
  test("a result goes into a file, and the server reads it as it was", async () => {
    for (const s of SERVERS) {
      fresh(s);
      client(s, `CREATE TABLE fresh.every (LIKE ${s === PG ? "public" : "`shop`"}.every)`.replace(/^(.*) \((LIKE .*)\)$/, s === PG ? "$1 ($2)" : "$1 $2"));
      await run(s, "SELECT * FROM every");
      const sql = await resulted(s, "sql");
      assert.ok("done" in sql.r, JSON.stringify(sql.r));
      client(s, sql.text());
      // MariaDB and MySQL show six digits of a float, which is said.
      const but = (rows: Awaited<ReturnType<typeof read>>) => (s === PG ? rows : rows!.map(r => r.map((v, i) => (i === 5 && v !== null ? Number(v).toPrecision(5) : v))));
      assert.deepEqual(but(await read(s, "fresh.every")), but(await read(s, "every")), s.product);
      await run(s, `SELECT id, name AS id, ${s === PG ? "'\\x00ff'::bytea" : "x'00ff'"} AS b${s === PG ? ", ARRAY['x','y'] AS list, B'101' AS bits" : ""} FROM people ORDER BY people.id`);
      const sorted = await resulted(s, "json", { sort: { column: 0, desc: true } }), rows = sorted.text().trim().split("\n").map(l => JSON.parse(l) as Record<string, unknown>);
      assert.deepEqual(rows[0], { id: 8, id_2: "Bob", b: "\\x00ff", ...(s === PG ? { list: "{x,y}", bits: "101" } : {}) }, s.product);
      assert.deepEqual(rows.map(r => r.id), [8, 7, 5, 0]);
    }
  });
  test("a big result goes into a file whole, by running it again only to read", async () => {
    for (const s of SERVERS) {
      await run(s, `SELECT id, ${s === PG ? "'\\x0a'::bytea" : "x'0a'"} AS b FROM lots`);
      const all = await resulted(s, "csv"), lines = all.text().trim().split("\n");
      assert.deepEqual([lines.length, new Set(lines).size, lines[1].endsWith(",\\x0a"), all.plan.kept], [150001, 150001, true, { total: 10000, capped: true, again: true }], s.product);
      const first = await resulted(s, "csv", { all: false });
      assert.equal(first.text().trim().split("\n").length, 10001);
      const stopped = await resulted(s, "csv", {}, true);
      assert.deepEqual([stopped.r, fs.readdirSync(stopped.dir)], [{ failed: { error: "Stopped." } }, []]);
      // Not by itself, so what came before it would be missing.
      await run(s, "SELECT 1; SELECT id FROM lots");
      assert.equal((await resulted(s, "csv")).plan.kept?.again, false);
      // What it runs again cannot write.
      if (s === PG) {
        await run(s, "CREATE TABLE marks (n int); CREATE FUNCTION mark(i int) RETURNS int LANGUAGE plpgsql AS 'BEGIN IF i = 1 THEN INSERT INTO marks VALUES (i); END IF; RETURN i; END'");
        await run(s, "SELECT mark(id::int) FROM lots");
        const no = await resulted(s, "csv");
        assert.ok("failed" in no.r && /read-only/.test(no.r.failed.error), JSON.stringify(no.r));
        assert.equal(await count(s, "marks"), 1);
        await run(s, "DROP FUNCTION mark; DROP TABLE marks");
      }
    }
  });

  // ---- and from files. `fresh` is another schema, which on MariaDB and MySQL is another database
  const imported = async (s: Server, file: string, table: string, over: Partial<ImportWish> = {}, tell: (x: Importer, rows: number) => void = () => {}) => {
    const x = new Importer(), to: Side = { ...side(s), at: { ...side(s).at, schema: "fresh" } };
    await x.choose("i", file);
    const plan = await x.plan("i", to, { to: to.at, table, fresh: null, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "stop", ...over });
    assert.equal(plan.no, undefined, `${s.product} ${table}`);
    return { plan, r: await x.run("i", plan.id, n => tell(x, n)) };
  };
  const like = (s: Server, table: string) => client(s, s === PG ? `CREATE TABLE fresh.${table} (LIKE public.${table} INCLUDING ALL)` : `CREATE TABLE fresh.${table} LIKE shop.${table}`);
  const text = (rows: string, name = "x.csv") => { const f = path.join(tmp("owl-import-"), name); fs.writeFileSync(f, rows); return f; };
  for (const format of ["csv", "json"] as const) test(`a ${format.toUpperCase()} file of any server goes into a table of any other, as it was`, async () => {
    for (const s of SERVERS) { fresh(s); like(s, "every"); }
    for (const a of SERVERS) {
      const { file } = await exported(a, ["every"], { format, gzip: a === MA, separator: a === MY ? ";" : ",", lines: a === MY });
      for (const b of SERVERS) {
        const { r } = await imported(b, file, "every");
        assert.deepEqual(r, { done: { rows: 4 } }, `${a.product} to ${b.product}`);
        // The copy is known to be right. JSON is written in its own way by each, and so is the most of a float.
        await copy(a, b, [["every", "i_like"]]);
        const but = (rows: Awaited<ReturnType<typeof read>>) => rows!.map(x => x.map((v, i) => (i === 5 && v !== null ? Number(v).toPrecision(5) : i === 11 && v !== null ? JSON.stringify(JSON.parse(String(v))) : v)));
        assert.deepEqual(but(await read(b, "fresh.every")), but(await read(b, "i_like")), `${a.product} to ${b.product}`);
        await run(b, `DROP TABLE i_like; DELETE FROM fresh.every WHERE id > 0`);
      }
    }
  });
  test("a row of a CSV file that does not fit is found, and nothing stays", async () => {
    for (const s of SERVERS) {
      fresh(s);
      if (s === PG) client(s, "CREATE TABLE fresh.people (id bigserial PRIMARY KEY, name text NOT NULL UNIQUE, boss bigint)"); else like(s, "people");
      const many = (bad: Record<number, string>) => text(`id,name\n${Array.from({ length: 2400 }, (_, i) => bad[i + 1] ?? `${i + 1},n${i + 1}`).join("\n")}\n`);
      for (const [bad, line, says] of [[{ 1500: "x,y" }, 1501, /bigint|incorrect/i], [{ 1500: "1400,y" }, 1501, /duplicate/i], [{ 2400: "2400,n7" }, 2401, /duplicate/i], [{ 3: "3,\n" }, 4, /null/i]] as const) {
        const { r } = await imported(s, many(bad), "people", { map: ["id", "name"] });
        assert.ok("failed" in r && r.failed.line === line && says.test(r.failed.error), `${s.product} ${JSON.stringify([bad, r])}`);
        assert.equal(await count(s, "fresh.people"), 0);
      }
      const stopped = await imported(s, many({}), "people", {}, (x, n) => { if (n) x.stop("i"); });
      assert.deepEqual([stopped.r, await count(s, "fresh.people")], [{ failed: { error: "Stopped." } }, 0]);
      // What is not in the file is left to the table, and its next number comes after.
      assert.deepEqual((await imported(s, many({}), "people")).r, { done: { rows: 2400 } });
      assert.deepEqual((await imported(s, text("name\nlast\n"), "people")).r, { done: { rows: 1 } });
      assert.equal(String((await run(s, "SELECT id FROM fresh.people WHERE name = 'last'"))![0][0]), "2401");
    }
  });
  test("a big CSV file goes in whole, and a table that takes nothing back says so", async () => {
    for (const s of SERVERS) {
      fresh(s);
      like(s, "lots");
      const { file } = await exported(s, ["lots"], { format: "csv" });
      assert.deepEqual((await imported(s, file, "lots")).r, { done: { rows: 150000 } });
      assert.equal(String((await run(s, `SELECT count(*) FROM fresh.lots a JOIN ${s === PG ? "public" : "shop"}.lots b ON a.id = b.id AND a.v = b.v`))![0][0]), "150000");
      if (s === PG) continue;
      client(s, "CREATE TABLE fresh.old (id int PRIMARY KEY, name varchar(20)) ENGINE=MyISAM");
      const { plan, r } = await imported(s, text("id,name\n1,a\n2,b\n2,c\n"), "old");
      assert.ok(!plan.atomic && "failed" in r && r.partly === 4, JSON.stringify(r));
    }
  });

  test("a file of any server makes a new table on any other, with types that hold all of it", async () => {
    const make = async (s: Server, file: string, over: Partial<ImportWish> = {}, tell: (x: Importer, rows: number) => void = () => {}) => {
      const x = new Importer(), to: Side = { ...side(s), at: { ...side(s).at, schema: "fresh" } };
      await x.choose("i", file);
      const plan = await x.plan("i", to, { to: to.at, table: null, fresh: { columns: null, key: "guess" }, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "stop", ...over });
      assert.equal(plan.no, undefined, s.product);
      return { plan, r: await x.run("i", plan.id, n => tell(x, n)) };
    };
    const there = async (s: Server) => Number((await run(s, "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'fresh'"))![0][0]);
    for (const s of SERVERS) fresh(s);
    for (const format of ["csv", "json"] as const) for (const a of SERVERS) {
      const { file } = await exported(a, ["every"], { format });
      for (const b of SERVERS) {
        const { plan, r } = await make(b, file, { table: "every" });
        assert.deepEqual(r, { done: { rows: 4 } }, `${format} ${a.product} to ${b.product}\n${plan.sql}`);
        assert.equal(String((await run(b, "SELECT big FROM fresh.every WHERE id = 1"))![0][0]), "9007199254740993");
        await run(b, "DROP TABLE fresh.every");
      }
    }
    const rows = (bad = "") => text(`ID,Name,Zip,At,Day,Moment,Price,Big,Ratio,Ok,Doc,Clock,Who\n${Array.from({ length: 2400 }, (_, i) => (i === 1500 && bad) || `${i + 1},"\u{1f600} ${i}",0${i},2026-01-02T03:04:05+07:00,2026-01-02,2026-01-02T03:04,${i}.25,99999999999999999999,${i}.5e-07,true,"{""a"": [${i}]}",10:20:30,a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11`).join("\n")}\n`, "New People.csv");
    for (const s of SERVERS) {
      const { plan, r } = await make(s, rows());
      assert.deepEqual([r, plan.into, plan.fresh!.key], [{ done: { rows: 2400 } }, "new_people", 0], `${s.product}\n${plan.sql}`);
      const [got] = (await run(s, `SELECT name, zip, ${s === PG ? "(at AT TIME ZONE 'UTC')::text, day::text, moment::text, price::text, big::text, ratio::text" : "at, day, moment, price, big, ratio"} FROM fresh.new_people WHERE id = 2`))!.map(x => x.map(String));
      assert.deepEqual([got[0], got[1], got[2].slice(0, 19), got[3], got[4].slice(0, 19), got[5], got[6], Number(got[7])], ["\u{1f600} 1", "01", "2026-01-01 20:04:05", "2026-01-02", "2026-01-02 03:04:00", "1.25", "99999999999999999999", 1.5e-7], s.product);
      const made = await ask<Structure>(s, { what: "structure", schema: "fresh", table: "new_people" });
      assert.deepEqual(made.columns.filter(c => c.key).map(c => c.name), ["id"]);
      // It never touches one that is there, also when that came in between.
      const x = new Importer(), to: Side = { ...side(s), at: { ...side(s).at, schema: "fresh" } };
      await x.choose("i", text("a\nb\n", "late.csv"));
      const late = await x.plan("i", to, { to: to.at, table: null, fresh: { columns: null, key: "guess" }, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "stop" });
      await run(s, "CREATE TABLE fresh.late (a int); INSERT INTO fresh.late VALUES (1)");
      assert.ok("failed" in await x.run("i", late.id, () => {}));
      assert.equal(await count(s, "fresh.late"), 1);
      await run(s, "DROP TABLE fresh.new_people; DROP TABLE fresh.late");
      // Failed or stopped, there is no table.
      const own = { name: null, type: null, out: false }, bad = await make(s, rows("1,x,0,,,,,,,,,,"), { fresh: { columns: Array.from({ length: 13 }, () => own), key: 0 } });
      assert.ok("failed" in bad.r && bad.r.failed.line === 1502 && !bad.r.left, `${s.product} ${JSON.stringify(bad.r)}`);
      assert.equal(await there(s), 0);
      const stopped = await make(s, rows(), {}, (x, n) => { if (n) x.stop("i"); });
      assert.deepEqual([stopped.r, await there(s)], [{ failed: { error: "Stopped." } }, 0], s.product);
    }
  });

  test("rows that do not fit are left out, whatever is wrong with them, and all others go in", async () => {
    for (const s of SERVERS) {
      fresh(s);
      const my = s !== PG;
      client(s, `CREATE TABLE fit (id bigint PRIMARY KEY, name varchar(8) NOT NULL UNIQUE, n int CHECK (n < 5000), day date, boss bigint, FOREIGN KEY (boss) REFERENCES fit (id));
        CREATE TABLE a (id bigint PRIMARY KEY, email varchar(50) UNIQUE, v int); INSERT INTO a VALUES (1,'a',1),(2,'b',2)`);
      // By the number of the row. 10 refers to a later one, which is fine, and 1501 to one that is left out.
      const bad: Record<number, string> = { 3: "3,much too long,1,,", 4: "x,n4,1,,", 700: "700,n7,1,,", 701: "701,,1,,", 702: "702,n702,9999,,", 703: "703,n703,1,2026-02-30,", 1200: "1200,n1200,99999999999,,", 1500: "1500,n1500,1,,424242", 1501: "1501,n1501,1,,1500", 1502: "1502,n1502", 2400: "5,n2400,1,," };
      const file = text(`id,name,n,day,boss\n${Array.from({ length: 2400 }, (_, i) => bad[i + 1] ?? `${i + 1},n${i + 1},1,2026-01-02,${i + 1 === 10 ? 20 : ""}`).join("\n")}\n`);
      const x = new Importer(), to: Side = { ...side(s), at: { ...side(s).at, schema: "fresh" } };
      const go = async (f: string, over: Partial<ImportWish>) => { await x.choose("i", f); const p = await x.plan("i", to, { to: to.at, table: "fit", fresh: null, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "skip", ...over }); assert.equal(p.no, undefined, s.product); return x.run("i", p.id, () => {}); };
      const r = await go(file, {});
      assert.ok("done" in r, `${s.product} ${JSON.stringify(r)}`);
      assert.deepEqual([r.done.rows, r.done.out!.count, r.done.out!.first.map(o => o.line - 1)], [2400 - 11, 11, Object.keys(bad).map(Number)], `${s.product} ${JSON.stringify(r.done.out)}`);
      assert.equal(await count(s, "fresh.fit"), 2400 - 11);
      assert.equal(String((await run(s, "SELECT boss FROM fresh.fit WHERE id = 10"))![0][0]), "20");
      // They come out as they were, and each is refused again.
      const left = path.join(tmp("owl-import-"), "left.csv");
      await x.saveOut("i", left);
      assert.equal(fs.readFileSync(left, "utf8"), `id,name,n,day,boss\n${Object.values(bad).join("\n")}\n`);
      const again = await go(left, {});
      assert.ok("failed" in again && /None of the rows fits/.test(again.failed.error), `${s.product} ${JSON.stringify(again)}`);
      assert.equal(await count(s, "fresh.fit"), 2400 - 11);
      // With rows that are there. What is counted is right after rows were taken back.
      const rows = `id,email,v\n1,zz,9\n3,c,3\n9,b,1\n4,d,x\n2,b,7\n5,e,5\n`, all = async () => (await run(s, "SELECT * FROM fresh.a ORDER BY id"))!.map(v => v.join(" "));
      for (const [there, done, want] of [["skip", { rows: 2, skipped: 2 }, ["1 a 1", "2 b 2", "3 c 3", "5 e 5"]], ["update", { rows: 2, updated: 2 }, ["1 zz 9", "2 b 7", "3 c 3", "5 e 5"]]] as const) {
        client(s, "DELETE FROM a; INSERT INTO a VALUES (1,'a',1),(2,'b',2)");
        const u = await go(text(rows), { table: "a", there });
        assert.ok("done" in u, `${s.product} ${JSON.stringify(u)}`);
        const { out, ...rest } = u.done;
        assert.deepEqual([rest, out!.first.map(o => o.line), await all()], [done, [4, 5], want], `${s.product} ${there} ${JSON.stringify(out)}`);
      }
      // Stopped, or nothing to take rows back: as before.
      await x.choose("i", text(`id,email\n${Array.from({ length: 3000 }, (_, i) => `${i + 10},${i ? `m${i}` : "a".repeat(60)}`).join("\n")}\n`));
      const p = await x.plan("i", to, { to: to.at, table: "a", fresh: null, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "skip" });
      assert.deepEqual(await x.run("i", p.id, n => { if (n) x.stop("i"); }), { failed: { error: "Stopped." } });
      assert.equal(await count(s, "fresh.a"), 4);
      if (!my) continue;
      client(s, "CREATE TABLE old (id int PRIMARY KEY) ENGINE=MyISAM");
      const old = await go(text("id\n1\nx\n2\n"), { table: "old" });
      assert.ok("failed" in old && old.partly, JSON.stringify(old));
    }
  });

  test("what only JSON has goes into arrays, JSON and big numbers of PostgreSQL", async () => {
    fresh(PG);
    client(PG, "CREATE TABLE fresh.odd (id int PRIMARY KEY, tags text[], grid int[], docs jsonb[], doc jsonb, n numeric)");
    const { r } = await imported(PG, text('[{"id":1,"tags":["a,b","q\\"\\\\",null,"","NULL"],"grid":[[1,2],[3,4]],"docs":[{"a":"\\"x"}],"doc":"plain","n":12345678901234567890123.4500},{"id":2,"doc":{"b":1.10},"tags":[]}]', "x.json"), "odd");
    assert.deepEqual(r, { done: { rows: 2 } });
    assert.deepEqual(await run(PG, "SELECT to_jsonb(tags)::text, grid::text, docs[1]::text, doc::text, n::text FROM fresh.odd ORDER BY id"),
      [['["a,b", "q\\"\\\\", null, "", "NULL"]', "{{1,2},{3,4}}", '{"a": "\\"x"}', '"plain"', "12345678901234567890123.4500"], ["[]", null, null, '{"b": 1.10}', null]]);
  });
  test("a row that is there is skipped or updated by its key, and never one with another key", async () => {
    for (const s of SERVERS) {
      fresh(s);
      const my = s !== PG;
      client(s, `CREATE TABLE a (id ${my ? "bigint unsigned AUTO_INCREMENT" : "bigserial"} PRIMARY KEY, email varchar(50) UNIQUE, v int, own varchar(9) DEFAULT 'mine');
        CREATE TABLE two (x varchar(10), y int, email varchar(50) UNIQUE, v int, PRIMARY KEY (x, y));
        CREATE TABLE moment (id timestamp(6) NOT NULL PRIMARY KEY, email varchar(50) UNIQUE);
        CREATE TABLE amount (id decimal(30,10) NOT NULL PRIMARY KEY, email varchar(50) UNIQUE)`);
      const start = () => client(s, "DELETE FROM a; DELETE FROM two; DELETE FROM moment; DELETE FROM amount; INSERT INTO a (id, email, v) VALUES (1,'a',1),(2,'b',2); INSERT INTO two VALUES ('k',1,'a',1),('k',2,'b',2); INSERT INTO moment VALUES ('2026-01-02 03:04:05.123456','a'); INSERT INTO amount VALUES (12345678901234567890.0123456789,'a')");
      const all = async (t: string, by = "1, 2") => (await run(s, `SELECT * FROM fresh.${t} ORDER BY ${by}`))!.map(r => r.join(" "));
      const go = async (t: string, rows: string, there: ImportWish["there"]) => (await imported(s, text(rows), t, { there })).r;
      start();
      assert.deepEqual(await go("a", "id,email,v\n1,zz,9\n3,c,3\n3,cc,4\n2,b,2\n", "skip"), { done: { rows: 1, skipped: 3 } }, s.product);
      assert.deepEqual(await all("a"), ["1 a 1 mine", "2 b 2 mine", "3 c 3 mine"]);
      start();
      assert.deepEqual(await go("a", "id,email,v\n1,zz,9\n3,c,3\n3,cc,4\n2,b,2\n", "update"), { done: { rows: 1, updated: 3 } }, s.product);
      assert.deepEqual(await all("a"), ["1 zz 9 mine", "2 b 2 mine", "3 cc 4 mine"]);
      // Many, over more than one part, and the same file twice.
      const big = `id,v\n${Array.from({ length: 2500 }, (_, i) => `${i + 1},${i}`).join("\n")}\n`;
      assert.deepEqual([await go("a", big, "update"), await go("a", big, "update"), await go("a", big, "skip")], [{ done: { rows: 2497, updated: 3 } }, { done: { rows: 0, updated: 2500 } }, { done: { rows: 0, skipped: 2500 } }]);
      assert.deepEqual((await all("a")).slice(0, 2), ["1 zz 0 mine", "2 b 1 mine"]);
      // Another key with what has to be unique.
      for (const there of ["skip", "update"] as const) for (const [t, rows, line] of [["a", "id,email,v\n5,x,5\n9,b,99\n", 3], ["two", "x,y,email,v\nk,1,a,5\nnew,1,b,99\n", 3], ["two", "x,y,email,v\nk,3,a,5\n", 2], ["moment", "id,email\n2027-01-02 03:04:05,a\n", 2], ["amount", "id,email\n5,a\n", 2]] as const) {
        start();
        const was = await all(t), r = await go(t, rows, there);
        assert.ok("failed" in r && r.failed.line === line && (s === PG ? /unique/ : /another .* has to be unique: /).test(r.failed.error), `${s.product} ${there} ${t} ${JSON.stringify(r)}`);
        assert.deepEqual(await all(t), was);
      }
      start();
      const clash = await go("a", "id,email,v\n1,b,5\n", "update");
      assert.ok("failed" in clash && /duplicate/i.test(clash.failed.error), JSON.stringify(clash));
      assert.deepEqual(await go("moment", "id,email\n2026-01-02 03:04:05.123456,q\n", "update"), { done: { rows: 0, updated: 1 } });
      assert.deepEqual(await go("amount", "id,email\n12345678901234567890.0123456789,q\n", "update"), { done: { rows: 0, updated: 1 } });
      assert.deepEqual([await all("moment", "1"), await all("amount", "1")].flat().map(r => r.replace("+00", "")), ["2026-01-02 03:04:05.123456 q", "12345678901234567890.0123456789 q"]);
      if (!my) continue;
      client(s, "CREATE TABLE old (id int AUTO_INCREMENT PRIMARY KEY, email varchar(50) UNIQUE) ENGINE=MyISAM; INSERT INTO old VALUES (1,'a'),(2,'b')");
      const r = await go("old", "id,email\n9,b\n", "update");
      assert.ok("failed" in r && /another id that has/.test(r.failed.error), JSON.stringify(r));
      assert.deepEqual(await all("old"), ["1 a", "2 b"]);
    }
  });

  // ---- .sql files, into a database of its own
  const admin = (s: Server, sql: string, db = "") => execFileSync("docker", ["exec", "-i", nameOf(s), ...(s === PG ? ["psql", "-qU", "shop", "-v", "ON_ERROR_STOP=1", db || "shop"] : [s === MA ? "mariadb" : "mysql", "-uroot", "-proot", "--default-character-set=utf8mb4", ...(db ? [db] : [])])], { input: sql, encoding: "utf8" });
  const again = async (s: Server) => {
    s.c!.databases.choose("g", ["shop", "again"]);
    await s.c!.links.ask("g", "again", { what: "shut" }).catch(() => {});
    if (s === PG) { admin(s, "DROP DATABASE IF EXISTS again WITH (FORCE)"); admin(s, "CREATE DATABASE again"); }
    else admin(s, "DROP DATABASE IF EXISTS again; CREATE DATABASE again; GRANT ALL ON *.* TO shop");
  };
  const there = (s: Server): Side => ({ at: { group: "g", database: "again", schema: "" }, product: s.product, readOnly: false, ask: a => s.c!.links.ask("g", "again", a) });
  const inAgain = async (s: Server, sql: string) => { const r = await there(s).ask<RunAnswer>({ what: "run", tab: "w", sql, size: 1000 }); assert.equal(r.failed, undefined, JSON.stringify(r.failed)); return r.page?.rows; };
  const script = async (s: Server, file: string, tell: (x: Scripts, n: number) => void = () => {}) => {
    const x = new Scripts();
    await x.choose("s", file);
    const plan = await x.plan("s", there(s), () => {});
    assert.equal(plan.no, undefined, s.product);
    return { plan, r: await x.run("s", plan.id, n => tell(x, n)) };
  };
  const ODD = "it''s; \"a\" ? $1 :b -- c /* d */ # \u00e9\u{1f600}";
  const dump = (s: Server, db: string) => execFileSync("docker", ["exec", nameOf(s), ...(s === PG ? ["pg_dump", "-U", "shop", "-n", "dumped", db] : [s === MA ? "mariadb-dump" : "mysqldump", "-uroot", "-proot", "--routines", "--triggers", "--hex-blob", ...(s === MY ? ["--set-gtid-purged=OFF"] : []), db])], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  const plainly = (d: string) => d.replace(/^\\(un)?restrict .*$/gm, "").replace(/^-- (Host|Dump completed|Dumping routines).*$/gm, "");
  for (const s of SERVERS) test(`a file that the own program of ${s.product} dumped is made again as it was`, async () => {
    await again(s);
    const q = (t: string) => (s === PG ? `dumped.${t}` : t);
    if (s === PG) admin(s, "DROP SCHEMA IF EXISTS dumped CASCADE; CREATE SCHEMA dumped"); else admin(s, "DROP DATABASE IF EXISTS dumped; CREATE DATABASE dumped");
    const from = s === PG ? "public" : "shop", into = s === PG ? "shop" : "dumped";
    admin(s, ["every", "people", "lots"].map(t => (s === PG ? `CREATE TABLE dumped.${t} (LIKE public.${t} INCLUDING ALL EXCLUDING DEFAULTS)` : `CREATE TABLE ${t} LIKE ${from}.${t}`) + `; INSERT INTO ${q(t)} ${s === PG ? "OVERRIDING SYSTEM VALUE " : ""}SELECT * FROM ${from}.${t}`).join(";\n"), into);
    admin(s, `CREATE TABLE ${q("odd")} (id int PRIMARY KEY, name varchar(200)); INSERT INTO ${q("odd")} VALUES (1, '${ODD}'), (2, NULL), (3, ''), (4, '\\\\N'), (5, 'tab\tnew\nline\\\\end');
      CREATE VIEW ${q("seen")} AS SELECT id, 'a;b' AS x FROM ${q("odd")};`, into);
    admin(s, s === PG ? `CREATE FUNCTION dumped.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.name := NEW.name || ';'; RETURN NEW; END $$;
        CREATE FUNCTION dumped.two() RETURNS bigint BEGIN ATOMIC SELECT CASE WHEN true THEN 1 ELSE 2 END; SELECT count(*) FROM dumped.odd; END; CREATE TRIGGER t BEFORE INSERT ON dumped.odd FOR EACH ROW EXECUTE FUNCTION dumped.f();`
      : `DELIMITER //\nCREATE TRIGGER t BEFORE INSERT ON odd FOR EACH ROW BEGIN SET NEW.name = CONCAT(NEW.name, ';'); SET @a = 1; END//\nCREATE PROCEDURE two() BEGIN SELECT 1; SELECT 'x;y'; END//\nDELIMITER ;\n`, into);
    const was = dump(s, into), { plan, r } = await script(s, text(was, "dump.sql"));
    assert.ok("done" in r, JSON.stringify(r));
    assert.deepEqual([plan.undo, r.done.statements, r.done.rows], [s === PG ? "all" : "none", plan.statements, plan.rows]);
    assert.ok(s !== PG || plan.rows > 150000);
    const now = plainly(dump(s, "again")).replaceAll("`again`", "`dumped`").split("\n"), then = plainly(was).split("\n"), off = then.findIndex((l, i) => l !== now[i]);
    assert.ok(off < 0 && now.length === then.length, `line ${off + 1}\n${then[off]?.slice(0, 300)}\n${now[off]?.slice(0, 300)}`);
  });
  test("a file that OwlShell exported is made again, for any server", async () => {
    for (const a of SERVERS) for (const b of SERVERS) {
      await again(b);
      const { file } = await exported(a, ["every", "people"], { product: b.product, gzip: b === MA }), { r } = await script(b, file);
      assert.ok("done" in r, `${a.product} for ${b.product}: ${JSON.stringify(r)}`);
      if (a === b) assert.deepEqual(await read(b, "every", inAgain), await read(b, "every"));
      assert.equal(String((await inAgain(b, "SELECT count(*) FROM people"))![0][0]), String(await count(a, "people")));
    }
  });
  test("a .sql file that fails or is stopped leaves what was said", async () => {
    for (const s of SERVERS) {
      await again(s);
      const n = async () => Number((await inAgain(s, "SELECT count(*) FROM a"))![0][0]);
      const made = await script(s, text("CREATE TABLE a (id int PRIMARY KEY, name varchar(200));\nINSERT INTO a VALUES (1, 'why? $1');\n"));
      assert.deepEqual([made.r, await n()], [{ done: { statements: 2, rows: 0 } }, 1]);
      const rows = await script(s, text("INSERT INTO a VALUES (2, 'b');\n\nINSERT INTO a VALUES (1, 'c');\nINSERT INTO a VALUES (3, 'd');\n"));
      assert.ok("failed" in rows.r && rows.r.failed.line === 3 && /duplicate/i.test(rows.r.failed.error) && rows.r.undo === (s === PG ? "all" : "rows"), JSON.stringify(rows.r));
      assert.equal(await n(), 1);
      const more = await script(s, text("INSERT INTO a VALUES (2, 'b');\nCREATE TABLE b (id int);\nSELECT nothing FROM nowhere;\nINSERT INTO a VALUES (3, 'd');\n"));
      assert.ok("failed" in more.r && more.r.failed.line === 3 && more.r.undo === (s === PG ? "all" : "none"), JSON.stringify(more.r));
      assert.equal(await n(), s === PG ? 1 : 2);
      // Stopped in the middle of a statement that takes long.
      const x = new Scripts(), at = Date.now();
      await x.choose("s", text(`INSERT INTO a VALUES (7, 'x');\nSELECT ${s === PG ? "pg_sleep" : "SLEEP"}(60);\nINSERT INTO a VALUES (8, 'x');\n`));
      const plan = await x.plan("s", there(s), () => {});
      setTimeout(() => x.stop("s"), 1000);
      const r = await x.run("s", plan.id, () => {});
      assert.ok("failed" in r && r.failed.error === "Stopped." && Date.now() - at < 15000, JSON.stringify(r));
      assert.equal(await n(), s === PG ? 1 : 2);
    }
  });

  test("a value that does not fit stops it, and is said", async () => {
    await run(PG, `CREATE TABLE odd (k text PRIMARY KEY, mood text[], span interval); INSERT INTO odd VALUES ('a', '{x,"y z"}', '1 day'), ('A', NULL, NULL)`);
    const ok = await copy(PG, MA, [["odd", "odd"]]);
    assert.equal(rowsIn(ok), 2);           // a and A are two there as well
    assert.deepEqual(ok.plan.tables[0].say.map(s => s.split(":")[0]), ["k", "mood", "span"]);
    await run(MA, "DROP TABLE odd");
    await run(PG, `INSERT INTO odd VALUES ('${"x".repeat(300)}')`);
    const bad = await copy(PG, MA, [["odd", "odd"]]);
    assert.ok("failed" in bad.answer && /too long/i.test(bad.answer.failed.error), JSON.stringify(bad.answer));
    assert.ok(!(await tables(MA)).includes("odd"));
  });

  test("the connection is lost on the way: what is left is told, or nothing is", async () => {
    for (const [a, b] of [[PG, MA], [MA, PG]] as const) {
      const c = new Copier(), plan = await planOf(c, a, b, wish(a, b, [["lots", "gone"]]));
      const r = await c.run("j", plan.id, [], (_t, _n, rows) => { if (rows > 3000) b.c!.links.close("g"); });
      assert.ok("failed" in r, JSON.stringify(r));
      await b.c!.links.connect("g", { password: "pw", remember: false });
      // It tidies up on its way out when it can, so what it tells may be done already.
      for (const end = Date.now() + 5000; Date.now() < end && b === PG && (await tables(b)).includes("gone");) await new Promise(res => setTimeout(res, 200));
      if ((await tables(b)).includes("gone")) assert.deepEqual(r.left, ["DROP TABLE `shop`.`gone`"]);
    }
  });
});
