import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Native, archiveOf, dumpArgs, restoreDocsArgs, yaml, backupArgs, chosenFolder, contents, databaseArg, myCnf, nearest, pgpass, quoted, reason, restoreArgs, versionIn, type Way } from "../../app/db/native.ts";
import { relay, swapped, withoutPlus } from "../../app/db/relay.ts";
import { tmp } from "../helpers/tmp.ts";
import { writeDoc, type Field } from "../../app/db/bson.ts";
import type { BackupWish } from "../../app/types/db.ts";

// These start programs that are shell scripts, and reach them by a Unix socket.
const UNIX = { skip: process.platform === "win32" && "the programs here are shell scripts" };
const W: BackupWish = { from: { group: "g", database: "shop" }, format: "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false };
const way = (over: Partial<Way> = {}): Way => ({ user: "me", password: "s3cret", product: "PostgreSQL", version: "16.2", readOnly: false, authDb: "admin", open: async () => {}, shut: async () => null, ...over });
const script = (dir: string, name: string, body: string) => { fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return dir; };

test("which version a program is, and which one is taken", () => {
  assert.deepEqual(versionIn("pg_dump (PostgreSQL) 18.6 (Ubuntu 18.6-1)"), { version: "18.6", maria: false });
  assert.deepEqual(versionIn("mysqldump  Ver 8.0.46-0ubuntu0.24.04.3 for Linux on x86_64 ((Ubuntu))"), { version: "8.0.46", maria: false });
  assert.deepEqual(versionIn("mysqldump  Ver 10.19 Distrib 10.6.22-MariaDB, for debian-linux-gnu (x86_64)"), { version: "10.6.22", maria: true });
  assert.deepEqual(versionIn("mariadb-dump from 11.8.3-MariaDB, client 10.19 for Linux (x86_64)"), { version: "11.8.3", maria: true });
  assert.equal(versionIn("hello"), null);
  const all = ["18.1", "15.3", "17.2"].map(version => ({ path: "", version, maria: false }));
  assert.deepEqual([nearest(all, "16.2").map(p => p.version), nearest(all, "19beta1")], [["17.2", "18.1"], []]);
});
test("names and passwords cannot be taken for something else", () => {
  assert.equal(databaseArg("shop"), "--dbname=shop");
  assert.equal(databaseArg("host=evil it's"), "--dbname=dbname='host=evil it\\'s'");
  assert.equal(pgpass("a:b\\c"), "*:*:*:*:a\\:b\\\\c\n");
  assert.equal(myCnf("a\"b\\n#\n"), "[client]\npassword=\"a\"b\\\\n#\\n\"\n");
  assert.equal(quoted("it's"), "'it'\\''s'");
  assert.deepEqual(backupArgs({ ...W, from: { group: "g", database: "--all" } }, "me", true, false).slice(-2), ["--", "--all"]);
  for (const [v, has] of [["8.0.46", false], ["9.7.4", true]] as const) assert.equal(backupArgs(W, "me", false, false, v).includes("--loose-skip-masking-policies"), has);
});
test("only some tables, by names that are no patterns, and owners and privileges each by themselves", async () => {
  const w = { ...W, tables: { schema: "public", names: ["a*", 'b".c'] } }, pg = backupArgs(w, "me", false, true), my = backupArgs({ ...w, tables: { schema: "", names: ["--all", "b"] } }, "me", true, false);
  assert.deepEqual(pg.filter(a => a.startsWith("--table")), ['--table="public"."a*"', '--table="public"."b"".c"']);
  assert.deepEqual(my.slice(-4), ["--", "shop", "--all", "b"]);
  assert.ok(my.includes("--triggers") && !my.includes("--routines") && !my.includes("--events"));
  const no = (o: Partial<BackupWish>) => backupArgs({ ...W, ...o }, "me", false, true).filter(a => /^--no-(owner|priv)/.test(a));
  assert.deepEqual([no({}), no({ owners: true }), no({ privileges: true }), no({ owners: true, privileges: true })], [["--no-owner", "--no-privileges"], ["--no-privileges"], ["--no-owner"], []]);
  assert.deepEqual(restoreArgs({ to: W.from, replace: false, owners: true, privileges: false }, "me").filter(a => a.startsWith("--no-")), ["--no-password", "--no-privileges"]);
  // None is not all of them.
  const n = new Native(() => []), p = await n.backup("j", way(), { ...W, tables: { schema: "public", names: [] } });
  assert.equal(p.no, "Choose at least one table.");
  assert.throws(() => n.suggested("j", p.id), /not what was shown/);
});
test("what is in a backup, and what went wrong", () => {
  const c = contents(";     Dumped from database version: 16.4 (Debian)\n;\n215; 1259 16385 TABLE public people root\n3400; 0 16385 TABLE DATA public people root\n216; 1259 1 MATERIALIZED VIEW public m root\n3300; 0 0 ACL public TABLE people root\n217; 1259 2 SEQUENCE OWNED BY public s root\n");
  assert.deepEqual(c, { server: "16.4", kinds: [{ name: "TABLE", count: 1 }, { name: "TABLE DATA", count: 1 }, { name: "MATERIALIZED VIEW", count: 1 }] });
  assert.equal(reason(["pg_restore: creating TABLE \"public.error log\"", "pg_restore: error: could not execute query: ERROR:  no", "x"]), "could not execute query: ERROR:  no");
  assert.equal(reason(["-- Retrieving table structure for table error: x...", "mysqldump: [Warning] old", "mysqldump: Got error: 1045: no"]), "Got error: 1045: no");
});
test("too old, or not there: said, and nothing runs", UNIX, async () => {
  const dir = script(tmp("prog"), "pg_dump", "echo 'pg_dump (PostgreSQL) 98.1'"), n = new Native(() => [dir]);
  const old = await n.backup("j", way({ version: "99.0" }), W);
  assert.match(old.no!, /pg_dump 98\.1 is older than the server, which is 99\.0/);
  assert.equal(old.missing, true);
  await assert.rejects(() => n.run("j", old.id, path.join(dir, "x"), () => {}), /not what was shown/);
  await assert.rejects(() => chosenFolder(script(dir, "rm", "") + "/rm"), /and not rm/);
  await assert.rejects(() => chosenFolder(script(dir, "pg_restore", "echo hi") + "/pg_restore"), /did not say/);
  assert.equal(await chosenFolder(path.join(dir, "pg_dump")), dir);
});
test("the file is whole or not there, and the password is only in a file for you", UNIX, async () => {
  const dir = tmp("prog"), out = path.join(dir, "all.sql");
  script(dir, "pg_dump", `case "$1" in --version) echo 'pg_dump (PostgreSQL) 98.1'; exit;; esac
echo "pg_dump: dumping $PGHOST$PGPASSWORD" >&2; for a in "$@"; do case "$a" in --file=*) f="\${a#--file=}";; esac; done
ls -l "$PGPASSFILE" | cut -c1-10 > "$f"; cat "$PGPASSFILE" >> "$f"; [ -e ${dir}/fail ] && { echo 'pg_dump: error: no more room' >&2; exit 1; }; exit 0`);
  process.env.PGHOST = "elsewhere";
  try {
    const n = new Native(() => [dir]), at: string[] = [], w = way({ version: "98", open: async s => { at.push(s); } }), heard: string[] = [];
    let p = await n.backup("j", w, W);
    assert.ok(!p.command.includes("s3cret") && p.command.startsWith(path.join(dir, "pg_dump")));
    const a = await n.run("j", p.id, out, l => heard.push(...l));
    assert.ok("done" in a, JSON.stringify(a));
    assert.equal(fs.readFileSync(out, "utf8"), "-rw-------\n*:*:*:*:s3cret\n");
    assert.deepEqual(heard, ["pg_dump: dumping "]);
    assert.equal(fs.existsSync(path.dirname(at[0])), false);
    fs.writeFileSync(path.join(dir, "fail"), "");
    fs.writeFileSync(out, "as it was");
    p = await n.backup("j", w, W);
    const b = await n.run("j", p.id, out, () => {});
    assert.ok("failed" in b && b.failed.error === "no more room", JSON.stringify(b));
    assert.equal(fs.readFileSync(out, "utf8"), "as it was");
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith(".part")), []);
  } finally { delete process.env.PGHOST; }
});
test("a server that would do without the encryption gets nothing", UNIX, async () => {
  // It says no to TLS, or says more than it should before it.
  for (const answer of ["N", "Sxx"]) {
    const got: Buffer[] = [], server = net.createServer(s => { s.on("data", d => { if (!got.length) s.write(answer); got.push(d); }).on("error", () => {}); }), at = path.join(tmp("sock"), "s");
    await new Promise<void>(ok => server.listen(0, "127.0.0.1", ok));
    const why = await new Promise<Error>(async ok => {
      const r = await relay("postgres", at, async () => net.connect((server.address() as net.AddressInfo).port, "127.0.0.1"), { rejectUnauthorized: true }, e => { ok(e); r.close(); });
      const c = net.connect(at);
      c.on("error", () => {}).write(Buffer.from([0, 0, 0, 9, 0, 3, 0, 0, 0]));
    });
    server.close();
    assert.match(why.message, answer === "N" ? /does not offer encryption/ : /more than it should/);
    assert.equal(Buffer.concat(got).length, 8);
  }
});
test("only that one setting is swapped, for one as long", () => {
  const q = (s: string) => { const b = Buffer.from(`Q0000${s}\0`); b.writeUInt32BE(b.length - 1, 1); return b; }, m = q("SET transaction_timeout = 0;\n"), r = swapped(m)!;
  assert.deepEqual([r.length, r.readUInt32BE(1), r.subarray(5).toString()], [m.length, m.readUInt32BE(1), "SET statement_timeout = 0  ;\n\0"]);
  for (const s of ["SET transaction_timeout = 5;", "SET lock_timeout = 0;", "SELECT 'SET transaction_timeout = 0'"]) assert.equal(swapped(q(s)), null);
});
test("SCRAM that ties itself to TLS is taken off the list", () => {
  const ways = Buffer.from("SCRAM-SHA-256-PLUS\0SCRAM-SHA-256\0\0"), m = Buffer.concat([Buffer.from([82, 0, 0, 0, 8 + ways.length, 0, 0, 0, 10]), ways]), r = withoutPlus(m);
  assert.equal(r.subarray(9).toString(), "SCRAM-SHA-256\0\0");
  assert.equal(r.readUInt32BE(1), r.length - 1);
  const other = Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0]);
  assert.equal(withoutPlus(other), other);
});

// How mongodump begins an archive: a sign, what it is, one for each collection, and an end.
const front = (all: [db: string, name: string, type: string, rules?: true][], end = true): Buffer => {
  const text = (o: Record<string, string>): Buffer => Buffer.from(writeDoc(Object.entries(o).map(([name, v]): Field => ({ name, value: { t: "string", v } }))));
  return Buffer.concat([Buffer.from([0x6d, 0xe2, 0x99, 0x81]), text({ version: "0.1", server_version: "8.0.4", tool_version: "100" }), ...all.map(([db, collection, type, rules]) => text({ db, collection, metadata: JSON.stringify({ options: rules ? { validator: {} } : {} }), type })), ...(end ? [Buffer.from([255, 255, 255, 255])] : [])]);
};
const LIST = "echo 'mongorestore version: 100.9.1'";
test("MongoDB: the password is in a file, and only what is meant is put back", () => {
  assert.deepEqual(versionIn("mongodump version: 100.9.1\ngit version: x"), { version: "100.9.1", maria: false });
  assert.equal(yaml('a"b: #\\'), 'password: "a\\"b: #\\\\"\n');
  assert.deepEqual(dumpArgs({ user: "a@b/c", authDb: "x&y" }, "shop", true), ["--uri=mongodb://a%40b%2Fc@\u2026/?directConnection=true&authSource=x%26y", "--config=\u2026", "--db=shop", "--gzip", "--archive=\u2026"]);
  assert.deepEqual(dumpArgs({ user: "", authDb: "admin" }, "shop", false), ["--uri=mongodb://\u2026/?directConnection=true", "--db=shop", "--archive=\u2026"]);
  const args = restoreDocsArgs({ user: "", authDb: "admin" }, "a*", "b", { drop: true, gzip: false, rules: true });
  assert.deepEqual(args.slice(1), ["--nsInclude=a\\*.*", "--nsFrom=a\\*.*", "--nsTo=b.*", "--drop", "--maintainInsertionOrder", "--bypassDocumentValidation", "--archive=\u2026"]);
  assert.equal(reason(["2026-12-26T20:11:06.699+0700\tpreparing", "2026-12-26T20:11:06.699+0700\tFailed: restore error: no"]), "restore error: no");
});
test("MongoDB: what a backup has in it, and what stands in its way", UNIX, async () => {
  const dir = tmp("archive"), file = path.join(dir, "x.archive"), put = (...a: Parameters<typeof front>) => fs.writeFileSync(file, front(...a));
  script(dir, "mongorestore", LIST);
  put([["shop", "orders", "collection", true], ["shop", "seen", "view"], ["shop", "system.views", "collection"], ["other", "x", "timeseries"]]);
  assert.deepEqual((await archiveOf(file)).all.map(c => [c.db, c.name, c.kind, c.rules]), [["shop", "orders", "collection", true], ["shop", "seen", "view", false], ["other", "x", "timeseries", false]]);
  const native = new Native(() => [dir]), mongo = way({ product: "MongoDB", version: "8.0.4" });
  const plan = async (over: object = {}, had: string[] = [], w = mongo) => { assert.equal(await native.choose("j", file), true); return native.restore("j", w, { to: { group: "g", database: "shop" }, replace: false, owners: false, privileges: false, ...over }, async () => had); };
  assert.deepEqual([(await plan()).source, (await plan({ source: "other" })).source, (await plan()).sources], ["shop", "other", ["shop", "other"]]);
  assert.match((await plan({}, ["orders"])).no!, /^orders is in shop already/);
  assert.match((await plan({ replace: true }, ["orders", "mine"])).say.join(), /Dropped first, with everything in it: orders\./);
  assert.match((await plan({ to: { group: "g", database: "admin" } })).no!, /admin belongs to the server/);
  assert.match((await plan({}, [], way())).no!, /made by MongoDB, and cannot go into PostgreSQL/);
  assert.match((await plan({}, [], way({ product: "MongoDB", readOnly: true }))).no!, /read-only/);
  put([["admin", "x", "collection"]]);
  assert.match((await plan()).no!, /admin belongs to the server/);
  put([["shop", "a", "collection"]], false);
  await assert.rejects(plan(), /cut short/);
});
