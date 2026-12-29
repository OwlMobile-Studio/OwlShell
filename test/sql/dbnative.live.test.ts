// A whole database out and back in, with the programs of each server. See
// db.live.test.ts for how these are run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { literal } from "../../app/db/accounts.ts";
import { Native } from "../../app/db/native.ts";
import { Scripts } from "../../app/db/script.ts";
import type { Side } from "../../app/db/copy.ts";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { tools } from "../helpers/tools.ts";
import type { AccountPlan, AccountWish, ShapeAnswer, BackupWish, NativeAnswer, RunAnswer } from "../../app/types/db.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";
import type { SqlEngine } from "../../app/types/settings.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const PASS = `s3cr"et :\\'#é`, GIVEN = { password: PASS, remember: false };
const SERVERS: { product: SqlProduct; engine: SqlEngine; port: number; env: string[]; cmd?: string[]; tools: string[] }[] = [
  { product: "PostgreSQL", engine: "postgres", port: 5432, env: ["POSTGRES_USER=root", `POSTGRES_PASSWORD=${PASS}`, "POSTGRES_DB=shop"], tools: ["pg_dump", "pg_restore"],
    cmd: ["sh", "-c", "apk add -q openssl >/dev/null 2>&1; cd /tmp && openssl req -x509 -newkey rsa:2048 -nodes -keyout k -out c -days 900 -subj /CN=pg-self 2>/dev/null && chown postgres k c && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/c -c ssl_key_file=/tmp/k"] },
  { product: "MariaDB", engine: "mariadb", port: 3306, env: [`MARIADB_ROOT_PASSWORD=${PASS}`, "MARIADB_DATABASE=shop"], tools: ["mariadb-dump"] },
  { product: "MySQL", engine: "mariadb", port: 3306, env: ["MYSQL_ROOT_PASSWORD=pw", "MYSQL_DATABASE=shop"], tools: ["mysqldump"] },
];
const ROWS = 60000;
const SEED = {
  postgres: [`CREATE TABLE people (id int PRIMARY KEY, name text, raw bytea, at timestamptz DEFAULT now()); INSERT INTO people VALUES (1, 'Zoë \\ ''x'' 日本', '\\x00ff0a27', '2026-01-01 10:00+00'), (2, NULL, NULL, NULL);
    CREATE TABLE orders (id bigserial PRIMARY KEY, person int REFERENCES people ON DELETE CASCADE, note text CHECK (note <> 'no')); INSERT INTO orders (person, note) SELECT 1, repeat(md5(i::text), 6) FROM generate_series(1, ${ROWS}) i;
    CREATE VIEW seen AS SELECT id, name FROM people; CREATE SCHEMA extra; CREATE TABLE extra.t (v numeric(20,10)); INSERT INTO extra.t VALUES (1.5)`,
    "CREATE FUNCTION twice(n int) RETURNS int LANGUAGE sql AS $$ SELECT n * 2; $$", "CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.at := '2001-01-01'; RETURN NEW; END; $$; CREATE TRIGGER touched BEFORE UPDATE ON people FOR EACH ROW EXECUTE FUNCTION touch()"],
  mariadb: [`CREATE TABLE people (id int PRIMARY KEY, name text, raw blob, at timestamp NULL); INSERT INTO people VALUES (1, 'Zoë \\\\ ''x'' 日本', X'00ff0a27', '2026-01-01 10:00:00'), (2, NULL, NULL, NULL);
    CREATE TABLE orders (id bigint AUTO_INCREMENT PRIMARY KEY, person int, note text, FOREIGN KEY (person) REFERENCES people (id) ON DELETE CASCADE); CREATE TABLE d (n int); INSERT INTO d VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9);
    INSERT INTO orders (person, note) SELECT 1, REPEAT(SHA2(a.n + 10 * b.n + 100 * c.n + 1000 * e.n + 10000 * f.n, 256), 3) FROM d a, d b, d c, d e, d f WHERE f.n < 6; CREATE VIEW seen AS SELECT id, name FROM people`,
    "CREATE FUNCTION twice(n int) RETURNS int DETERMINISTIC RETURN n * 2", "CREATE TRIGGER touched BEFORE UPDATE ON people FOR EACH ROW BEGIN SET NEW.at = '2001-01-01'; SET NEW.name = 'changed'; END"],
};
let root = "", rooms = "";
const was = process.env.XDG_RUNTIME_DIR;

describe("with the programs of the database", { concurrency: true, skip: !process.env.OWL_DOCKER }, () => {
  const names: string[] = [];
  before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "owlt-")); rooms = path.join(root, "r"); fs.mkdirSync(rooms, { mode: 0o700 }); process.env.XDG_RUNTIME_DIR = rooms; });
  after(() => { for (const n of names) try { docker("rm", "-f", "-v", n); } catch { /* gone already */ } if (was === undefined) delete process.env.XDG_RUNTIME_DIR; else process.env.XDG_RUNTIME_DIR = was; fs.rmSync(root, { recursive: true, force: true }); });

  for (const s of SERVERS) test(`${s.product}: a backup, and all of it back`, async () => {
    const id = `owlshell-native-${s.product.toLowerCase()}-${process.pid}`, pg = s.engine === "postgres";
    names.push(id);
    docker("run", "-d", "--rm", "--name", id, ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, IMAGES[s.product], ...(s.cmd || []));
    const c = connections({ engine: s.engine, port: Number(docker("port", id).split("\n")[0].split(":").pop()), user: "root", tls: "verify" });
    // The image of MySQL cannot take a password with quotes in it.
    const first = s.product === "MySQL" ? { password: "pw", remember: false } : GIVEN;
    let r = await c.links.connect("g", first);
    for (const end = Date.now() + 90000; r.need !== "certificate"; r = await c.links.connect("g", first)) { if (Date.now() > end) throw new Error(`waited too long: ${JSON.stringify(r)}`); await new Promise(ok => setTimeout(ok, 300)); }
    // MySQL makes its certificate anew when it starts for the first time.
    for (const end = Date.now() + 60000; !r.ok; r = await c.links.connect("g", first)) { if (r.need === "certificate") { if (r.trusted) c.databases.setCert("g", undefined); else c.links.trust("g", r.cert.fingerprint); } if (Date.now() > end) throw new Error(JSON.stringify(r)); await new Promise(ok => setTimeout(ok, 200)); }

    const run = async (sql: string, db = "shop") => { const a = await c.links.ask<RunAnswer>("g", db, { what: "run", tab: "t", sql, size: 100 }); assert.equal(a.failed, undefined, `${sql.slice(0, 200)}: ${JSON.stringify(a.failed)}`); return a.page?.rows || []; };
    if (first !== GIVEN) { await run(`ALTER USER root@'%' IDENTIFIED BY ${literal(PASS, true)}`); assert.deepEqual(await c.links.connect("g", GIVEN), { ok: true }); }
    for (const sql of SEED[s.engine]) await run(sql);
    await run("CREATE DATABASE back"); await run("CREATE DATABASE again");
    c.databases.choose("g", ["shop", "back", "again"]);
    const about = async (db: string) => [await run(pg ? "SELECT id, name, encode(raw, 'hex'), at FROM people ORDER BY id" : "SELECT id, name, HEX(raw), at FROM people ORDER BY id", db),
      await run(pg ? "SELECT count(*), min(id), max(id), md5(string_agg(note, '' ORDER BY id)) FROM orders" : "SELECT COUNT(*), MIN(id), MAX(id), SUM(CRC32(note)) FROM orders", db), await run("SELECT name FROM seen ORDER BY id", db), await run("SELECT twice(21)", db)];
    const want = await about("shop");
    assert.deepEqual([want[1][0][0], want[3][0][0]], [String(ROWS), "42"]);

    const native = new Native(() => [tools(IMAGES[s.product], s.tools, root, [root])]), out = path.join(root, s.product), answers: NativeAnswer[] = [];
    fs.mkdirSync(out);
    const backup = async (w: Partial<BackupWish>, file: string, tell: (l: string[]) => void = () => {}) => {
      const p = await native.backup("j", await c.links.way("g", "shop"), { from: { group: "g", database: "shop" }, format: "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false, ...w });
      assert.equal(p.no, undefined, p.no);
      assert.ok(p.program.startsWith(root) && !p.command.includes("s3cr"), p.command);
      const a = await native.run("j", p.id, path.join(out, file), tell);
      answers.push(a);
      return a;
    };
    let lines = 0, args = "", kept = "";
    const plain = await backup({ gzip: true }, "all.sql.gz", l => { lines += l.length; args ||= execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
      if (!kept) for (const d of fs.readdirSync(rooms).filter(n => fs.existsSync(path.join(rooms, n, pg ? ".s.PGSQL.5432" : "mysql")))) { const f = path.join(rooms, d, "password"); if (fs.existsSync(f)) kept += [path.join(rooms, d), f].map(x => (fs.statSync(x).mode & 0o777).toString(8)).join(); } });
    assert.ok("done" in plain && plain.done.bytes > 1000, JSON.stringify(plain));
    const mine = args.split("\n").filter(l => /^(docker run .*)?\S*(pg_|mariadb-|mysql)dump /.test(l)).join("\n");
    assert.ok(lines > 3 && mine && !mine.includes("s3cr"), mine);
    assert.match(kept, /^(700,600)+$/);

    // SQL goes back in by OwlShell's own way.
    const scripts = new Scripts(), side = (database: string): Side => ({ at: { group: "g", database, schema: "" }, product: s.product, readOnly: false, ask: a => c.links.ask("g", database, a) });
    await scripts.choose("s", path.join(out, "all.sql.gz"));
    const shown = await scripts.plan("s", side("back"), () => {});
    assert.equal(shown.no, undefined, shown.no);
    const did = await scripts.run("s", shown.id, () => {});
    assert.ok("done" in did, JSON.stringify(did));
    assert.deepEqual(await about("back"), want);
    await run("UPDATE people SET raw = NULL WHERE id = 1", "back");
    assert.match(String((await run("SELECT at FROM people WHERE id = 1", "back"))[0][0]), /^200[01]/);     // the trigger is there too

    // Only the structure, and only the rows into that.
    for (const [what, has] of [["structure", "0"], ["rows", String(ROWS)]] as const) {
      const a = await backup({ what }, `${what}.sql`);
      assert.ok("done" in a, JSON.stringify(a));
      await scripts.choose("s", path.join(out, `${what}.sql`));
      const p = await scripts.plan("s", side("again"), () => {}), d = await scripts.run("s", p.id, () => {});
      assert.ok("done" in d, `${what}: ${JSON.stringify(d)}`);
      assert.equal((await run("SELECT COUNT(*) FROM orders", "again"))[0][0], has);
    }

    // Only some tables, dropped first, with what comes with them and nothing else.
    await run("CREATE DATABASE few"); c.databases.choose("g", ["shop", "back", "again", "few"]);
    if (pg) await run("CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.at := '2001-01-01'; RETURN NEW; END; $$", "few");
    for (let i = 0; i < 2; i++) {
      const a = await backup({ drop: true, tables: { schema: pg ? "public" : "", names: ["people", "orders"] } }, "some.sql");
      assert.ok("done" in a, JSON.stringify(a));
      await scripts.choose("s", path.join(out, "some.sql"));
      const p = await scripts.plan("s", side("few"), () => {}), d = await scripts.run("s", p.id, () => {});
      assert.ok("done" in d, JSON.stringify(d));
      assert.equal((await run("SELECT COUNT(*) FROM orders", "few"))[0][0], String(ROWS));
    }
    assert.deepEqual((await run(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${pg ? "public" : "few"}' ORDER BY 1`, "few")).map(r => r[0]), ["orders", "people"]);
    await run("DELETE FROM people WHERE id = 1", "few");
    assert.equal((await run("SELECT COUNT(*) FROM orders", "few"))[0][0], "0");     // what the link does on delete is there too

    if (pg) {
      const a = await backup({ format: "archive" }, "all.dump");
      assert.ok("done" in a, JSON.stringify(a));
      const restore = async (replace: boolean, database = "back", tell: () => void = () => {}) => {
        assert.equal(await native.choose("r", path.join(out, "all.dump")), true);
        const p = await native.restore("r", await c.links.way("g", database), { to: { group: "g", database }, replace, owners: false, privileges: false });
        assert.equal(p.no, undefined, p.no);
        assert.deepEqual(["TABLE", "VIEW", "FUNCTION", "TRIGGER"].map(k => p.kinds!.find(x => x.name === k)?.count), [3, 1, 2, 1]);
        return native.run("r", p.id, null, tell);
      };
      const no = await restore(false);
      assert.ok("failed" in no && /already exists/.test(no.failed.error), JSON.stringify(no));
      await run("DELETE FROM orders WHERE id > 5; CREATE TABLE mine (id int)", "back");
      const stopped = await restore(true, "back", () => native.stop("r"));
      assert.ok("failed" in stopped && stopped.failed.error === "Stopped.", JSON.stringify(stopped));
      assert.equal((await run("SELECT count(*) FROM orders", "back"))[0][0], "5");
      const yes = await restore(true);
      assert.ok("done" in yes, JSON.stringify(yes));
      assert.deepEqual(await about("back"), want);
      assert.equal((await run("SELECT count(*) FROM mine", "back"))[0][0], "0");
      assert.equal(await native.choose("r", path.join(out, "rows.sql")), false);
    }

    // And without TLS, where nothing is changed on the way but what an older server does not know.
    const bare = connections({ engine: s.engine, port: Number(docker("port", id).split("\n")[0].split(":").pop()), user: "root", tls: "off" });
    bare.databases.choose("g", ["shop", "again"]);
    assert.deepEqual(await bare.links.connect("g", GIVEN), { ok: true });
    const b = await native.backup("b", await bare.links.way("g", "shop"), { from: { group: "g", database: "shop" }, format: pg ? "archive" : "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false }), at = path.join(out, "bare"), e = await native.run("b", b.id, at, () => {});
    assert.ok("done" in e, JSON.stringify(e));
    if (pg) {
      await native.choose("b", at);
      const p = await native.restore("b", await bare.links.way("g", "again"), { to: { group: "g", database: "again" }, replace: true, owners: true, privileges: true }), d = await native.run("b", p.id, null, () => {});
      assert.ok("done" in d, JSON.stringify(d));
      assert.deepEqual(await about("again"), want);
    }
    bare.links.closeAll();

    // Stopped, cut off and refused: no file, and one that was there is as it was.
    fs.writeFileSync(path.join(out, "old.sql"), "old");
    const stopped = await backup({}, "old.sql", () => native.stop("j"));
    assert.ok("failed" in stopped && stopped.failed.error === "Stopped.", JSON.stringify(stopped));
    const p = await native.backup("j", { ...await c.links.way("g", "shop"), password: "wrong" }, { from: { group: "g", database: "shop" }, format: "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false }), bad = await native.run("j", p.id, path.join(out, "old.sql"), () => {});
    assert.ok("failed" in bad && /password authentication failed|Access denied/.test(bad.failed.error), JSON.stringify(bad));
    // The connection of the group goes while the program is on its way in.
    const way = await c.links.way("g", "shop"), q = await native.backup("j", { ...way, open: async at => { await way.open(at, false); process.kill(c.pids.at(-1)!, "SIGKILL"); } }, { from: { group: "g", database: "shop" }, format: "sql", what: "both", gzip: false, drop: false, owners: false, privileges: false }), cut = await native.run("j", q.id, path.join(out, "old.sql"), () => {});
    assert.ok("failed" in cut, JSON.stringify(cut));
    c.links.closeAll();
    assert.equal(fs.readFileSync(path.join(out, "old.sql"), "utf8"), "old");
    assert.deepEqual(fs.readdirSync(out).filter(f => f.endsWith(".part")), []);
    assert.deepEqual(fs.readdirSync(rooms).filter(f => fs.existsSync(path.join(rooms, f, pg ? ".s.PGSQL.5432" : "none"))), []);
  });

  // Two ways of MariaDB to handle a password, which take it as it is.
  test("MariaDB: a new password for ed25519, and where new ones are checked", async () => {
    const id = `owlshell-native-pw-${process.pid}`;
    names.push(id);
    docker("run", "-d", "--rm", "--name", id, "-e", "MARIADB_ROOT_PASSWORD=pw", "-e", "MARIADB_DATABASE=shop", "-p", "127.0.0.1:0:3306", IMAGES.MariaDB);
    const port = Number(docker("port", id).split("\n")[0].split(":").pop()), c = connections({ engine: "mariadb", port, user: "root" });
    for (const end = Date.now() + 90000; !(await c.links.connect("g", { password: "pw", remember: false })).ok; await new Promise(ok => setTimeout(ok, 300))) if (Date.now() > end) throw new Error("waited too long");
    const run = async (sql: string) => { const a = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "t", sql, size: 10 }); assert.equal(a.failed, undefined, JSON.stringify(a.failed)); return a.page?.rows || []; };
    const save = async (wish: AccountWish, password: string) => { const p = await c.links.ask<AccountPlan>("g", "shop", { what: "account", tab: "a", wish }); assert.equal(p.no, undefined); return { p, a: await c.links.ask<ShapeAnswer>("g", "shop", { what: "saveAccount", tab: "a", id: p.id, password }) }; };
    const enters = async (user: string, password: string) => { const x = connections({ engine: "mariadb", port, user, database: "" }), r = await x.links.connect("g", { password, remember: false }); x.links.closeAll(); return !!r.ok; };
    const eddy = { name: "eddy", host: "%" }, to = { login: true, limit: "", lock: false, tls: false };
    await run("INSTALL SONAME 'auth_ed25519'; CREATE USER eddy@'%' IDENTIFIED VIA ed25519 USING PASSWORD('old')");
    const r = await save({ was: eddy, to: { ...to, ...eddy }, password: true }, "ne'w\\1");
    assert.deepEqual(r.a, { done: true });
    assert.match(r.p.notes.join(), /gets it as it is/);
    assert.deepEqual([await enters("eddy", "ne'w\\1"), await enters("eddy", "old")], [true, false]);
    assert.equal((await run("SELECT plugin FROM mysql.user WHERE User = 'eddy'"))[0][0], "ed25519");
    await run("INSTALL SONAME 'simple_password_check'");
    const weak = await save({ was: null, to: { ...to, name: "nora", host: "%" }, password: true }, "weakling");
    assert.ok("failed" in weak.a && !JSON.stringify(weak.a).includes("weakling"), JSON.stringify(weak.a));
    assert.match(weak.p.notes.join(), /checks new passwords/);
    assert.deepEqual((await save({ was: null, to: { ...to, name: "nora", host: "%" }, password: true }, "Str0ng-enough!")).a, { done: true });
    assert.equal(await enters("nora", "Str0ng-enough!"), true);
    c.links.closeAll();
  });
});
