import { test } from "node:test";
import assert from "node:assert/strict";
import { danger, split, shapes } from "../../app/db/statements.ts";

test("statements end where the database would end them", () => {
  assert.deepEqual(split("SELECT 1; SELECT 2 ;\n\n;", "postgres"), ["SELECT 1", "SELECT 2"]);
  assert.deepEqual(split("  -- nothing\n /* at all; */ ", "postgres"), []);
  assert.deepEqual(split("SELECT ';' , \"a;b\" -- x; y\n, 1; SELECT 2", "postgres"), ["SELECT ';' , \"a;b\" -- x; y\n, 1", "SELECT 2"]);
  assert.deepEqual(split("SELECT 'it''s; ok'; SELECT 2", "postgres").length, 2);
  // A backslash is one in PostgreSQL unless there is an E, and escapes in MySQL.
  assert.deepEqual(split("SELECT 'a\\'; SELECT 2", "postgres").length, 2);
  assert.deepEqual(split("SELECT E'a\\'; b'; SELECT 2", "postgres").length, 2);
  assert.deepEqual(split("SELECT 'a\\'; b'; SELECT 2", "mariadb").length, 2);
  assert.deepEqual(split("/* a /* b; */ c; */ SELECT 1; SELECT 2", "postgres").length, 2);
  assert.deepEqual(split("SELECT `a;b`; # c; d\nSELECT 5--1; SELECT 3", "mariadb").length, 3);
});

test("a routine is one statement, with all that is in it", () => {
  assert.equal(split("CREATE FUNCTION f() RETURNS int AS $$ BEGIN; RETURN 1; END $$ LANGUAGE plpgsql; SELECT f()", "postgres").length, 2);
  assert.equal(split("DO $x$ BEGIN PERFORM 1; END; $x$; SELECT $1", "postgres").length, 2);
  assert.equal(split("CREATE TRIGGER t BEFORE INSERT ON a FOR EACH ROW BEGIN SET @a = 1; SET @b = 2; END", "mariadb").length, 1);
  assert.equal(split("CREATE FUNCTION f() RETURNS int BEGIN ATOMIC SELECT 1; SELECT 2; END; SELECT 3", "postgres").length, 2);
});

test("what would take something away is asked about", () => {
  const what = (sql: string, e: "postgres" | "mariadb" = "postgres") => danger(sql, e)?.what || null;
  for (const sql of ["DROP TABLE a", "/* x */ truncate a", "ALTER TABLE a DROP COLUMN b", "SELECT 1; drop view v"]) assert.equal(what(sql), "gone", sql);
  for (const sql of ["DELETE FROM a", "update a set b = 1", "UPDATE a SET b = 'where'", "DELETE FROM a -- where id = 1", "WITH x AS (DELETE FROM a RETURNING *) SELECT * FROM x"]) assert.equal(what(sql), "all", sql);
  for (const sql of ["SELECT 'drop table a'", "DELETE FROM a WHERE id = 1", "-- drop table a\nSELECT 1", "UPDATE a SET b = 1 WHERE c", "CREATE TABLE dropped (a int)", "INSERT INTO a VALUES ('delete from a')"]) assert.equal(what(sql), null, sql);
  assert.equal(what("/*!50000 DROP TABLE a */", "mariadb"), "gone");       // which MySQL runs
  assert.equal(danger("SELECT 1; DELETE FROM a", "postgres")?.text, "DELETE FROM a");
});
test("SQL that can have changed the tables there are", () => {
  for (const sql of ["create table a (b int)", "select 1; ALTER TABLE a ADD c int", "-- x\ndrop view v"]) assert.equal(shapes(sql, "postgres"), true, sql);
  for (const sql of ["select 'create table'", "insert into a values (1)", "-- drop table a", ""]) assert.equal(shapes(sql, "mariadb"), false, sql);
});
