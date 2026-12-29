// Real servers, each in a container of its own on a free port of this computer:
//   npm run test:db
// Skipped otherwise, since it needs Docker and about half a minute.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { alive, connections } from "../helpers/databases.ts";
import { Native } from "../../app/db/native.ts";
import { tools } from "../helpers/tools.ts";
import { IMAGES } from "../helpers/images.ts";
import type { SqlEngine, Server } from "../../app/types/settings.ts";
import { tmp } from "../helpers/tmp.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";
import { mariadb, postgres } from "../../app/db/sql.ts";
import type { Ask } from "../../app/db/link.ts";
import { todosOf } from "../../app/renderer/src/features/sql/dbcompare.ts";
import { Picked } from "../../app/db/picked.ts";
import { choicesOf, dateKind, nowAs, readMoment, withClock, withDay } from "../../app/renderer/src/features/sql/dbdates.ts";
import type { Looked, MatchPlan, ColumnShape, DbColumn, DbIndex, DbObject, DbSchema, DbValue, FilterOp, IndexShape, NewColumn, Peek, ResultQuery, Review, RunAnswer, SaveAnswer, SequenceMade, SequenceShape, Shape, ShapeAnswer, ShapePlan, Structure, StructureColumn, StructureIndex, TableBlank, TableChanges, TablePage, TableQuery, ViewMade } from "../../app/types/db.ts";

const PASS = 'p w"dé';               // no ' in it: the MySQL image cannot make such a user
const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8" }).trim();
const until = async (what: string, f: () => unknown | Promise<unknown>, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 250))) if (await f()) return;
  // Filling another server blocks this process for seconds, and then the time is up before it could look.
  await new Promise(r => setTimeout(r, 250));
  if (await f()) return;
  throw new Error(`waited too long for ${what}`);
};

// What the tests read. The same in all three, as far as each has it.
const VIA: Record<SqlProduct, (name: string, sql: string) => void> = {
  PostgreSQL: (n, sql) => { execFileSync("docker", ["exec", "-i", n, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "shop"], { input: sql }); },
  MariaDB: (n, sql) => { execFileSync("docker", ["exec", "-i", n, "mariadb", "-uroot", "-proot", "shop"], { input: sql }); },
  MySQL: (n, sql) => { execFileSync("docker", ["exec", "-i", n, "mysql", "--default-character-set=utf8mb4", "-uroot", "-proot", "shop"], { input: sql, stdio: ["pipe", "ignore", "ignore"] }); },
};
const N = 200_000;
const SEED: Record<SqlProduct, string> = {
  PostgreSQL: `CREATE TABLE customers (id bigint PRIMARY KEY, name text);
    INSERT INTO customers VALUES (9007199254740993, 'Zoë'), (9007199254740992, 'b');
    CREATE TABLE orders (id bigserial PRIMARY KEY, customer_id bigint REFERENCES customers, status varchar(20), total numeric(20,10), note text, paid boolean, at timestamptz DEFAULT '2026-12-24 10:00+00');
    INSERT INTO orders (customer_id, status, total, note) SELECT 9007199254740993, CASE WHEN i % 4 = 0 THEN 'open' ELSE 'paid' END, i / 10.0, CASE WHEN i % 3 = 0 THEN '100% a_b!' END FROM generate_series(1, ${N}) i;
    CREATE TABLE big (id int, part int, doc jsonb, body text, file bytea, PRIMARY KEY (part, id));
    INSERT INTO big SELECT i, 1, jsonb_build_object('n', i, 'x', repeat(md5(i::text), CASE WHEN i = 2 THEN 20000 ELSE 1 END)), repeat('é', 1200000), decode('89504e470d0a1a0a00ff', 'hex') FROM generate_series(1, 30) i;
    INSERT INTO big VALUES (99, 2, NULL, NULL, NULL);
    CREATE TABLE plain (line text); INSERT INTO plain VALUES (repeat('x', 70000)), ('short'), (NULL);
    CREATE TABLE "odd ""Name\`s" ("a ""b" int PRIMARY KEY, "Ünï" text); INSERT INTO "odd ""Name\`s" VALUES (1, 'yes');
    CREATE TABLE bin (id bytea PRIMARY KEY, v text); INSERT INTO bin VALUES ('\\x00ff10', 'found');
    CREATE VIEW open_orders AS SELECT id, total FROM orders WHERE status = 'open';
    CREATE SCHEMA billing; CREATE TABLE billing.invoices (id int PRIMARY KEY); ANALYZE;`,
  MariaDB: "", MySQL: "",
};
SEED.MariaDB = SEED.MySQL = `CREATE TABLE customers (id bigint PRIMARY KEY, name text);
    INSERT INTO customers VALUES (9007199254740993, 'Zoë'), (9007199254740992, 'b');
    CREATE TABLE orders (id bigint AUTO_INCREMENT PRIMARY KEY, customer_id bigint, status varchar(20), total decimal(20,10), note text, paid boolean, at timestamp DEFAULT '2026-12-24 10:00:00', FOREIGN KEY (customer_id) REFERENCES customers (id));
    CREATE TABLE d (n int); INSERT INTO d VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
    INSERT INTO orders (customer_id, status, total, note) SELECT 9007199254740993, IF(i % 4 = 0, 'open', 'paid'), i / 10.0, IF(i % 3 = 0, '100% a_b!', NULL)
      FROM (SELECT a.n + 10*b.n + 100*c.n + 1000*e.n + 10000*f.n + 100000*g.n + 1 i FROM d a, d b, d c, d e, d f, d g WHERE g.n < 2) x ORDER BY i;
    CREATE TABLE big (id int, part int, doc json, body longtext, file longblob, PRIMARY KEY (part, id));
    INSERT INTO big SELECT n + 1, 1, JSON_OBJECT('n', n + 1, 'x', REPEAT(LEFT(SHA2(n, 256), 32), IF(n = 1, 20000, 1))), REPEAT('é', 1200000), UNHEX('89504e470d0a1a0a00ff') FROM d;
    INSERT INTO big VALUES (99, 2, NULL, NULL, NULL);
    CREATE TABLE plain (line longtext); INSERT INTO plain VALUES (REPEAT('x', 70000)), ('short'), (NULL);
    CREATE TABLE \`odd "Name\`\`s\` (\`a "b\` int PRIMARY KEY, \`Ünï\` text); INSERT INTO \`odd "Name\`\`s\` VALUES (1, 'yes');
    CREATE TABLE bin (id varbinary(16) PRIMARY KEY, v text); INSERT INTO bin VALUES (UNHEX('00ff10'), 'found');
    CREATE VIEW open_orders AS SELECT id, total FROM orders WHERE status = 'open'; ANALYZE TABLE orders;`;

const SERVERS: { product: SqlProduct; engine: SqlEngine; image: string; port: number; env: string[]; cmd?: string[] }[] = [
  { product: "PostgreSQL", engine: "postgres", image: IMAGES.PostgreSQL, port: 5432, env: ["POSTGRES_USER=shop", `POSTGRES_PASSWORD=${PASS}`],
    // The image has no certificate. Passwords in the clear, which must be asked for inside TLS only.
    cmd: ["sh", "-c", "apk add -q openssl >/dev/null 2>&1; cd /tmp && openssl req -x509 -newkey rsa:2048 -nodes -keyout k -out c -days 900 -subj /CN=pg-self 2>/dev/null && chown postgres k c && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/c -c ssl_key_file=/tmp/k"] },
  { product: "MariaDB", engine: "mariadb", image: IMAGES.MariaDB, port: 3306, env: ["MARIADB_ROOT_PASSWORD=root", "MARIADB_USER=shop", `MARIADB_PASSWORD=${PASS}`, "MARIADB_DATABASE=shop"] },
  { product: "MySQL", engine: "mariadb", image: IMAGES.MySQL, port: 3306, env: ["MYSQL_ROOT_PASSWORD=root", "MYSQL_USER=shop", `MYSQL_PASSWORD=${PASS}`, "MYSQL_DATABASE=shop"] },
];

// An SSH server in front of them, on a network of their own.
const NET = `owlshell-live-${process.pid}`, SSHD = `${NET}-ssh`;
const ssh = { login: { id: "s1", name: "gate", host: "127.0.0.1", port: 0, user: "me", auth: "password", keyFile: null, folder: null, jump: null, used: 0 } as Server,
              password: "ssh secret", knownHosts: [] as string[], key: "" };
function startSsh() {
  docker("network", "create", NET);
  const dir = tmp("ssh");
  ssh.key = path.join(dir, "id");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", ssh.key]);
  docker("run", "-d", "--rm", "--name", SSHD, "--network", NET, "-e", `KEY=${fs.readFileSync(`${ssh.key}.pub`, "utf8").trim()}`, "-p", "127.0.0.1:0:22", IMAGES.PostgreSQL, "sh", "-c",
    "apk add -q openssh-server >/dev/null 2>&1; ssh-keygen -A >/dev/null; adduser -D me; echo 'me:ssh secret' | chpasswd 2>/dev/null; mkdir -p /home/me/.ssh; echo $KEY > /home/me/.ssh/authorized_keys; chown -R me /home/me/.ssh; chmod 700 /home/me/.ssh; exec /usr/sbin/sshd -D -e -o AllowTcpForwarding=yes -o PasswordAuthentication=yes");
  ssh.login.port = Number(docker("port", SSHD, "22").split(":").pop());
  ssh.knownHosts = [path.join(dir, "known_hosts")];
}

describe("real servers", { concurrency: true, skip: !process.env.OWL_DOCKER }, () => {
before(async () => {
  startSsh();
  await until("ssh", () => {
    try { fs.writeFileSync(ssh.knownHosts[0], docker("exec", SSHD, "sh", "-c", "cat /etc/ssh/ssh_host_*_key.pub").split("\n").map(l => `[127.0.0.1]:${ssh.login.port} ${l.split(" ").slice(0, 2).join(" ")}`).join("\n") + "\n"); }
    catch { return false; }
    return docker("logs", SSHD) !== undefined && execFileSync("docker", ["exec", SSHD, "sh", "-c", "netstat -ltn | grep -c ':22 ' || true"], { encoding: "utf8" }).trim() !== "0";
  });
});
after(() => { for (const a of [["rm", "-f", "-v", SSHD], ["network", "rm", NET]]) try { execFileSync("docker", a, { stdio: "ignore" }); } catch { /* gone already */ } });
for (const s of SERVERS) describe(s.product, { concurrency: false }, () => {
  const name = `owlshell-live-${s.product.toLowerCase()}-${process.pid}`;
  let port = 0;
  const make = (f = {}, over = {}) => connections({ engine: s.engine, port, ...f }, over);
  const given = { password: PASS, remember: false };

  before(async () => {
    docker("run", "-d", "--rm", "--name", name, "--network", NET, ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, s.image, ...(s.cmd || []));
    port = Number(docker("port", name).split(":").pop());
    await until(s.product, async () => {
      if (!docker("ps", "-q", "--filter", `name=${name}`)) throw new Error("its container stopped by itself");
      const c = make(), r = await c.links.connect("g", given);
      c.links.closeAll();
      return r.ok;
    });
  });
  after(() => { try { docker("rm", "-f", "-v", name); } catch { /* gone already */ } });

  test("connects without TLS on this computer, and says what it is", async () => {
    const c = make();
    assert.deepEqual(await c.links.connect("g", given), { ok: true });
    const state = c.links.state("g");
    assert.ok(state?.open && state.product === s.product && /^\d+\.\d+/.test(state.version), JSON.stringify(state));
    assert.equal(c.databases.find("g").product, s.product === "PostgreSQL" ? undefined : s.product);      // kept for its logo
    const mine = c.pids.at(-1)!;
    assert.ok(alive(mine));
    c.links.close("g");
    assert.equal(c.links.state("g"), null);
    await until("its process to end", () => !alive(mine), 2000);
  });

  test("a password: asked for, refused, remembered", async () => {
    const c = make();
    assert.deepEqual(await c.links.connect("g"), { need: "password" });
    const wrong = await c.links.connect("g", { password: "no", remember: true });
    assert.ok(wrong.need === "password" && wrong.wrong?.error.includes("refused the password for shop"), JSON.stringify(wrong));
    assert.equal(c.secrets.has("db:g"), false);
    assert.equal((await c.links.connect("g", { password: PASS, remember: true })).ok, true);
    c.links.closeAll();
    assert.equal((await c.links.connect("g")).ok, true);          // the saved one
    c.links.closeAll();
  });

  test("a certificate it made itself is shown, trusted, and then the only one", async () => {
    const c = make({ tls: "verify" });
    const r = await c.links.connect("g", given);
    assert.ok(r.need === "certificate", JSON.stringify(r));
    assert.equal(r.cert.why, "unknown");
    assert.throws(() => c.links.trust("g", "00"));
    await c.links.connect("g", given);
    c.links.trust("g", r.cert.fingerprint);
    assert.deepEqual(await c.links.connect("g"), { ok: true });       // typed once
    c.links.close("g");
    // The same server with another certificate trusted for it.
    const other = connections({ engine: s.engine, port, tls: "verify" });
    const { FOREIGN } = await import("../helpers/certs.ts");
    other.databases.setCert("g", { kind: "pin", pem: FOREIGN.cert });
    const changed = await other.links.connect("g", given);
    assert.ok(changed.need === "certificate" && changed.trusted && changed.trusted !== changed.cert.fingerprint, JSON.stringify(changed));
    assert.throws(() => other.links.trust("g", changed.cert.fingerprint));    // forget the old one first
  });

  test("read-only is accepted, and a missing database is named", async () => {
    const c = make({ readOnly: true });
    assert.equal((await c.links.test(c.databases.find("g"), PASS)).ok, true);
    const none = make({ database: "nope" });
    const r = await none.links.connect("g", given);
    assert.match(r.error || "", /no database called nope|may not use the database nope/);
  });

  test("reads what is in it", async () => {
    VIA[s.product](name, SEED[s.product]);
    const c = make({ readOnly: true });
    assert.equal((await c.links.connect("g", given)).ok, true);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const schemas = await ask<DbSchema[]>({ what: "schemas" });
    const home = schemas[0].name;
    assert.ok(schemas[0].shown && schemas[0].count >= 6);
    if (s.engine === "postgres") assert.deepEqual(schemas.map(x => [x.name, x.shown]), [["public", true], ["billing", false]]);
    else assert.equal(home, "shop");

    const objects = await ask<DbObject[]>({ what: "objects", schema: home });
    const kind = (n: string) => objects.find(o => o.name === n)?.kind;
    assert.deepEqual([kind("orders"), kind("open_orders")], ["table", "view"]);
    assert.ok(Math.abs(objects.find(o => o.name === "orders")!.rows! - N) < N / 4, "an estimate");

    const all: TableQuery = { schema: home, table: "orders", filters: [], any: false, sort: null, page: 0, size: 500 };
    const page = (q: Partial<TableQuery>, tab = "t") => ask<TablePage>({ what: "page", tab, query: { ...all, ...q } });
    const count = (q: Partial<TableQuery>) => ask<number>({ what: "count", tab: "n", query: { ...all, ...q } });
    const col = (p: TablePage, n: string) => p.rows.map(r => r[p.columns.findIndex(x => x.name === n)]);

    const p = await page({});
    assert.deepEqual([p.rows.length, p.more, p.rows[0][0]], [500, true, "1"]);
    assert.ok(p.ms < 1500, `${p.ms} ms`);
    assert.deepEqual(p.columns.map(x => x.kind).slice(0, 5), ["number", "number", "text", "number", "text"]);
    assert.deepEqual(p.columns[1].fk, { schema: home, table: "customers", column: "id" });
    assert.equal(p.columns[0].key, true);
    // Exactly as it is there, which a number here could not be.
    assert.deepEqual([p.rows[0][1], p.rows[0][3]], ["9007199254740993", "0.1000000000"]);
    assert.equal((await page({ page: 1 })).rows[0][0], "501");
    const end = await page({ page: N / 500 - 1 });
    assert.deepEqual([end.rows.length, end.more], [500, false]);
    const small = await page({ size: 100, page: 1 });
    assert.deepEqual([small.rows.length, small.rows[0][0], small.more], [100, "101", true]);
    assert.equal((await page({ sort: { column: "total", desc: true } })).rows[0][0], String(N));

    // Filters, with what LIKE and a float would get wrong.
    const f = (column: string, op: FilterOp, value = "") => ({ column, op, value });
    assert.equal(await count({ filters: [f("status", "=", "open")] }), N / 4);
    assert.equal(await count({ filters: [f("note", "contains", "0% A_B!")] }), Math.floor(N / 3));
    assert.equal(await count({ filters: [f("note", "contains", "a%b")] }), 0);
    assert.equal(await count({ filters: [f("note", "is NULL"), f("status", "=", "open")] }), Math.ceil(N / 4) - Math.floor(N / 12));
    assert.equal(await count({ filters: [f("id", "=", "1"), f("id", "=", "2")], any: true }), 2);
    assert.equal(await count({ filters: [f("total", "<", "0.35")] }), 3);
    assert.equal(await count({ table: "customers", filters: [f("id", "=", "9007199254740993")] }), 1);
    assert.equal(await count({ filters: [f("status", "=", "x' OR '1'='1")] }), 0);
    await assert.rejects(() => page({ filters: [f("total", ">", "many")] }), /is not a number/);
    await assert.rejects(() => page({ filters: [f("nope", "=", "1")] }), /no column called/);
    await assert.rejects(() => page({ table: "nope" }), /no table called "nope"/);

    // Values that do not fit.
    const began = Date.now(), b = await page({ table: "big" }, "big");
    assert.ok(Date.now() - began < 4000, `${Date.now() - began} ms`);
    assert.deepEqual(col(b, "body")[0], { cut: "é".repeat(200) });
    assert.deepEqual(col(b, "file")[0], { bytes: 10, head: "89504e470d0a1a0a00ff" });
    assert.deepEqual(col(b, "body").at(-1), null);
    const value = (row: number, column: string, tab = "big") => ask<DbValue>({ what: "value", at: { tab, row, column } });
    const body = await value(0, "body");
    assert.ok("text" in body && body.cut && body.size === 1200000 && body.text.length === 1048576);
    const doc = await value(1, "doc");
    assert.ok("text" in doc && JSON.parse("cut" in doc && !doc.cut ? doc.text : "{}").n === 2, JSON.stringify(doc).slice(0, 80));
    assert.deepEqual(await value(b.rows.length - 1, "body"), { none: true });
    const file = path.join(tmp("save"), "v");
    assert.deepEqual(await ask({ what: "save", at: { tab: "big", row: 0, column: "file" }, file }), { bytes: 10 });
    assert.equal(fs.readFileSync(file).toString("hex"), "89504e470d0a1a0a00ff");
    assert.deepEqual(await ask({ what: "save", at: { tab: "big", row: 0, column: "body" }, file }), { bytes: 2400000 });

    // No key, a key of bytes, and names that have to be quoted.
    const lines = await page({ table: "plain" }, "plain");
    const at = lines.rows.findIndex(r => r[0] !== null && typeof r[0] === "object");
    const long = await value(at, "line", "plain");
    assert.ok("text" in long && long.cut && long.text.length === 65536);
    await assert.rejects(() => ask({ what: "save", at: { tab: "plain", row: at, column: "line" }, file }), /no primary key/);
    await page({ table: "bin" }, "bin");
    assert.deepEqual(await value(0, "v", "bin"), { text: "found", size: 5, cut: false });
    const odd = await page({ table: 'odd "Name`s', filters: [f("Ünï", "=", "yes")], sort: { column: 'a "b', desc: true } }, "odd");
    assert.deepEqual(odd.rows, [["1", "yes"]]);
    assert.equal((await page({ table: "open_orders" }, "view")).rows.length, 500);
    // The tab was closed.
    await ask({ what: "forget", tab: "big" });
    await assert.rejects(() => value(0, "body"), /not on screen/);
    c.links.closeAll();
    await assert.rejects(() => page({}), /not connected/);
  });

  test("runs SQL of your own", async () => {
    const c = make();
    assert.equal((await c.links.connect("g", given)).ok, true);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a), pg = s.engine === "postgres";
    const run = (sql: string, tab = "q", size = 100) => ask<RunAnswer>({ what: "run", tab, sql, size });

    const exact = await run("SELECT 9007199254740993 AS a, CAST(0.10 AS DECIMAL(5,2)) AS b, NULL AS c, 'x''y' AS d, 1 AS d");
    assert.deepEqual(exact.page?.rows, [["9007199254740993", "0.10", null, "x'y", "1"]]);
    assert.deepEqual(exact.page?.columns.map(x => [x.name, x.kind]).slice(0, 2), [["a", "number"], ["b", "number"]]);
    assert.deepEqual(exact.done[0].rows, 1);
    assert.deepEqual(await ask({ what: "value", at: { tab: "q", row: 0, column: "d", nth: 4 } }), { text: "1", size: 1, cut: false });

    // Several, with what each did, and the last rows to look at.
    const many = await run("CREATE TABLE own (id int PRIMARY KEY, v text, b " + (pg ? "bytea" : "blob") + "); INSERT INTO own VALUES (1, 'one', NULL), (2, 'two', NULL); -- done;\nUPDATE own SET v = 'x' WHERE id = 1; SELECT * FROM own ORDER BY id;");
    assert.deepEqual(many.done.map(d => [d.command.split(" ")[0], d.rows]).slice(1), [["INSERT", 2], ["UPDATE", 1], ["SELECT", 2]]);
    assert.deepEqual(many.page?.rows, [["1", "x", null], ["2", "two", null]]);
    await run(`UPDATE own SET b = ${pg ? "'\\x89504e47'" : "0x89504e47"}`);
    assert.deepEqual((await run("SELECT b FROM own")).page?.rows[0], [{ bytes: 4, head: "89504e47" }]);

    // It stops at the first that fails, and says which.
    const bad = await run("SELECT 1; SELECT nope FROM own; SELECT 2");
    assert.deepEqual([bad.done.length, bad.failed?.nth, bad.failed?.of, bad.page], [1, 2, 3, null]);
    assert.match(bad.failed!.error, /nope/);

    // More than is kept, a page of it at a time, and sorted in here.
    const big = await run("SELECT id, status FROM orders");
    assert.deepEqual([big.total, big.capped, big.page?.rows.length, big.page?.more], [10000, true, 100, true]);
    const result = (page: number, sort: ResultQuery["sort"] = null) => ask<TablePage>({ what: "result", tab: "q", query: { page, size: 100, sort } });
    assert.equal((await result(99)).more, false);
    assert.deepEqual((await result(0, { column: 0, desc: true })).rows.map(r => Number(r[0])).slice(0, 2).every((x, i, a) => !i || x < a[i - 1]), true);
    assert.equal((await run("SELECT count(*) FROM orders")).page?.rows[0][0], String(N));      // the connection is still good

    // Each tab has its own: a transaction in one is not seen in the other.
    await run("BEGIN; INSERT INTO own VALUES (3, 'later', NULL)", "a");
    assert.equal((await run("SELECT count(*) FROM own", "a")).page?.rows[0][0], "3");
    assert.equal((await run("SELECT count(*) FROM own", "b")).page?.rows[0][0], "2");
    await ask({ what: "forget", tab: "a" });
    await until("the transaction to end", async () => (await run("SELECT count(*) FROM own WHERE id = 3", "b")).page?.rows[0][0] === "0", 3000);

    // Cancel ends it on the server, and nobody else waited for it.
    const sleep = pg ? "SELECT pg_sleep(30)" : "SELECT SLEEP(30) FROM own";
    const on = async () => Number((await run(pg ? "SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%pg_sleep(30)%' AND pid <> pg_backend_pid()"
      : "SELECT count(*) FROM information_schema.processlist WHERE info LIKE '%SLEEP(30)%' AND id <> connection_id()", "b")).page?.rows[0][0]);
    const slow = run(sleep, "slow");
    await until("it to run", async () => await on() === 1, 5000);
    await assert.rejects(() => run("SELECT 1", "slow"), /still running/);
    const at = Date.now();
    assert.equal((await ask<TablePage>({ what: "page", tab: "t", query: { schema: pg ? "public" : "shop", table: "own", filters: [], any: false, sort: null, page: 0, size: 100 } })).rows.length, 2);
    assert.equal(await ask({ what: "cancel", tab: "slow" }), true);
    const stopped = await slow;
    // MySQL calls a sleep that was cut short a result.
    assert.ok(stopped.failed?.stopped || s.product === "MySQL", JSON.stringify(stopped));
    assert.ok(Date.now() - at < 3000);
    assert.equal(await on(), 0);
    // Closing a tab ends what it runs.
    run(sleep, "gone").catch(() => {});
    await until("it to run", async () => await on() === 1, 5000);
    await ask({ what: "forget", tab: "gone" });
    await until("it to end", async () => await on() === 0, 5000);
    // A table's page can be ended too.
    if (pg) {
      await run("CREATE VIEW slow_rows AS SELECT id, pg_sleep(30)::text AS z FROM own", "b");
      const page = ask({ what: "page", tab: "t", query: { schema: "public", table: "slow_rows", filters: [], any: false, sort: null, page: 0, size: 100 } });
      page.catch(() => {});
      await until("the page to be asked for", async () => await ask({ what: "cancel", tab: "t" }) === true, 5000);
      await assert.rejects(() => page, /cancel/);
    }
    c.links.closeAll();
  });

  test("an agent reads, and cannot write by any of the ways there are", async () => {
    const c = make();                                  // a group that may write
    await c.links.connect("g", given);
    const pg = s.engine === "postgres", ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const peek = (sql: string, rows = 100) => ask<Peek>({ what: "peek", tab: "q", sql, rows });
    const count = async () => (await peek("SELECT count(*) FROM own")).rows[0][0];
    const r = await peek("SELECT id, status, note FROM orders ORDER BY id");
    assert.deepEqual([r.columns, r.rows.length, r.more, r.rows[0]], [["id", "status", "note"], 100, true, ["1", "paid", null]]);
    assert.equal((await peek("SELECT id, status, note FROM orders ORDER BY id", 500)).rows.length, Math.min(500, Number((await peek("SELECT count(*) FROM orders")).rows[0][0])));
    assert.equal(await count(), "2");
    for (const sql of ["DELETE FROM own", "INSERT INTO own VALUES (7, 'x', NULL)", "DROP TABLE own", "COMMIT", "SELECT 1; DELETE FROM own", "SET autocommit = 1",
      "COMMIT; DELETE FROM own", "/* hi */ TRUNCATE own", "SELECT * FROM own INTO OUTFILE '/tmp/x'", ""])
      await assert.rejects(() => peek(sql), /Only|write a file|nothing to run/, sql);
    // These begin like a query, and it is the database that refuses them.
    if (pg) {
      await assert.rejects(() => peek("WITH x AS (DELETE FROM own RETURNING *) SELECT * FROM x"), /read-only/);
      await assert.rejects(() => peek("EXPLAIN ANALYZE DELETE FROM own"), /read-only/);
      await assert.rejects(() => peek("SELECT set_config('transaction_read_only', 'off', true)"), /read-write|read-only/);
      await assert.rejects(() => peek("SELECT nextval('orders_id_seq')"), /read-only/);
      await peek("SELECT set_config('default_transaction_read_only', 'off', false)");
      await assert.rejects(() => peek("SELECT * INTO copied FROM own"), /read-only/);
    }
    assert.equal(await count(), "2");
    // The person's own transaction is not touched by it, nor seen.
    await ask<RunAnswer>({ what: "run", tab: "q", sql: "BEGIN; DELETE FROM own", size: 100 });
    assert.equal(await count(), "2");
    await ask<RunAnswer>({ what: "run", tab: "q", sql: "ROLLBACK", size: 100 });

    const home = pg ? "public" : "shop";
    const columns = await ask<DbColumn[]>({ what: "columns", schema: home, table: "orders" });
    assert.deepEqual([columns[0].nullable, columns[1].nullable], [false, true]);
    await ask({ what: "run", tab: "q", sql: "CREATE INDEX orders_by ON orders (status, total)", size: 100 });
    const indexes = await ask<DbIndex[]>({ what: "indexes", schema: home, table: "orders" });
    assert.deepEqual(indexes.find(i => i.name === "orders_by"), { name: "orders_by", columns: "status, total", unique: false });
    assert.ok(indexes.some(i => i.unique && i.columns === "id"));
    c.links.closeAll();
  });

  test("saves rows: all of them or none", async () => {
    const c = make(), pg = s.engine === "postgres", home = pg ? "public" : "shop";
    await c.links.connect("g", given);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const run = async (sql: string, tab = "w") => { const r = await ask<RunAnswer>({ what: "run", tab, sql, size: 100 }); assert.equal(r.failed, undefined, sql); return r.page?.rows; };
    await run(`CREATE TABLE pay (id bigint PRIMARY KEY, v varchar(10), n numeric(20,2), long_one ${pg ? "text" : "longtext"}, doc ${pg ? "jsonb" : "json"}, b ${pg ? "bytea" : "blob"}, at timestamp NULL);
      INSERT INTO pay SELECT id, 'v', id / 10.0, NULL, NULL, NULL, NULL FROM orders WHERE id <= 5000;
      INSERT INTO pay VALUES (9007199254740993, 'exact', 0.10, '${"x".repeat(300)}', '{"a": 1}', NULL, '2026-12-25 10:00:00')`);
    const page = () => ask<TablePage>({ what: "page", tab: "p", query: { schema: home, table: "pay", filters: [], any: false, sort: { column: "id", desc: true }, page: 0, size: 100 } });
    let p = await page();
    assert.deepEqual(p.keys?.[0], ["9007199254740993"]);
    const row = (i: number) => ({ key: p.keys![i], was: Object.fromEntries(p.columns.map((x, k) => [x.name, p.rows[i][k]])), full: {} });
    const save = async (x: Partial<TableChanges>) => {
      const r = await ask<Review>({ what: "review", tab: "p", changes: { schema: home, table: "pay", gone: [], changed: [], added: [], ...x } });
      return { r, a: await ask<SaveAnswer>({ what: "apply", tab: "p", id: r.id }) };
    };
    const get = async (id: string) => (await run(`SELECT v, n FROM pay WHERE id = ${id}`))?.[0];

    // Exact, and a new row in the place of one that goes.
    const ok = await save({ changed: [{ ...row(0), set: { v: "it's \\ é", n: "123456789012345678.91", doc: '{"b": [1, 2]}', at: null } }], gone: [row(1)], added: [{ id: "5000", v: "again" }, { id: "7000" }] });
    assert.deepEqual([ok.a, ok.r.atomic, ok.r.sql.length], [{ saved: 4 }, true, 4]);
    assert.deepEqual([await get("9007199254740993"), await get("5000"), await get("7000")], [["it's \\ é", "123456789012345678.91"], ["again", null], [null, null]]);
    // The SQL that was shown does the same when somebody runs it.
    await run(ok.r.sql[1].replace(/'it''s[^,]*'/, "'shown'"));
    assert.equal((await get("9007199254740993"))?.[0], "shown");
    await assert.rejects(() => ask({ what: "apply", tab: "p", id: ok.r.id }), /not what was shown/);     // once

    // One that is wrong takes the others along.
    p = await page();
    const at = (id: string) => row(p.keys!.findIndex(k => k[0] === id));
    const bad = await save({ changed: [{ ...at("7000"), set: { v: "no" } }], added: [{ id: "4999" }] });
    assert.ok("failed" in bad.a && /duplicate/i.test(bad.a.failed.error) && /4999/.test(bad.a.failed.sql || "") && bad.a.failed.partly === undefined, JSON.stringify(bad.a));
    const wide = await save({ changed: [{ ...at("7000"), set: { v: "far too long for it" } }] });        // never cut to fit
    assert.ok("failed" in wide.a, JSON.stringify(wide.a));
    assert.deepEqual(await get("7000"), [null, null]);

    // Changed by somebody else, in a column that was not even touched, or gone.
    await run("UPDATE pay SET n = 5 WHERE id = 4998; DELETE FROM pay WHERE id = 4997");
    const clash = await save({ changed: ["4998", "4997", "4996"].map(id => ({ ...at(id), set: { v: "mine" } })) });
    assert.ok("clashes" in clash.a);
    assert.deepEqual(clash.a.clashes.map(x => [x.key[0], x.now && x.now.n]), [["4998", "5.00"], ["4997", null]]);
    assert.deepEqual(await get("4996"), ["v", "499.60"]);
    assert.ok("clashes" in (await save({ gone: [at("4998")] })).a);
    // Past what a cell shows.
    const whole = "x".repeat(300), top = at("9007199254740993");
    await run(`UPDATE pay SET long_one = '${"x".repeat(299)}y' WHERE id = 9007199254740993`);
    const far = await save({ changed: [{ ...top, full: { long_one: whole }, set: { long_one: "mine" } }] });
    assert.ok("clashes" in far.a && far.a.clashes[0].full.long_one?.endsWith("y"), JSON.stringify(far.a).slice(0, 200));

    // NULL in the place of bytes, and of a text the page has only the beginning of.
    await run(`UPDATE pay SET b = ${pg ? "decode('89504e470d0a1a0a00', 'hex')" : "UNHEX('89504e470d0a1a0a00')"}, long_one = '${whole}' WHERE id = 4995`);
    p = await page();
    assert.deepEqual(at("4995").was.b, { bytes: 9, head: "89504e470d0a1a0a00" });
    const none = await save({ changed: [{ ...at("4995"), full: { long_one: whole }, set: { b: null, long_one: null } }] });
    assert.deepEqual(none.a, { saved: 1 });
    assert.match(none.r.sql[0], /b.? = NULL, .?long_one.? = NULL WHERE/);
    assert.deepEqual(await run("SELECT v, b, long_one FROM pay WHERE id = 4995"), [["v", null, null]]);

    // Dates as the picker writes them, and the few values of an enum.
    await run(pg ? `CREATE TYPE mood AS ENUM ('so so', 'it''s ok', 'a\\b'); CREATE TABLE picks (id int PRIMARY KEY, d date, t time(6), at timestamp(6), z timestamptz, m mood, yes boolean); INSERT INTO picks VALUES (1, '2026-12-26', '10:00:00.25', '2026-12-26 14:05:09.123456', '2026-12-26 14:05:09.5+00', 'so so', true)`
      : `CREATE TABLE picks (id int PRIMARY KEY, d date, t time(6), at datetime(6), z timestamp(6) NULL, m enum('so so', 'it''s ok', 'a\\\\b'), yes boolean); INSERT INTO picks VALUES (1, '2026-12-26', '10:00:00.25', '2026-12-26 14:05:09.123456', '2026-12-26 14:05:09.5', 'so so', true)`);
    const picks = await ask<TablePage>({ what: "page", tab: "x", query: { schema: home, table: "picks", filters: [], any: false, sort: null, page: 0, size: 100 } });
    const of = (n: string) => { const k = picks.columns.findIndex(x => x.name === n); return { c: picks.columns[k], v: String(picks.rows[0][k]) }; };
    assert.deepEqual(["d", "t", "at", "z"].map(n => dateKind(of(n).c)), ["date", "time", "datetime", "datetime"]);
    assert.deepEqual(of("m").c.values, ["so so", "it's ok", "a\\b"]);
    assert.ok(choicesOf(of("yes").c)?.includes(of("yes").v), of("yes").c.type);
    const day = { y: 2024, m: 2, d: 29 }, clock = { h: 7, mi: 0, s: 1 };
    const set = { d: withDay(of("d").v, "date", day), t: withClock(of("t").v, "time", clock), at: withDay(of("at").v, "datetime", day), z: withClock(of("z").v, "datetime", clock), m: "a\\b", yes: String(choicesOf(of("yes").c)![1]) };
    const was = Object.fromEntries(picks.columns.map((x, k) => [x.name, picks.rows[0][k]]));
    const seen = await ask<Review>({ what: "review", tab: "x", changes: { schema: home, table: "picks", gone: [], changed: [{ key: ["1"], was, full: {}, set }], added: [] } });
    assert.deepEqual(await ask<SaveAnswer>({ what: "apply", tab: "x", id: seen.id }), { saved: 1 });
    const after = await ask<TablePage>({ what: "page", tab: "x", query: { schema: home, table: "picks", filters: [], any: false, sort: null, page: 0, size: 100 } });
    assert.deepEqual(Object.fromEntries(after.columns.map((x, k) => [x.name, after.rows[0][k]])), { id: "1", ...set });     // to the letter
    await run(`DROP TABLE picks${pg ? "; DROP TYPE mood" : ""}`);
    for (const type of [of("d"), of("t"), of("at"), of("z")]) assert.ok(readMoment(nowAs(dateKind(type.c)!, type.c.type)));

    // Files in the place of bytes: into a row, into a new one, and back to the letter.
    await run(`CREATE TABLE pics (id int PRIMARY KEY, b ${pg ? "bytea" : "longblob"}, few ${pg ? "bytea" : "varbinary(4)"}); INSERT INTO pics VALUES (1, ${pg ? "'\\x00ff'" : "x'00ff'"}, NULL)`);
    const picked = new Picked(), dir = tmp("pics"), big = Buffer.alloc(5 << 20), few = Buffer.from("00275cff", "hex");
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >> 8)) & 255;      // every byte there is, quotes and backslashes too
    const file = (n: string, data: Buffer) => { fs.writeFileSync(path.join(dir, n), data); return picked.add(path.join(dir, n)); };
    const pics = () => ask<TablePage>({ what: "page", tab: "f", query: { schema: home, table: "pics", filters: [], any: false, sort: null, page: 0, size: 100 } });
    const store = async (set: TableChanges["added"][number], added: TableChanges["added"] = []) => {
      const now = await pics(), changes: TableChanges = { schema: home, table: "pics", gone: [], added, changed: [{ key: ["1"], was: Object.fromEntries(now.columns.map((x, k) => [x.name, now.rows[0][k]])), full: {}, set }] };
      const r = await ask<Review>({ what: "review", tab: "f", changes, files: picked.in(changes) });
      return { r, a: await ask<SaveAnswer>({ what: "apply", tab: "f", id: r.id }) };
    };
    const large = file("large.png", big), small = file("small.bin", few), put = await store({ b: large, few: small }, [{ id: "2", b: file("none", Buffer.alloc(0)) }]);
    assert.deepEqual(put.a, { saved: 2 });
    assert.ok(put.r.sql[0].includes("/* large.png, 5,242,880 bytes */") && put.r.sql[0].length < 300, put.r.sql[0].slice(0, 300));
    const there = await pics();
    assert.deepEqual(there.rows.map(r => r.slice(1)), [[{ bytes: big.length, head: large.head }, { bytes: 4, head: "00275cff" }], [{ bytes: 0, head: "" }, null]]);
    const get1 = async (tab: string, column: string, whole: boolean) => Buffer.from((await ask<{ data: string }>({ what: "bytes", at: { tab, row: 0, column }, whole })).data, "base64");
    assert.ok((await get1("f", "b", true)).equals(big));
    assert.ok((await get1("f", "b", false)).equals(big.subarray(0, 4096)));
    await run("SELECT few FROM pics WHERE id = 1", "fr");
    assert.ok((await get1("fr", "few", true)).equals(few));                       // of a result
    await assert.rejects(() => get1("f", "id", true), /not a binary value/);
    if (!pg) {
      assert.ok("failed" in (await store({ few: large })).a);                     // never cut to fit
      const [[most]] = (await run("SELECT CAST(@@max_allowed_packet AS CHAR)"))!, at = path.join(dir, "over");
      if (Number(most) <= 16 << 20) {
        fs.writeFileSync(at, ""); fs.truncateSync(at, 16 << 20);
        await assert.rejects(() => store({ b: picked.add(at) }), /max_allowed_packet/);
        fs.truncateSync(at, Number(most) - 4096);                                 // and what is said to fit does
        assert.deepEqual((await store({ b: picked.add(at) })).a, { saved: 1 });
      }
    }
    await run("DROP TABLE pics");

    // The rows a value could point to: by key, by name, and given up when that takes too long.
    await run(`CREATE TABLE people (id bigint PRIMARY KEY, note text, name varchar(50)); INSERT INTO people SELECT id, 'n', CONCAT('Person ', id) FROM orders WHERE id <= 60; INSERT INTO people VALUES (9007199254740993, NULL, '100% O''Neil'), (9007199254740992, NULL, NULL);
      CREATE VIEW slow AS SELECT id, CONCAT('x', ${pg ? "pg_sleep(1)::text" : "SLEEP(1)"}) AS name FROM orders WHERE id < 40`);
    const look = (text: string | null, typed: boolean, table = "people", column = "id") => ask<Looked>({ what: "linked", tab: "p", at: { schema: home, table, column }, text, typed });
    const first = await look(null, false);
    assert.deepEqual([first.by, first.more, first.rows.length, first.rows[0], first.rows[9].value], ["name", true, 20, { value: "1", label: "Person 1" }, "10"]);     // 10 after 9, as numbers
    assert.deepEqual((await look("9007199254740993", false)).rows.slice(0, 2).map(r => r.label), ["100% O'Neil", "Person 1"]);      // the one it is at, to the last digit
    assert.deepEqual((await look("6", true)).rows.map(r => r.value), ["6", "16", "26", "36", "46", "56", "60"]);
    assert.deepEqual((await look("o'neil", true)).rows, [{ value: "9007199254740993", label: "100% O'Neil" }]);
    assert.deepEqual((await look("0%", true)).rows.map(r => r.value), ["9007199254740993"]);
    assert.deepEqual((await look("nobody", true)).rows, []);
    assert.deepEqual((await look("99999999999999999999999", true)).rows, []);     // more than the type can hold
    await assert.rejects(() => look(null, false, "nothing"), /no table called/);
    const slowly = Date.now(), late = await look("zzz", true, "slow");
    assert.ok(late.slow && !late.rows.length && Date.now() - slowly < 8000, `${JSON.stringify(late)} ${Date.now() - slowly}`);
    assert.equal((await look("6", true)).rows.length, 7);                         // and the connection is as good as before
    await run("DROP VIEW slow; DROP TABLE people");

    // Somebody holds another row, which is nothing to us; then ours.
    p = await page();
    await run("BEGIN; UPDATE pay SET v = 'held' WHERE id = 4990", "holder");
    const began = Date.now();
    assert.deepEqual((await save({ changed: [{ ...at("4991"), set: { v: "free" } }] })).a, { saved: 1 });
    assert.ok(Date.now() - began < 3000, "it waited for a row that is not its own");
    const held = await save({ changed: [{ ...at("4990"), set: { v: "mine" } }] });
    assert.ok("failed" in held.a && /Somebody else is changing/.test(held.a.failed.error), JSON.stringify(held.a));
    await run("ROLLBACK", "holder");

    // No transactions there, and it says so.
    if (!pg) {
      await run("CREATE TABLE old (id int PRIMARY KEY) ENGINE=MyISAM; INSERT INTO old VALUES (1)");
      const r = await ask<Review>({ what: "review", tab: "o", changes: { schema: home, table: "old", gone: [], changed: [], added: [{ id: "2" }, { id: "1" }] } });
      assert.equal(r.atomic, false);
      const a = await ask<SaveAnswer>({ what: "apply", tab: "o", id: r.id });
      assert.ok("failed" in a && a.failed.partly === 1, JSON.stringify(a));
    } else {
      // Only refused when it is made final.
      await run("CREATE TABLE kid (id int PRIMARY KEY, of bigint REFERENCES pay DEFERRABLE INITIALLY DEFERRED)");
      const r = await ask<Review>({ what: "review", tab: "k", changes: { schema: home, table: "kid", gone: [], changed: [], added: [{ id: "1", of: "-1" }] } });
      const a = await ask<SaveAnswer>({ what: "apply", tab: "k", id: r.id });
      assert.ok("failed" in a && /foreign key/.test(a.failed.error), JSON.stringify(a));
    }
    await assert.rejects(() => ask({ what: "review", tab: "n", changes: { schema: home, table: "plain", gone: [], changed: [], added: [{ line: "x" }] } }), /no primary key/);
    c.links.closeAll();
    const ro = make({ readOnly: true });
    await ro.links.connect("g", given);
    const r = await ro.links.ask<Review>("g", "shop", { what: "review", tab: "p", changes: { schema: home, table: "pay", gone: [], changed: [], added: [{ id: "8000" }] } });
    const no = await ro.links.ask<SaveAnswer>("g", "shop", { what: "apply", tab: "p", id: r.id });
    assert.ok("failed" in no && /read.only/i.test(no.failed.error), JSON.stringify(no));
    ro.links.closeAll();
  });

  test("changes how a table is made, and keeps what the form does not show", async () => {
    const c = make(), pg = s.engine === "postgres", home = pg ? "public" : "shop", maria = s.product === "MariaDB";
    await c.links.connect("g", given);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const run = async (sql: string, tab = "w") => { const r = await ask<RunAnswer>({ what: "run", tab, sql, size: 100 }); assert.equal(r.failed, undefined, `${sql}\n${JSON.stringify(r.failed)}`); return r.page?.rows; };
    // With a name that has to be quoted.
    const table = pg ? 'made "x`' : 'made "x`', T = pg ? '"made ""x`"' : '`made "x```';
    await run(pg ? `CREATE TYPE feel AS ENUM ('good', 'bad');
      CREATE TABLE ${T} (id bigserial PRIMARY KEY, nr int GENERATED BY DEFAULT AS IDENTITY, v text COLLATE "C" DEFAULT 'good', long_one varchar(20), n numeric(10,2) NOT NULL DEFAULT 0, twice numeric GENERATED ALWAYS AS (n * 2) STORED, a int, b int, code int CONSTRAINT code_once UNIQUE, mood text DEFAULT 'good');
      COMMENT ON COLUMN ${T}.v IS 'how it is';
      CREATE INDEX plain_ix ON ${T} (a, b); CREATE INDEX some_ix ON ${T} (lower(v)) WHERE a > 0; CREATE INDEX down_ix ON ${T} (a DESC); CREATE INDEX "odd ""ix" ON ${T} (b);
      CREATE VIEW made_view AS SELECT id, long_one FROM ${T}`
      : `CREATE TABLE ${T} (id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT 'it''s \\\\ the number', v varchar(20) CHARACTER SET latin1 COLLATE latin1_bin DEFAULT 'good' COMMENT 'how it is', long_one varchar(20), n decimal(10,2) NOT NULL DEFAULT 0,
        at timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT 'touched', twice decimal(12,2) GENERATED ALWAYS AS (n * 2) STORED, a int, b int, code int UNIQUE, doc json, ${maria ? "secret int INVISIBLE DEFAULT 7" : "secret int DEFAULT 7 INVISIBLE"});
      CREATE INDEX plain_ix ON ${T} (a, b); CREATE INDEX some_ix ON ${T} (long_one(3)); CREATE INDEX \`odd "ix\` ON ${T} (b);
      CREATE VIEW made_view AS SELECT id, long_one FROM ${T} m`);
    await run(`INSERT INTO ${T} (long_one, a, b, code) VALUES ('abcdefgh', 1, 1, 1), (NULL, 1, 2, 2)`);
    const look = () => ask<Structure>({ what: "structure", schema: home, table });
    const col = async (n: string) => (await look()).columns.find(x => x.name === n)!;
    const plan = (to: Shape) => ask<ShapePlan>({ what: "shape", tab: "s", schema: home, table, to });
    const go = async (to: Shape) => { const p = await plan(to); assert.equal(p.no, undefined); return { p, a: await ask<ShapeAnswer>({ what: "reshape", tab: "s", id: p.id }) }; };
    const done = async (to: Shape) => { const r = await go(to); assert.deepEqual(r.a, { done: true }, `${r.p.sql.join("\n")}\n${JSON.stringify(r.a)}`); return r.p; };
    const as = (x: StructureColumn, over: Partial<ColumnShape> = {}): Shape => ({ what: "column", was: x.name, name: x.name, type: x.type, nullable: x.nullable, default: x.default, ...over });
    const ixAs = (x: StructureIndex, over: Partial<IndexShape> = {}): Shape => ({ what: "index", was: x.name, name: x.name, columns: x.columns, unique: x.unique, method: x.method, ...over });

    // ---- what is there
    const first = await look(), by = (n: string) => first.columns.find(x => x.name === n)!;
    assert.deepEqual([first.view, by("id").key, by("id").nullable, by("n").default, by("v").comment, by("twice").fixed !== undefined], [false, true, false, pg ? "0" : maria ? "0.00" : "'0.00'", "how it is", true]);
    assert.equal(!!by(pg ? "nr" : "id").auto, true);
    assert.deepEqual(first.indexes.filter(i => /_ix|"ix/.test(i.name)).map(i => [i.name, i.columns]).sort(),
      [...(pg ? [["down_ix", null]] : []), [`odd "ix`, ["b"]], ["plain_ix", ["a", "b"]], ["some_ix", null]].sort());
    assert.ok(first.types.length > 10 && first.methods[0] === "btree" && (!pg || first.types.includes("feel")));
    const view = await ask<Structure>({ what: "structure", schema: home, table: "made_view" });
    assert.ok(view.view && /long_one/.test(view.definition || "") && view.columns.length === 2, JSON.stringify(view));
    // As it is, nothing is to be done to any of them.
    for (const x of first.columns.filter(x => !x.fixed)) assert.deepEqual((await plan(as(x))).sql, [], x.name);
    for (const x of first.indexes.filter(x => !x.key)) assert.deepEqual((await plan(ixAs(x))).sql, [], x.name);

    // ---- columns
    const p = await done({ what: "column", was: null, name: `new "c\``, type: "varchar(9)", nullable: false, default: "'a, b'" });
    assert.equal(p.sql.length, 1);
    assert.deepEqual((await col(`new "c\``)).nullable, false);
    assert.match((await plan({ what: "column", was: null, name: "z", type: "int", nullable: false, default: "" })).no || "", /needs a default/);
    if (!pg) await done({ what: "column", was: null, name: "called", type: "varchar(36)", nullable: true, default: "concat('a', 'b')" });
    // Several things at once, and the rest as it was.
    await done(as(by("v"), { name: "w", type: "varchar(30)", nullable: false, default: "'bad'" }));
    const w = await col("w");
    assert.deepEqual([w.nullable, w.comment, /'bad'/.test(w.default)], [false, "how it is", true]);
    if (pg) assert.equal((await run(`SELECT collation_name FROM information_schema.columns WHERE table_name = 'made "x\`' AND column_name = 'w'`))?.[0][0], "C");
    else {
      await done(as(by("id"), { name: "nr", type: "bigint" }));
      await done(as(by("at"), { name: "seen", nullable: false }));
      await done(as(by("doc"), { name: "paper" }));
      await done(as(by("secret"), { type: "bigint" }));
      // Whole, which a cell is not.
      const create = execFileSync("docker", ["exec", name, maria ? "mariadb" : "mysql", "-uroot", "-proot", "-N", "-B", "--raw", "shop", "-e", `SHOW CREATE TABLE ${T}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      for (const has of [/`w` varchar\(30\) CHARACTER SET latin1 COLLATE latin1_bin NOT NULL DEFAULT 'bad' COMMENT 'how it is'/, /`nr` bigint(\(20\))? NOT NULL AUTO_INCREMENT COMMENT 'it''s \\\\ the number'/,
                         /`seen` timestamp NOT NULL DEFAULT current_timestamp(\(\))? ON UPDATE current_timestamp(\(\))? COMMENT 'touched'/i, /`secret` bigint.*INVISIBLE/, ...(maria ? [/json_valid\(`paper`\)/] : [/`paper` json/])])
        assert.match(create, has);
    }
    if (pg) {
      await done(as(by("mood"), { type: "feel", default: "'good'" }));
      assert.equal((await run(`SELECT mood FROM ${T} LIMIT 1`))?.[0][0], "good");
      await done(as(by("nr"), { type: "bigint" }));
      assert.equal((await col("nr")).auto, true);
    }
    // Refused, with nothing cut and nothing half done.
    const cut = await go(as(by("n"), { type: "varchar(2)", default: "'x'", name: "nn" }));
    assert.ok("failed" in cut.a && cut.a.failed.error, JSON.stringify(cut.a));
    assert.equal((await col("n")).type, by("n").type);
    const short = await go(as(by("long_one"), { type: "varchar(3)" }));
    assert.ok("failed" in short.a, JSON.stringify(short.a));
    assert.deepEqual((await run(`SELECT long_one FROM ${T} WHERE code = 1`))?.[0], ["abcdefgh"]);
    assert.ok("failed" in (await go(as(by("long_one"), { nullable: false, type: pg ? "varchar(20)" : by("long_one").type }))).a);     // one is NULL
    assert.ok("failed" in (await go(as(by("a"), { name: "b" }))).a);
    await assert.rejects(() => plan(as(by("a"), { type: "int; DROP TABLE orders" })), /cannot have/);
    await assert.rejects(() => plan(as(by("twice"), { name: "x" })), /worked out/);
    await assert.rejects(() => plan({ what: "drop", kind: "column", name: pg ? "id" : "nr" }), /primary key/);
    await assert.rejects(() => plan({ what: "drop", kind: "column", name: "nope" }), /any more/);
    await assert.rejects(() => ask({ what: "shape", tab: "s", schema: home, table: "made_view", to: { what: "drop", kind: "column", name: "id" } }), /a view/);

    // ---- a view uses it: one engine refuses, the others have to be warned of
    const used = await plan({ what: "drop", kind: "column", name: "long_one" });
    if (pg) {
      const a = await ask<ShapeAnswer>({ what: "reshape", tab: "s", id: used.id });
      assert.ok("failed" in a && /made_view/.test(a.failed.detail || ""), JSON.stringify(a));
    } else assert.ok(used.notes.some(n => /made_view uses/.test(n)) && used.notes.some(n => /some_ix/.test(n)), JSON.stringify(used.notes));
    assert.deepEqual((await plan({ what: "drop", kind: "column", name: "b" })).notes.sort(),
      pg ? [`Also removes the indexes odd "ix, plain_ix.`] : ["Also removes the index odd \"ix.", "Takes the column out of the index plain_ix."]);
    await done({ what: "drop", kind: "column", name: "b" });
    assert.deepEqual((await look()).indexes.find(i => i.name === "plain_ix")?.columns, pg ? undefined : ["a"]);

    // ---- indexes
    await done({ what: "index", was: null, name: `i "1\``, columns: ["code", "a"], unique: true, method: "btree" });
    const ix = async (n: string) => (await look()).indexes.find(x => x.name === n);
    const one = await ix(`i "1\``);
    assert.deepEqual([one?.columns, one?.unique], [["code", "a"], true]);
    await done(ixAs(one!, { name: "two" }));
    // The old one is still there when the new one is refused.
    const twice = await go(ixAs((await ix("two"))!, { columns: ["a"], name: "three" }));
    assert.ok("failed" in twice.a && /duplicate|unique/i.test(twice.a.failed.error), JSON.stringify(twice.a));
    assert.deepEqual([(await ix("two"))?.columns, await ix("three")], [["code", "a"], undefined]);
    await done(ixAs((await ix("two"))!, { columns: ["a"], unique: false, name: "three" }));
    assert.deepEqual([(await ix("two")), (await ix("three"))?.columns], [undefined, ["a"]]);
    await done(ixAs(first.indexes.find(x => x.name === "some_ix")!, { name: "some_other" }));
    await assert.rejects(async () => plan(ixAs((await ix("some_other"))!, { columns: ["a"] })), /more to this index/);
    const once = first.indexes.find(x => x.unique && !x.key && x.columns?.[0] === "code")!;
    await done(ixAs(once, { columns: ["code", "a"] }));
    await done({ what: "drop", kind: "index", name: once.name });
    assert.equal(await ix(once.name), undefined);
    await done({ what: "index", was: null, name: "words", columns: [pg ? "a" : "long_one"], unique: false, method: pg ? "hash" : "fulltext" });
    assert.equal((await ix("words"))?.method, pg ? "hash" : "fulltext");

    // ---- only what was shown, once, and not while somebody has the table
    const last = await plan({ what: "drop", kind: "index", name: "words" });
    await assert.rejects(() => ask({ what: "reshape", tab: "s", id: last.id - 1 }), /not what was shown/);
    await run(`BEGIN; SELECT * FROM ${T}`, "holder");
    const held = await ask<ShapeAnswer>({ what: "reshape", tab: "s", id: last.id });
    assert.ok("failed" in held && /in use/.test(held.failed.error), JSON.stringify(held));
    // Stopped while it waits.
    const again = await plan({ what: "drop", kind: "index", name: "words" }), waiting = ask<ShapeAnswer>({ what: "reshape", tab: "s", id: again.id });
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(await ask({ what: "cancel", tab: "shape s" }), true);
    assert.deepEqual(await waiting, { failed: { error: "Stopped. Nothing was changed." } });
    await run("ROLLBACK", "holder");
    assert.deepEqual(await ask({ what: "reshape", tab: "s", id: again.id }), { done: true });
    await assert.rejects(() => ask({ what: "reshape", tab: "s", id: again.id }), /not what was shown/);

    // ---- a read-only group looks, and changes nothing
    c.links.closeAll();
    const ro = make({ readOnly: true });
    await ro.links.connect("g", given);
    for (const to of [{ what: "drop", kind: "column", name: "a" }, { what: "index", was: null, name: "no", columns: ["a"], unique: false, method: "btree" }] satisfies Shape[]) {
      const r = await ro.links.ask<ShapePlan>("g", "shop", { what: "shape", tab: "s", schema: home, table, to });
      const no = await ro.links.ask<ShapeAnswer>("g", "shop", { what: "reshape", tab: "s", id: r.id });
      assert.ok("failed" in no && /read.only/i.test(no.failed.error), JSON.stringify(no));
    }
    ro.links.closeAll();
  });

  test("makes, changes and removes views, sequences and tables", async () => {
    const c = make(), pg = s.engine === "postgres", home = pg ? "public" : "shop", maria = s.product === "MariaDB", q = (n: string) => (pg ? postgres : mariadb).quote(n);
    await c.links.connect("g", given);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const run = async (sql: string) => { const r = await ask<RunAnswer>({ what: "run", tab: "w", sql, size: 100 }); assert.equal(r.failed, undefined, `${sql}\n${JSON.stringify(r.failed)}`); return r.page?.rows; };
    const root = (sql: string) => execFileSync("docker", pg ? ["exec", name, "psql", "-U", "shop", "-Atc", sql] : ["exec", name, maria ? "mariadb" : "mysql", "-uroot", "-proot", "-N", "-B", "--raw", "shop", "-e", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const plan = (to: Shape) => ask<ShapePlan>({ what: "shape", tab: "new", schema: home, table: "", to });
    const go = async (to: Shape) => { const p = await plan(to); return { p, a: await ask<ShapeAnswer>({ what: "reshape", tab: "new", id: p.id }) }; };
    const done = async (to: Shape) => { const r = await go(to); assert.deepEqual(r.a, { done: true }, `${r.p.sql.join("\n")}\n${JSON.stringify(r.a)}`); return r.p; };
    const see = <T = ViewMade>(kind: "view" | "sequence", n: string) => ask<T>({ what: "object", kind, schema: home, name: n });
    const kinds = async () => Object.fromEntries((await ask<DbObject[]>({ what: "objects", schema: home })).map(o => [o.name, o.kind]));

    // ---- tables
    const blank = await ask<TableBlank>({ what: "blank", schema: home });
    const key = blank.keys.find(k => k.table === "orders")!;
    assert.ok(key.column === "id" && /^bigint/.test(key.type) && !blank.keys.some(k => k.table === "big" || k.table === "plain") && !blank.types.includes("bigserial"), JSON.stringify(blank.keys));
    const col = (n: string, over: Partial<NewColumn> = {}): NewColumn => ({ name: n, type: "int", key: false, auto: false, nullable: true, default: "", refers: null, ...over });
    await done({ what: "table", was: null, name: 'bills "1', columns: [col("id", { type: "bigint", key: true, auto: true }), col("order_id", { type: key.type, nullable: false, refers: { table: "orders", column: "id" } }), col("kind", { type: "varchar(9)", nullable: false, default: "'a, b'" }), col("at", { type: "timestamp" })] });
    await run(`INSERT INTO ${q('bills "1')} (order_id) VALUES (1), (2)`);
    assert.deepEqual((await run(`SELECT id, kind, at FROM ${q('bills "1')} ORDER BY id`)), [["1", "a, b", null], ["2", "a, b", null]]);
    const made = await ask<Structure>({ what: "structure", schema: home, table: 'bills "1' });
    assert.deepEqual([made.columns[0].auto, made.columns[0].key, made.columns[1].fk?.table], [true, true, "orders"]);
    assert.match((await plan({ what: "table", was: null, name: "loose", columns: [col("a")] })).notes[0], /primary key/);
    assert.ok("failed" in (await go({ what: "table", was: null, name: "orders", columns: [col("a")] })).a);

    // ---- views
    await done({ what: "view", was: null, name: "seen", query: "SELECT id, status FROM orders WHERE status = 'open' -- the open ones" });
    const v = await see("view", "seen");
    assert.deepEqual((await plan({ what: "view", was: "seen", name: "seen", query: v.query })).sql, []);
    // Whoever it runs as, and what else was said of it, is still so afterwards.
    root(pg ? "ALTER VIEW seen SET (security_invoker = true, check_option = local)" : "ALTER ALGORITHM=MERGE DEFINER=shop@'%' SQL SECURITY INVOKER VIEW seen (a, b) AS SELECT id, status FROM orders WHERE status = 'open' WITH LOCAL CHECK OPTION");
    const was = await see("view", "seen");
    const said = () => root(pg ? "SELECT reloptions FROM pg_class WHERE relname IN ('seen', 'looked')" : "SHOW CREATE VIEW looked").trim();
    await done({ what: "view", was: "seen", name: "looked", query: was.query.replace("'open'", "'paid'") });
    if (pg) assert.equal(said(), "{security_invoker=true,check_option=local}");
    else { assert.match(said(), /ALGORITHM=MERGE DEFINER=`shop`@`%` SQL SECURITY INVOKER VIEW.*'paid'.*WITH LOCAL CHECK OPTION/); assert.deepEqual((await ask<Structure>({ what: "structure", schema: home, table: "looked" })).columns.map(x => x.name), ["a", "b"]); }
    assert.deepEqual([(await kinds()).seen, (await kinds()).looked], [undefined, "view"]);
    const bad = await go({ what: "view", was: "looked", name: "x", query: "SELECT nothing FROM nowhere" });
    assert.ok("failed" in bad.a && !bad.a.failed.partly && (await kinds()).looked, JSON.stringify(bad.a));
    // The second step fails: taken back by one engine, kept and said by the others.
    const half = await go({ what: "view", was: "looked", name: "orders", query: (await see("view", "looked")).query.replace("'paid'", "'half'") });
    assert.ok("failed" in half.a && half.a.failed.partly === (pg ? undefined : 1), JSON.stringify(half.a));
    assert.equal(/'half'/.test((await see("view", "looked")).query), !pg);
    assert.equal(half.p.notes.some(n => /keeps each step/.test(n)), !pg);
    await assert.rejects(() => plan({ what: "view", was: null, name: "z", query: "SELECT 1; DROP TABLE orders" }), /several statements/);
    // Another view reads from it.
    await run("CREATE VIEW over_it AS SELECT * FROM looked");
    const drop = await go({ what: "drop", kind: "view", name: "looked" });
    if (pg) assert.ok("failed" in drop.a && /over_it/.test(drop.a.failed.detail || ""), JSON.stringify(drop.a));
    else assert.ok("done" in drop.a && drop.p.notes.some(n => /over_it/.test(n)), JSON.stringify(drop));
    await done({ what: "drop", kind: "view", name: "over_it" });
    if (pg) {
      await done({ what: "drop", kind: "view", name: "looked" });
      await run("CREATE MATERIALIZED VIEW kept AS SELECT 1 AS a");
      await assert.rejects(() => plan({ what: "view", was: "kept", name: "kept", query: "SELECT 2 AS a" }), /stored/);
      await done({ what: "view", was: "kept", name: "kept2", query: (await see("view", "kept")).query });
      await done({ what: "drop", kind: "view", name: "kept2" });
    }
    await assert.rejects(() => see("view", "looked"), /any more/);

    // ---- sequences
    if (s.product !== "MySQL") {
      await done({ what: "sequence", was: null, name: "nr", next: "9007199254740993", step: "2", min: "1", max: "", cycle: false });
      const next = async () => (await run(pg ? "SELECT nextval('nr')" : "SELECT NEXTVAL(nr)"))?.[0][0];
      const as = (x: SequenceMade, over: Partial<SequenceShape> = {}): Shape => ({ what: "sequence", was: "nr", name: "nr", step: x.step, min: x.min, max: x.max, cycle: x.cycle, next: null, ...over });
      const first = await see<SequenceMade>("sequence", "nr");
      assert.deepEqual([first.next, first.step, first.min, !!first.ahead], ["9007199254740993", "2", "1", !pg]);
      assert.equal(await next(), "9007199254740993");
      assert.deepEqual((await plan(as(first))).sql, []);                     // it went on, and is left at that
      await done(as(first, { cycle: true }));
      const on = BigInt(String(await next()));
      assert.ok(on > 9007199254740993n, String(on));
      await done(as(await see("sequence", "nr"), { next: "101", name: "num" }));
      assert.equal((await run(pg ? "SELECT nextval('num')" : "SELECT NEXTVAL(num)"))?.[0][0], "101");
      assert.equal((await kinds()).num, "sequence");
      await run(`CREATE TABLE takes (id int DEFAULT ${pg ? "nextval('num')" : "NEXTVAL(num)"})`);
      const gone = await go({ what: "drop", kind: "sequence", name: "num" });
      if (pg) assert.ok("failed" in gone.a && /takes/.test(gone.a.failed.detail || ""), JSON.stringify(gone.a));
      else assert.ok("done" in gone.a && gone.p.notes.some(n => /takes\.id/.test(n)), JSON.stringify(gone));
      if (pg) assert.equal((await see<SequenceMade>("sequence", "customer_nr").catch(() => null)), null);
      if (pg) assert.equal((await see<SequenceMade>("sequence", "orders_id_seq")).owner, "orders.id");
      await run("DROP TABLE takes");
      if (pg) await done({ what: "drop", kind: "sequence", name: "num" });
    }
    c.links.closeAll();
  });

  test("truncates and drops a table, and says what is tied to it", async () => {
    const c = make(), pg = s.engine === "postgres", home = pg ? "public" : "shop", q = (n: string) => (pg ? postgres : mariadb).quote(n);
    await c.links.connect("g", given);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const said = (sql: string) => ask<RunAnswer>({ what: "run", tab: "w", sql, size: 100 });
    const run = async (sql: string) => { const r = await said(sql); assert.equal(r.failed, undefined, `${sql}\n${JSON.stringify(r.failed)}`); return r.page?.rows; };
    const plan = (to: Shape) => ask<ShapePlan>({ what: "shape", tab: "new", schema: home, table: "", to });
    const go = async (to: Shape) => { const p = await plan(to); assert.equal(p.no, undefined); assert.deepEqual(await ask<ShapeAnswer>({ what: "reshape", tab: "new", id: p.id }), { done: true }, p.sql.join()); return p; };
    const drop = (name: string): Shape => ({ what: "drop", kind: "table", name }), truncate = (name: string): Shape => ({ what: "truncate", name });
    const T = 'gone "1`', id = pg ? "bigserial" : "bigint AUTO_INCREMENT";
    await run(`CREATE TABLE ${q(T)} (id ${id} PRIMARY KEY, up bigint, v text, FOREIGN KEY (up) REFERENCES ${q(T)} (id)); INSERT INTO ${q(T)} (v) VALUES ('a'), ('b');
      CREATE TABLE points (id int PRIMARY KEY, at bigint, FOREIGN KEY (at) REFERENCES ${q(T)} (id)); CREATE VIEW reads_it AS SELECT v FROM ${q(T)}`);

    // Another table refers to it. It is said before, and the server agrees.
    for (const to of [drop(T), truncate(T)]) {
      const p = await plan(to);
      assert.match(p.no || "", /^The table points has a foreign key to it/);
      assert.ok(!/CASCADE/i.test(p.sql[0]) && (await said(p.sql[0])).failed, p.sql[0]);
      await assert.rejects(() => ask({ what: "reshape", tab: "new", id: p.id }), /not what was shown/);
    }
    await go(drop("points"));

    // To itself is no reason, and a view stays on an empty table.
    const p = await go(truncate(T));
    assert.match(p.notes.join(), pg ? /carry on from the next number of the sequence gone "1`_id_seq/ : /numbered from 1 again/);
    await run(`INSERT INTO ${q(T)} (v) VALUES ('c')`);
    assert.deepEqual(await run(`SELECT id, v FROM ${q(T)}`), [[pg ? "3" : "1", "c"]]);
    assert.deepEqual(await run("SELECT * FROM reads_it"), [["c"]]);

    const v = await plan(drop(T));
    if (pg) {
      assert.match(v.no || "", /^The view reads_it reads from it/);
      assert.ok((await said(v.sql[0])).failed);
      await run("DROP VIEW reads_it");
      assert.match((await go(drop(T))).notes.join(), /Also removes the sequence gone "1`_id_seq/);
      // Partitions go with it, and are emptied with it. So are tables that inherit, but those stay.
      await run("CREATE TABLE parted (n int) PARTITION BY RANGE (n); CREATE TABLE parted_1 PARTITION OF parted FOR VALUES FROM (0) TO (10); INSERT INTO parted VALUES (1); CREATE TABLE elder (n int); CREATE TABLE heir () INHERITS (elder); INSERT INTO heir VALUES (1)");
      assert.deepEqual((await go(truncate("parted"))).notes, ["Also empties the partition parted_1."]);
      assert.deepEqual((await go(truncate("elder"))).notes, ["Also empties the table heir."]);
      assert.deepEqual(await run("SELECT (SELECT count(*) FROM parted_1) + (SELECT count(*) FROM heir)"), [["0"]]);
      assert.deepEqual((await go(drop("parted"))).notes, ["Also drops the partition parted_1."]);
      const e = await ask<ShapeAnswer>({ what: "reshape", tab: "new", id: (await plan(drop("elder"))).id });
      assert.ok("failed" in e && /heir/.test(e.failed.detail || ""), JSON.stringify(e));
    } else {
      assert.equal(v.no, undefined);
      assert.match(v.notes.join(), /The view reads_it reads from it, and will stop working/);
      await go(drop(T));
      await run("DROP VIEW reads_it");
    }
    await assert.rejects(() => plan(drop(T)), /There is no table called/);
    await assert.rejects(() => plan(truncate("open_orders")), /There is no table called/);        // a view

    // A transaction left open in a query tab holds it, and it waits no longer than 10 seconds.
    await run("CREATE TABLE held (n int); INSERT INTO held VALUES (1)");
    await run("BEGIN; SELECT * FROM held");
    const held = await ask<ShapeAnswer>({ what: "reshape", tab: "new", id: (await plan(truncate("held"))).id });
    assert.ok("failed" in held && /in use/.test(held.failed.error), JSON.stringify(held));
    await run("COMMIT");
    await go(truncate("held"));
    await go(drop("held"));
    c.links.closeAll();
  });

  test("makes one schema like another, after copies of the tables you choose", async () => {
    const c = make(), pg = s.engine === "postgres", home = pg ? "public" : "shop", id = pg ? "bigserial" : "bigint AUTO_INCREMENT";
    VIA[s.product](name, pg ? "CREATE SCHEMA twin AUTHORIZATION shop" : "CREATE DATABASE twin; GRANT ALL ON twin.* TO shop");
    await c.links.connect("g", given);
    const ask = <T>(a: Ask) => c.links.ask<T>("g", "shop", a);
    const run = async (sql: string) => { const r = await ask<RunAnswer>({ what: "run", tab: "w", sql, size: 100 }); assert.equal(r.failed, undefined, `${sql}\n${JSON.stringify(r.failed)}`); return r.page?.rows; };
    const kept = (at: string, cols: string) => `CREATE TABLE ${at}.kept (id ${id} PRIMARY KEY, ${cols})`;
    await run(`CREATE TABLE twin.zparent (id ${id} PRIMARY KEY, name varchar(20) NOT NULL DEFAULT 'it''s');
      CREATE TABLE twin.child (id ${id} PRIMARY KEY, up bigint, n int, FOREIGN KEY (up) REFERENCES twin.zparent (id)); CREATE INDEX up ON twin.child (up); CREATE UNIQUE INDEX child_n ON twin.child (n, up);
      ${kept("twin", "v varchar(50) NOT NULL, fresh int NOT NULL DEFAULT 7")}; CREATE INDEX on_fresh ON twin.kept (fresh);
      ${kept(home, "v varchar(20), old text")}; CREATE INDEX on_v ON ${home}.kept (v); CREATE TABLE ${home}.lost (n int);
      INSERT INTO ${home}.kept (v, old) VALUES ('a', 'x'), ('b', 'y'); INSERT INTO ${home}.lost VALUES (5)`);
    const names = ["zparent", "child", "kept", "lost"], look = (schema: string, table: string) => ask<Structure>({ what: "structure", schema, table });
    const todos = async () => todosOf(await Promise.all(names.map(async n => {
      const [from, to] = await Promise.all([look("twin", n), look(home, n)]);
      return { name: n, from: from.columns.length ? from : null, to: to.columns.length ? to : null };
    })), "twin");
    const all = await todos();
    assert.ok(all.every(t => t.change), JSON.stringify(all.filter(t => !t.change)));
    const plan = () => ask<MatchPlan>({ what: "match", tab: "C1", schema: home, changes: all.map(t => t.change!) });
    const apply = (p: MatchPlan, backups: string[]) => ask<ShapeAnswer>({ what: "rematch", tab: "C1", id: p.id, steps: p.steps.map((_x, i) => i), backups });

    // About as big as it is: orders has many rows, and an index does not count.
    const big = await ask<MatchPlan>({ what: "match", tab: "C2", schema: home, changes: [{ table: "orders", to: { what: "drop", kind: "table", name: "orders" } }] });
    assert.ok(big.backups[0].bytes! > 5e6 && big.backups[0].bytes! < 60e6, String(big.backups[0].bytes));

    const old = await plan(), p = await plan();
    assert.deepEqual([p.steps.map(x => x.no).filter(Boolean), p.backups.map(b => b.table)], [[], ["kept", "lost"]]);
    await assert.rejects(() => apply(old, []), /not what was shown/);
    await assert.rejects(() => apply(p, ["orders"]), /no such table/);
    assert.deepEqual(await apply(p, ["kept", "lost"]), { done: true }, JSON.stringify(p.steps));
    assert.deepEqual((await todos()).map(t => `${t.table} ${t.what} ${t.name}`), []);
    const [k, l] = p.backups.map(b => b.as);
    assert.deepEqual([await run(`SELECT v, old FROM ${home}.${k} ORDER BY id`), await run(`SELECT n FROM ${home}.${l}`), await run(`SELECT v, fresh FROM ${home}.kept ORDER BY id`)], [[["a", "x"], ["b", "y"]], [["5"]], [["a", "7"], ["b", "7"]]]);

    // One that fails takes its copy back where the engine can, and says what stays where it cannot.
    await run(`UPDATE ${home}.kept SET v = '${"x".repeat(40)}'`);
    await new Promise(r => setTimeout(r, 1100));                // a copy is named by the second
    const bad = await ask<MatchPlan>({ what: "match", tab: "C1", schema: home, changes: [{ table: "kept", to: { what: "column", was: "v", name: "v", type: "varchar(5)", nullable: false, default: "" } }] });
    const fail = await apply(bad, ["kept"]);
    assert.ok("failed" in fail && fail.failed.partly === (pg ? undefined : 1), JSON.stringify(fail));
    const there = (await ask<{ objects: DbObject[] } | DbObject[]>({ what: "objects", schema: home }));
    assert.equal(JSON.stringify(there).includes(bad.backups[0].as), !pg);
    await run(`DROP TABLE ${home}.child; DROP TABLE ${home}.zparent; DROP TABLE ${home}.kept; DROP TABLE ${home}.${k}; DROP TABLE ${home}.${l}${pg ? "" : `; DROP TABLE ${home}.${bad.backups[0].as}`}`);
    c.links.closeAll();
    VIA[s.product](name, pg ? "DROP SCHEMA twin CASCADE" : "DROP DATABASE twin");
  });

  test("several databases, each with its own rows and changes, and only the chosen ones", async () => {
    const pg = s.engine === "postgres", home = (db: string) => (pg ? "public" : db);
    const table = "CREATE TABLE notes (id int PRIMARY KEY, v text); INSERT INTO notes VALUES (1, 'theirs');";
    VIA[s.product](name, pg ? `CREATE DATABASE "odd ""B";\nCREATE DATABASE hidden;\nCREATE TYPE mood AS ENUM ('a');\n\\c "odd ""B"\nCREATE TYPE pad AS ENUM ('x'); CREATE TYPE other AS ENUM ('b'); ${table}`
      : `CREATE DATABASE \`odd "B\`; CREATE DATABASE hidden; CREATE DATABASE notyours; GRANT ALL ON \`odd "B\`.* TO shop; GRANT ALL ON hidden.* TO shop; USE \`odd "B\`; ${table}`);
    const odd = 'odd "B', c = make();
    await c.links.connect("g", given);
    const ask = <T>(db: string, a: Ask) => c.links.ask<T>("g", db, a);
    const names = await c.links.names("g");
    assert.deepEqual(names.filter(n => ["shop", odd, "hidden", "notyours", "mysql", "sys", "template1"].includes(n.name)), ["hidden", odd, "shop"].map(name => ({ name, allowed: true })));
    // Not chosen, so not opened, although the login could.
    await assert.rejects(() => ask(odd, { what: "schemas" }), /not chosen/);
    c.databases.choose("g", ["shop", odd, "nowhere"]);
    assert.deepEqual((await ask<DbObject[]>(odd, { what: "objects", schema: home(odd) })).map(o => o.name), ["notes"]);
    const q = (db: string, table: string): TableQuery => ({ schema: home(db), table, filters: [], any: false, sort: null, page: 0, size: 100 });
    const [a, b] = await Promise.all([ask<TablePage>("shop", { what: "page", tab: "a", query: q("shop", "customers") }), ask<TablePage>(odd, { what: "page", tab: "b", query: q(odd, "notes") })]);
    assert.deepEqual([a.rows.length, b.rows], [2, [["1", "theirs"]]]);
    // A query runs in its own, by a name that says nothing of where.
    const run = async (db: string, sql: string, tab = db) => { const r = await ask<RunAnswer>(db, { what: "run", tab, sql, size: 100 }); assert.equal(r.failed, undefined, JSON.stringify(r.failed)); return r.page!; };
    assert.equal((await run(odd, "SELECT v FROM notes")).rows[0][0], "theirs");
    assert.equal((await ask<RunAnswer>("shop", { what: "run", tab: "x", sql: "SELECT v FROM notes", size: 100 })).failed !== undefined, true);
    if (pg) assert.deepEqual([(await run("shop", "SELECT 'a'::mood")).columns[0].type, (await run(odd, "SELECT 'b'::other")).columns[0].type], ["mood", "other"]);
    else assert.equal((await run("shop", `SELECT n.v FROM customers c JOIN \`${odd}\`.notes n ON n.id = 1 LIMIT 1`)).rows[0][0], "theirs");
    const r = await ask<Review>(odd, { what: "review", tab: "b", changes: { schema: home(odd), table: "notes", gone: [], changed: [], added: [{ id: "2", v: "mine" }] } });
    assert.deepEqual(await ask(odd, { what: "apply", tab: "b", id: r.id }), { saved: 1 });
    assert.equal((await run(odd, "SELECT count(*) FROM notes")).rows[0][0], "2");
    // One that cannot be opened says so, and the others go on.
    await assert.rejects(() => ask("nowhere", { what: "schemas" }), /no database called nowhere|may not use the database nowhere/);
    assert.equal(c.links.state("g")?.open, true);
    // Left out, what it had open ends, and it can be chosen again.
    for (const db of c.databases.choose("g", ["shop"])) c.links.shut("g", db);
    await assert.rejects(() => ask(odd, { what: "result", tab: odd, query: { page: 0, size: 100, sort: null } }), /not chosen/);
    c.databases.choose("g", ["shop", odd]);
    await assert.rejects(() => ask(odd, { what: "result", tab: odd, query: { page: 0, size: 100, sort: null } }), /not here any more/);
    assert.equal((await run("shop", "SELECT 1")).rows[0][0], "1");
    if (pg) {                                      // its connection goes, and the group's stays
      VIA[s.product](name, `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'odd "B'`);
      await until("the next answer", () => run(odd, "SELECT 1", "again").then(() => true, () => false), 5000);
      assert.equal((await ask<DbObject[]>(odd, { what: "objects", schema: "public" })).length, 1);
      await assert.rejects(() => ask("shop", { what: "columns", schema: odd, table: "notes" }).then(x => { if (!(x as unknown[]).length) throw new Error("none"); }), /none/);
    }
    c.links.closeAll();
    // With none to open first, there is still a list to choose from.
    const none = make({ database: "" });
    assert.equal((await none.links.connect("g", given)).ok, true);
    assert.ok((await none.links.names("g")).some(n => n.name === "shop"));
    await assert.rejects(() => none.links.ask("g", "", { what: "schemas" }), /No database is chosen/);
    none.databases.choose("g", ["shop"]);
    assert.ok((await none.links.ask<DbObject[]>("g", "shop", { what: "objects", schema: home("shop") })).length > 3);
    none.links.closeAll();
  });

  test("closing stops a query that is running, on the server too", async () => {
    const pg = s.engine === "postgres", c = make(), other = make();
    await c.links.connect("g", given);           // one by one, or the helper mixes up their processes
    await other.links.connect("g", given);
    const sleeping = async () => {
      const r = await other.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "w", size: 100,
        sql: pg ? "SELECT count(*) FROM pg_stat_activity WHERE query = 'SELECT pg_sleep(45)' AND state = 'active'" : "SELECT count(*) FROM information_schema.processlist WHERE info = 'SELECT SLEEP(45)'" });
      assert.equal(r.failed, undefined);
      return r.page!.rows[0][0];
    };
    const run = c.links.ask("g", "shop", { what: "run", tab: "q", sql: pg ? "SELECT pg_sleep(45)" : "SELECT SLEEP(45)", size: 100 }).catch(() => {});
    await until("it to run", async () => await sleeping() === "1", 5000);
    c.links.close("g");
    await run;
    await until("it to stop", async () => await sleeping() === "0", 4000);
    await until("its process to end", () => !alive(c.pids.at(-1)!), 4000);
    other.links.closeAll();
  });

  test("a read-only group does not write", async () => {
    const c = make({ readOnly: true });
    await c.links.connect("g", given);
    const run = (sql: string) => c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "q", sql, size: 100 });
    for (const sql of ["INSERT INTO own VALUES (9, 'no', NULL)", "UPDATE own SET v = 'no' WHERE id = 1", "DROP TABLE own", "CREATE TABLE no (a int)"])
      assert.match((await run(sql)).failed?.error || "it worked", /read.only/i, sql);
    assert.equal((await run("SELECT count(*) FROM own")).page?.rows[0][0], "2");
    c.links.closeAll();
  });

  test("through SSH, with a password and with a key, with and without TLS", async () => {
    // By its name on the network behind the SSH server, which means nothing here.
    for (const login of [ssh.login, { ...ssh.login, auth: "key", keyFile: ssh.key } as Server]) for (const tls of ["off", "verify"] as const) {
      const c = connections({ engine: s.engine, host: name, port: s.port, via: "s1", tls }, { ssh: { ...ssh, login } });
      await c.ready;
      let r = await c.links.connect("g", given);
      if (tls === "verify") {
        assert.ok(r.need === "certificate", JSON.stringify(r));
        c.links.trust("g", r.cert.fingerprint);
        r = await c.links.connect("g");
      }
      assert.deepEqual(r, { ok: true });
      const mine = c.pids.at(-1)!;
      const ports = execFileSync("ss", ["-ltnp"], { encoding: "utf8" });
      assert.ok(!ports.includes(`pid=${mine},`), "it listens on a port");
      if (login === ssh.login) {
        // One of its own, as an ordinary user. What the other tests leave broken in theirs stops a backup.
        VIA[s.product](name, `${s.engine === "postgres" ? "" : "GRANT ALL ON clean.* TO shop; "}${tls === "off" ? "CREATE DATABASE clean" : "SELECT 1"}`);
        c.databases.choose("g", ["shop", "clean"]);
        // The server's own program goes the same way, though the name means nothing here.
        const at = fs.mkdtempSync(path.join(os.tmpdir(), "owls-")), room = process.env.XDG_RUNTIME_DIR || os.tmpdir(), native = new Native(() => [tools(s.image, [s.engine === "postgres" ? "pg_dump" : s.product === "MySQL" ? "mysqldump" : "mariadb-dump"], at, [at, room])]);
        await c.links.ask<RunAnswer>("g", "clean", { what: "run", tab: "n", sql: "CREATE TABLE IF NOT EXISTS customers (id int)", size: 5 });
        const p = await native.backup("n", await c.links.way("g", "clean"), { from: { group: "g", database: "clean" }, format: "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false }), file = path.join(at, "s.sql"), a = await native.run("n", p.id, file, () => {});
        try { assert.ok("done" in a, JSON.stringify(a)); assert.match(fs.readFileSync(file, "utf8"), /CREATE TABLE \S*customers[\s\S]*dump complete/i); } finally { fs.rmSync(at, { recursive: true, force: true }); }
      }
      c.links.closeAll();
      await until("its process to end", () => !alive(mine), 2000);
    }
    const wrong = connections({ engine: s.engine, host: name, port: s.port, via: "s1" }, { ssh });
    await wrong.ready;
    const r = await wrong.links.connect("g", { password: "no", remember: false });
    assert.equal(r.need, "password");                         // the database's, not the SSH server's
  });

  test("dropped: says so, and does not connect again by itself", async () => {
    const c = make();
    await c.links.connect("g", given);
    docker("kill", name);
    await until("the drop", () => c.links.state("g")?.open === false, 5000);
    const r = await c.links.connect("g");
    assert.match(r.error || "", /Nothing is listening/);
    assert.equal(c.links.open.size, 0);
  });
}); });
