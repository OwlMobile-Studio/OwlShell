import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Pieces, type Piece } from "../../app/db/pieces.ts";
import { Scripts, kindOf } from "../../app/db/script.ts";
import { Refusal } from "../../app/db/process.ts";
import type { Side } from "../../app/db/copy.ts";
import type { Ask } from "../../app/db/link.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";
import { tmp } from "../helpers/tmp.ts";

const cutUp = (text: string, product: SqlProduct, size: number): Piece[] => {
  const p = new Pieces(product), out: Piece[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...p.read(text.slice(i, i + size)));
  return [...out, ...p.end()];
};
const same = (text: string, product: SqlProduct, want: [number, string][]) => {
  for (const size of [1, 2, 3, 7, 64, 101, 1 << 20]) assert.deepEqual(cutUp(text, product, size).map(p => ("rows" in p ? [p.line, JSON.stringify(p.rows)] : [p.line, p.sql])), want, `${product} by ${size}`);
};

test("a file for PostgreSQL is cut into its statements, however it is read", () => {
  same(`-- one; two
\\restrict abc
SELECT 'a;''b\\', "x;""y"; /* a /* b; */ c; */
SELECT E'it\\'s; ''' , 1 ;;
CREATE FUNCTION f() RETURNS int AS $x$ BEGIN; $$ ; $$ END; $x$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION g() RETURNS int BEGIN ATOMIC SELECT CASE WHEN true THEN 1 END; SELECT 2; END;
CREATE RULE r AS ON INSERT TO t DO ALSO (SELECT 1; SELECT 2);
SELECT a$b$c, $1; select 5 - -3 -- end
`, "PostgreSQL", [[3, `SELECT 'a;''b\\', "x;""y"`], [4, "SELECT E'it\\'s; ''' , 1"], [5, "CREATE FUNCTION f() RETURNS int AS $x$ BEGIN; $$ ; $$ END; $x$ LANGUAGE plpgsql"],
    [6, "CREATE OR REPLACE FUNCTION g() RETURNS int BEGIN ATOMIC SELECT CASE WHEN true THEN 1 END; SELECT 2; END"], [7, "CREATE RULE r AS ON INSERT TO t DO ALSO (SELECT 1; SELECT 2)"], [8, "SELECT a$b$c, $1"], [8, "select 5 - -3 -- end"]]);
});

test("rows after a COPY are read as pg_dump writes them", () => {
  same("\nCOPY public.\"a b\" (id, x) FROM stdin;\n1\ta\\tb\\\\n\\n\n2\t\\N\n3\t\n\\.\n\nSELECT 1;\nCOPY t FROM stdin;\n\\.\nCOPY t (a) FROM stdin;\n;x'\n", "PostgreSQL",
    [[2, 'COPY public."a b" (id, x) FROM stdin'], [3, JSON.stringify([["1", "a\tb\\n\n"], ["2", null], ["3", ""]])], [8, "SELECT 1"], [9, "COPY t FROM stdin"], [11, "COPY t (a) FROM stdin"], [12, JSON.stringify([[";x'"]])]]);
  const many = cutUp(`COPY t (a) FROM stdin;\n${Array.from({ length: 2500 }, (_, i) => `${i}\n`).join("")}\\.\n`, "PostgreSQL", 1000).filter(p => "rows" in p);
  let next = 2;
  for (const p of many) { assert.equal(p.line, next); assert.equal(p.rows[0][0], String(next - 2)); next += p.rows.length; }
  assert.equal(next, 2502);
  for (const sql of ["COPY t FROM stdin WITH (FORMAT csv);\n", "COPY t TO stdout;\n"]) assert.throws(() => cutUp(sql, "PostgreSQL", 9), /Line 1 has a COPY/);
});

test("a file for MariaDB or MySQL, with DELIMITER and what is in comments", () => {
  const text = `/*M!999999\\- enable the sandbox mode */
-- a; b
# c; d
/*!40101 SET NAMES utf8 */;
INSERT INTO \`a;b\` VALUES ('it\\'s; ', "x;\\\\"), (1--1);
DELIMITER ;;
/*!50003 CREATE*/ /*!50003 TRIGGER t BEFORE INSERT ON a FOR EACH ROW BEGIN SET @a = 1; END */;;
DELIMITER $$
CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END$$
delimiter ;
SELECT 1`;
  const rest: [number, string][] = [[4, "/*!40101 SET NAMES utf8 */"], [5, `INSERT INTO \`a;b\` VALUES ('it\\'s; ', "x;\\\\"), (1--1)`],
    [7, "/*!50003 CREATE*/ /*!50003 TRIGGER t BEFORE INSERT ON a FOR EACH ROW BEGIN SET @a = 1; END */"], [9, "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END"], [11, "SELECT 1"]];
  same(text, "MariaDB", rest);
  same(text, "MySQL", rest);
  assert.deepEqual(cutUp("/*M!100100 SET x=1 */;SELECT 1;", "MySQL", 5).map(p => "sql" in p && p.sql), ["SELECT 1"]);
});

test("what only psql can do is refused, and so is a file that is cut short", () => {
  for (const [sql, says] of [["SELECT 1;\n\\! rm x\n", /Line 2 has a command for the program psql.*\\! rm x/], ["\\i other.sql", /Line 1/], ["\\connect shop\n", /psql/], ["SELECT 1 \\gexec\n", /psql/], ["SELECT 1;\n\n SELECT 'a\nb", /quote that opens on line 3 is never/], ["/* a", /comment that opens on line 1/]] as const)
    for (const size of [1, 1000]) assert.throws(() => cutUp(sql, "PostgreSQL", size), says);
  assert.deepEqual(["CREATE TABLE a", "create or replace view v", "CREATE UNIQUE INDEX i", "insert into a", "CREATE*/ TRIGGER t", "DROP TABLE x"].map(kindOf), ["CREATE TABLE", "CREATE VIEW", "CREATE INDEX", "INSERT", "CREATE TRIGGER", "DROP TABLE"]);
});

function server(product: SqlProduct, readOnly = false) {
  const asked: Ask[] = [], ran: string[] = [];
  const side: Side = { at: { group: "g", database: "shop", schema: "" }, product, readOnly, ask: async <V>(a: Ask): Promise<V> => {
    asked.push(a);
    const answer = (): unknown => {
      if (a.what === "does") for (const [at, s] of a.sql.entries()) { if (/broken/.test(s)) return { at, said: { error: "It is broken." } }; ran.push(s); }
      if (a.what === "put") { if (a.rows.some(r => r[0] === "x")) throw new Refusal({ error: "bad number" }); return a.rows.length; }
      return null;
    };
    return answer() as V;
  } };
  return { side, asked, ran };
}
const file = (text: string | Buffer, name = "a.sql") => { const f = path.join(tmp("owl-script-"), name); fs.writeFileSync(f, text); return f; };
const look = async (text: string | Buffer, product: SqlProduct) => { const x = new Scripts(), s = server(product); await x.choose("j", file(text)); return { x, s, plan: await x.plan("j", s.side, () => {}) }; };

test("a file is looked at whole before anything runs", async () => {
  const { s, plan } = await look("BEGIN;\nDROP TABLE a;\nDELETE FROM b;\nDELETE FROM b WHERE x = 1;\nCREATE TABLE a (x int);\nINSERT INTO a VALUES (1);\nINSERT INTO a VALUES (';drop table b');\nCOPY a FROM stdin;\n1\n2\n\\.\nSELECT setval('s', 3);\nCOMMIT;\n", "PostgreSQL");
  assert.equal(s.asked.length, 0);
  assert.deepEqual([plan.no, plan.undo, plan.statements, plan.rows, plan.dangerous], [undefined, "all", 8, 2, 2]);
  assert.deepEqual(plan.dangers, [{ what: "gone", line: 2, text: "DROP TABLE a" }, { what: "all", line: 3, text: "DELETE FROM b" }]);
  assert.deepEqual(plan.kinds[0], { name: "DELETE", count: 2 });
  assert.match(plan.say.join(), /next number/);
  for (const [text, product, undo] of [["START TRANSACTION; SET @a = 1; INSERT INTO a VALUES (1); COMMIT;", "MySQL", "rows"], ["INSERT INTO a VALUES (1); CREATE TABLE b (x int);", "MariaDB", "none"], ["SET autocommit=0; INSERT INTO a VALUES (1);", "MySQL", "none"], ["INSERT INTO a VALUES (1); ROLLBACK;", "MySQL", "none"]] as const)
    assert.equal((await look(text, product)).plan.undo, undo, text);
  for (const [text, product, says] of [["VACUUM;", "PostgreSQL", /only by itself/], ["CREATE UNIQUE INDEX CONCURRENTLY i ON a (x);", "PostgreSQL", /only by itself/], ["BEGIN; ROLLBACK;", "PostgreSQL", /Line 1 has ROLLBACK/], ["SET client_encoding = 'LATIN1';", "PostgreSQL", /LATIN1/], ["SET NAMES latin1;", "MySQL", /latin1/], ["-- nothing\n", "MySQL", /nothing to run/]] as const)
    assert.match((await look(text, product)).plan.no || "", says);
  assert.equal((await look("SAVEPOINT a; ROLLBACK TO a; SET client_encoding = 'UTF8'; REFRESH MATERIALIZED VIEW CONCURRENTLY v;", "PostgreSQL")).plan.no, undefined);
  assert.match((await look("-- MySQL dump 10.13\nSELECT 1; ", "PostgreSQL")).plan.say.join(), /made by MySQL/);
  assert.match((await look("USE `other`; SELECT 1;", "MySQL")).plan.say.join(), /another database by itself: other/);
  const x = new Scripts();
  await x.choose("j", file("SELECT 1"));
  assert.match((await x.plan("j", server("MySQL", true).side, () => {})).no!, /read-only/);
  await assert.rejects(x.choose("j", file("PGDMP\x01\x00")), /archive of pg_dump/);
  await assert.rejects(x.choose("j", file(Buffer.from([1, 0, 2]))), /not a text file/);
  await assert.rejects(look(Buffer.from([0x53, 0xff, 0x3b, 0x20]), "MySQL"), /not UTF-8.*hex-blob/);
});

test("it runs what was shown, and says where it failed and what is left", async () => {
  const x = new Scripts(), text = "BEGIN;\nCREATE TABLE a (x int);\nCOPY a (x) FROM stdin;\n1\n2\n\\.\nSELECT 1;\nCOMMIT;\n";
  for (const f of [file(text), file(zlib.gzipSync(text), "a.sql.gz"), file(Buffer.from(`\ufeff${text}`, "utf16le"))]) {
    const s = server("PostgreSQL");
    await x.choose("j", f);
    assert.deepEqual(await x.run("j", (await x.plan("j", s.side, () => {})).id, () => {}), { done: { statements: 3, rows: 2 } });
    assert.deepEqual(s.ran, ["CREATE TABLE a (x int)", "SELECT 1"]);
    assert.deepEqual(s.asked.filter(a => a.what !== "also").map(a => a.what), ["script", "does", "put", "does", "keep"]);
  }
  for (const [body, product, want] of [
    ["SELECT 1;\n\nSELECT broken;\nSELECT 2;", "PostgreSQL", { failed: { error: "It is broken.", line: 3, text: "SELECT broken" }, undo: "all" }],
    ["COPY a FROM stdin;\n1\n2\nx\n4\n\\.\n", "PostgreSQL", { failed: { error: "bad number", line: 4 }, undo: "all" }],
    ["COPY a FROM stdin;\n1\n2\t3\n\\.\n", "PostgreSQL", { failed: { error: "This row has 2 values, and those before it have 1.", line: 3 }, undo: "all" }],
    ["CREATE TABLE a (x int);\nSELECT broken;", "MySQL", { failed: { error: "It is broken.", line: 2, text: "SELECT broken" }, undo: "none" }],
    ["INSERT INTO a VALUES (1);\nDELETE FROM broken WHERE x = 1;", "MySQL", { failed: { error: "It is broken.", line: 2, text: "DELETE FROM broken WHERE x = 1" }, undo: "rows" }]] as const) {
    const { x: y, s, plan } = await look(body, product);
    assert.deepEqual(await y.run("j", plan.id, () => {}), want);
    assert.equal(s.asked.at(-1)!.what, "undo");
  }
});

test("stopped, or with a file that changed, it does not go on", async () => {
  const { x, s, plan } = await look("SELECT 1;\n".repeat(400000), "PostgreSQL");
  assert.equal(plan.statements, 400000);
  const r = await x.run("j", plan.id, n => { if (n) x.stop("j"); });
  assert.ok("failed" in r && r.failed.error === "Stopped." && r.undo === "all", JSON.stringify(r));
  assert.ok(s.ran.length < 400000 && s.asked.some(a => a.what === "halt") && s.asked.at(-1)!.what === "undo");
  await assert.rejects(x.plan("j", s.side, () => x.stop("j")), /Stopped/);
  const again = await x.plan("j", s.side, () => {});
  await assert.rejects(x.run("j", again.id - 1, () => {}), /not what was shown/);
  fs.appendFileSync(x.files.get("j")!.path, "SELECT 2;");
  assert.deepEqual(await x.run("j", again.id, () => {}), { failed: { error: "The file has changed since it was read. Choose it again." }, undo: "all" });
});
test("what a newer pg_dump sets is left out, as an older server does not know it", async () => {
  const file = path.join(tmp("script"), "a.sql"), ran: string[] = [], s = new Scripts();
  fs.writeFileSync(file, "SET lock_timeout = 0;\nSET transaction_timeout = 0;\nSET transaction_timeout = 5;\nCREATE TABLE a (id int);\n");
  const to: Side = { at: { group: "g", database: "d", schema: "" }, product: "PostgreSQL", readOnly: false, ask: async <T>(a: Ask) => { if (a.what === "does") ran.push(...a.sql); return null as T; } };
  await s.choose("j", file);
  const p = await s.plan("j", to, () => {});
  assert.equal(p.statements, 3);
  assert.deepEqual(await s.run("j", p.id, () => {}), { done: { statements: 3, rows: 0 } });
  assert.deepEqual(ran, ["SET lock_timeout = 0", "SET transaction_timeout = 5", "CREATE TABLE a (id int)"]);
});
