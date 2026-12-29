// What is shown of somebody's rights, against what they can really do: each user
// signs in and tries. See db.live.test.ts for how these are run.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import type { Account, AccountPlan, AccountWish, DbWho, RoleList, RoleView, RoleWish, RunAnswer, ShapeAnswer, ShapePlan } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
interface Server { name: string; engine: SqlEngine; image: string; port: number; env: string[]; at: number; c?: ReturnType<typeof connections> }
const MARIADB = ["MARIADB_ROOT_PASSWORD=pw", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"];
const SERVERS: Server[] = [
  { name: "PostgreSQL", engine: "postgres", image: IMAGES.PostgreSQL, port: 5432, env: ["POSTGRES_USER=root", "POSTGRES_PASSWORD=pw", "POSTGRES_DB=shop"], at: 0 },
  { name: "MariaDB", engine: "mariadb", image: IMAGES.MariaDB, port: 3306, env: MARIADB, at: 0 },
  { name: "MariaDB 10.6", engine: "mariadb", image: "mariadb:10.6@sha256:75079c0fb96894284d00d035bc4bef94234814f6f6c28b79877bc69d3285d760", port: 3306, env: MARIADB, at: 0 },
  { name: "MySQL", engine: "mariadb", image: IMAGES.MySQL, port: 3306, env: ["MYSQL_ROOT_PASSWORD=pw", "MYSQL_USER=shop", "MYSQL_PASSWORD=pw", "MYSQL_DATABASE=shop"], at: 0 },
];
const idOf = (s: Server) => `owlshell-roles-${s.name.toLowerCase().replaceAll(" ", "-")}-${process.pid}`;
const TABLES = ["orders", "people", "notes", "own"];
const SEED: Record<string, string> = {
  PostgreSQL: `CREATE TABLE orders (id int, v int); CREATE TABLE people (id int, v int); CREATE TABLE notes (id int, v int); CREATE TABLE own (id int, v int); CREATE VIEW seen AS SELECT 1 AS id; CREATE SEQUENCE nums;
    CREATE SCHEMA hid; CREATE TABLE hid.deep (id int);
    CREATE ROLE readers; CREATE ROLE inside; GRANT inside TO readers; GRANT SELECT ON orders TO readers; GRANT DELETE ON orders TO inside; GRANT UPDATE ON notes TO PUBLIC;
    CREATE ROLE anna LOGIN PASSWORD 'pw'; GRANT readers TO anna; GRANT INSERT ON orders TO anna WITH GRANT OPTION; GRANT SELECT (id) ON people TO anna; ALTER TABLE own OWNER TO anna; REVOKE DELETE ON own FROM anna; GRANT SELECT ON hid.deep TO anna;
    CREATE ROLE later LOGIN PASSWORD 'pw' NOINHERIT; GRANT readers TO later;
    CREATE ROLE reads LOGIN PASSWORD 'pw'; GRANT pg_read_all_data TO reads; CREATE ROLE boss LOGIN PASSWORD 'pw' SUPERUSER; CREATE ROLE nil LOGIN PASSWORD 'pw' VALID UNTIL '2099-01-01' CONNECTION LIMIT 9; COMMENT ON ROLE nil IS 'nobody';
    CREATE ROLE "odd ""R'x" LOGIN PASSWORD 'pw'; GRANT ALL ON people TO "odd ""R'x"; ALTER TABLE people ENABLE ROW LEVEL SECURITY;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO readers;`,
};
const made = (my: boolean, pub: boolean) => { const h = my ? "@'%'" : ""; return `CREATE TABLE orders (id int, v int); CREATE TABLE people (id int, v int); CREATE TABLE notes (id int, v int); CREATE TABLE own (id int, v int); CREATE VIEW seen AS SELECT 1 AS id;
    CREATE ROLE readers; CREATE ROLE inside; GRANT inside TO readers; GRANT SELECT ON orders TO readers; GRANT DELETE ON orders TO inside; ${pub ? "GRANT UPDATE ON notes TO PUBLIC;" : ""}
    CREATE USER 'anna'@'%' IDENTIFIED BY 'pw'; GRANT readers TO 'anna'@'%'; SET DEFAULT ROLE readers ${my ? "TO" : "FOR"} 'anna'@'%'; GRANT INSERT ON orders TO 'anna'@'%' WITH GRANT OPTION; GRANT SELECT (id) ON people TO 'anna'@'%';
    CREATE USER 'later'@'%' IDENTIFIED BY 'pw'; GRANT readers TO 'later'@'%';
    CREATE USER 'reads'@'%' IDENTIFIED BY 'pw'; GRANT SELECT ON *.* TO 'reads'@'%'; CREATE USER 'boss'@'%' IDENTIFIED BY 'pw'; GRANT ALL ON *.* TO 'boss'@'%' WITH GRANT OPTION; CREATE USER 'nil'@'%' IDENTIFIED BY 'pw' WITH MAX_USER_CONNECTIONS 9;
    CREATE USER 'wild'@'%' IDENTIFIED BY 'pw'; GRANT INSERT, UPDATE ON \`sh%\`.* TO 'wild'@'%'; GRANT SELECT, DELETE ON \`sho_\`.* TO 'wild'@'%'; CREATE USER 'lit'@'%' IDENTIFIED BY 'pw'; GRANT SELECT ON \`sho\\_\`.* TO 'lit'@'%';
    CREATE USER \`odd "R\\'x\`@'%' IDENTIFIED BY 'pw'; GRANT ALL ON people TO \`odd "R\\'x\`@'%'; GRANT ALL ON own TO 'nil'@'%'; REVOKE DELETE ON own FROM 'nil'@'%';`; };
const TRY: Record<string, (t: string, pg: boolean) => string> = {
  SELECT: t => `SELECT * FROM ${t}`, INSERT: t => `INSERT INTO ${t} VALUES (1, 1)`, UPDATE: t => `UPDATE ${t} SET v = 1 WHERE 1 = 0`, DELETE: t => `DELETE FROM ${t} WHERE 1 = 0`,
  INDEX: t => `CREATE INDEX i${Math.random().toString(36).slice(2)} ON ${t} (v)`, TRUNCATE: t => `TRUNCATE ${t}`, TRIGGER: (t, pg) => (pg ? "" : `CREATE TRIGGER g${Math.random().toString(36).slice(2)} BEFORE INSERT ON ${t} FOR EACH ROW SET @x = 1`),
};

describe("users and rights", { concurrency: true, skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    for (const s of SERVERS) docker("run", "-d", "--rm", "--name", idOf(s), ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, s.image);
    await Promise.all(SERVERS.map(async s => {
      s.at = Number(docker("port", idOf(s)).split("\n")[0].split(":").pop());
      s.c = connections({ engine: s.engine, port: s.at, user: "root" });
      for (const end = Date.now() + 90000; !(await s.c.links.connect("g", { password: "pw", remember: false })).ok; await new Promise(r => setTimeout(r, 300))) if (Date.now() > end) throw new Error(`waited too long for ${s.name}`);
      const sql = s.engine === "postgres" ? SEED.PostgreSQL : made(s.name === "MySQL", s.name === "MariaDB");
      // A procedure goes on to the end of what is run with it.
      for (const part of [sql, ...(s.engine === "postgres" ? [] : ["CREATE PROCEDURE p() SELECT 1", "GRANT EXECUTE ON PROCEDURE p TO anna@'%'"])]) {
        const r: RunAnswer = await s.c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "w", sql: part, size: 10 });
        assert.equal(r.failed, undefined, `${s.name}: ${JSON.stringify(r.failed)}`);
      }
    }));
  });
  after(() => { for (const s of SERVERS) { s.c?.links.closeAll(); try { docker("rm", "-f", "-v", idOf(s)); } catch { /* gone already */ } } });

  for (const s of SERVERS) {
    const pg = s.engine === "postgres", look = (who: DbWho, c = s.c!) => c.links.ask<RoleView>("g", "shop", { what: "role", who });
    const who = (name: string): DbWho => (pg ? { name } : { name, host: "%" });
    const as = async (name: string) => { const c = connections({ engine: s.engine, port: s.at, user: name, database: "" }); c.databases.choose("g", ["shop"]); const r = await c.links.connect("g", { password: "pw", remember: false }); assert.ok(r.ok, `${name}: ${JSON.stringify(r)}`); return c; };
    const right = (v: RoleView, table: string) => v.on.find(o => o.name === table && o.kind !== "database")!;

    test(`${s.name}: what is shown is what each of them can do`, async () => {
      for (const name of ["anna", "later", "reads", "boss", "nil", ...(pg ? [`odd "R'x`] : ["wild", "lit", `odd "R\\'x`])]) {
        const v = await look(who(name)), c = await as(name);
        assert.deepEqual(v.on.filter(o => TABLES.includes(o.name)).map(o => o.name).sort(), [...TABLES].sort());
        for (const t of TABLES) for (const [r, sql] of Object.entries(TRY)) {
          const text = sql(t, pg);
          if (!text || !v.rights.table!.includes(r)) continue;
          // With no right to anything in it, a database does not even open.
          const got = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "t", sql: text, size: 5 }).then(x => x.failed ? JSON.stringify(x.failed) : "", e => String(e.said?.error || e.message));
          // MySQL wants SUPER for a trigger while it keeps a binary log, and row security is about rows.
          if (/row-level security|SUPER|log_bin/.test(got)) continue;
          assert.ok(!got || /denied|may not/i.test(got), got);
          if (/may not use the database/.test(got) && right(v, t).can.includes(r)) { assert.ok(v.notes.some(n => /does not let this user open shop/.test(n)), `${name}: ${got}`); continue; }
          assert.equal(right(v, t).can.includes(r), !got, `${s.name}: ${name}, ${r} on ${t}: ${got || "worked"} ${JSON.stringify(right(v, t).from[r])}`);
        }
        c.links.closeAll();
        // Whatever is said to count has a reason, and the other way round.
        if (!v.role.super) for (const o of v.on) for (const r of new Set([...o.can, ...Object.keys(o.from)])) assert.equal(o.can.includes(r), !!o.from[r]?.some(f => !f.later && !f.columns), `${name} ${r} ${o.name} ${JSON.stringify(o.from[r])}`);
      }
    });

    test(`${s.name}: where it comes from, the groups and the settings`, async () => {
      const v = await look(who("anna")), readers = pg || s.name !== "MySQL" ? "readers" : "readers@%", inside = readers.replace("readers", "inside");
      const orders = right(v, "orders").from;
      assert.deepEqual([orders.SELECT, orders.DELETE, orders.INSERT], [[{ by: "role", name: readers }], [{ by: "role", name: inside }], [{ by: "own", more: true }]]);
      assert.deepEqual(right(v, "people").from.SELECT, [{ by: "own", columns: ["id"] }]);
      if (pg) assert.deepEqual([right(v, "own").from.SELECT[0].by, right(v, "own").can.includes("DELETE")], ["owner", false]);
      if (pg || s.name === "MariaDB") assert.deepEqual(right(v, "notes").from.UPDATE, [{ by: "everyone" }]);
      assert.deepEqual(v.groups.map(g => [g.name, g.on]), [["readers", true]]);
      if (pg) { const n = v.on.find(o => o.kind === "newtable" && o.name === "root" && o.schema === "public")!; assert.deepEqual([v.others, n.can, n.from.SELECT], [[], ["SELECT"], [{ by: "role", name: "readers" }]]); }
      else assert.match(v.others.join("\n"), /^EXECUTE on the procedure shop\.p$/);
      const later = await look(who("later"));
      assert.deepEqual([later.groups[0].on, right(later, "orders").can.includes("SELECT"), right(later, "orders").from.SELECT], [false, false, [{ by: "role", name: readers, later: true }]]);
      const group = await look(pg || s.name !== "MySQL" ? { name: "readers" } : who("readers"));
      assert.deepEqual([group.role.login, group.members!.map(m => m.name).filter(n => n !== "root").sort(), group.groups.map(g => g.name)], [false, ["anna", "later"], ["inside"]]);
      const none = await look(who("nil")), fact = (k: string) => none.facts.find(f => f[0] === k)?.[1];
      assert.equal(fact("Connections at once"), "9");
      if (pg) { assert.match(fact("Password works until")!, /^2099/); assert.equal(fact("Comment"), "nobody"); assert.ok(v.notes.some(n => /USAGE on the schema hid/.test(n)), v.notes.join()); }
      assert.ok(!/\*[0-9A-F]{40}|SCRAM|\$A\$/.test(JSON.stringify([v, later, group, none])));
      await assert.rejects(() => look(who("nobody here")), /nobody called/);
    });

    test(`${s.name}: the list, and one who may not see the others`, async () => {
      const all = await s.c!.links.server<RoleList>("g", { what: "roles" }), one = (n: string) => all.roles.find(r => r.name === n && (!r.host || r.host === "%"));
      assert.equal(all.partial, undefined);
      assert.deepEqual([one("anna")?.login, one("readers")?.login, one("root")?.me, all.roles.some(r => /^pg_|\.sys$|PUBLIC/.test(r.name))], [true, false, true, false]);
      const c = await as("anna"), few = await c.links.server<RoleList>("g", { what: "roles" }), self = await look(who("anna"), c);
      if (pg) assert.equal(few.partial, undefined);
      else assert.deepEqual([/may not see/.test(few.partial || ""), few.roles.map(r => r.name)], [true, ["anna", "readers"]]);
      assert.deepEqual([self.role.me, right(self, "orders").can.includes("INSERT"), right(self, "orders").can.includes("SELECT") || self.notes.some(n => /could not be read/.test(n))], [true, true, true], JSON.stringify(self.notes));
      if (!pg) assert.equal(self.members, null);
      c.links.closeAll();
    });

    // A user of its own, as the tests above are at work beside this.
    test(`${s.name}: rights are given and taken, and then they are so`, async () => {
      const c = s.c!, run = async (sql: string) => { const r = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "g", sql, size: 10 }); assert.equal(r.failed, undefined, `${sql}: ${JSON.stringify(r.failed)}`); };
      const h = pg ? "" : "@'%'", club = s.name === "MySQL" ? { name: "club", host: "%" } : { name: "club" }, home = pg ? "public" : "shop";
      await run(`CREATE TABLE g1 (id int, v int); CREATE TABLE g2 (id int, v int); CREATE ROLE club; GRANT DELETE ON g1 TO club; ${pg ? "CREATE ROLE pupil LOGIN PASSWORD 'pw'; CREATE ROLE giver LOGIN PASSWORD 'pw'; GRANT SELECT ON g2 TO giver WITH GRANT OPTION" : `CREATE USER 'pupil'${h} IDENTIFIED BY 'pw'`}`);
      const at = (name: string, right: string, give = true, kind: "table" | "database" | "schema" = "table") => ({ kind, schema: kind === "table" ? home : "", name, right, give });
      const save = async (rights: RoleWish["rights"], groups: RoleWish["groups"] = [], by = c): Promise<{ plan: ShapePlan; answer: ShapeAnswer }> => {
        const plan = await by.links.ask<ShapePlan>("g", "shop", { what: "grants", tab: "p", wish: { who: who("pupil"), rights, groups } });
        assert.equal(plan.no, undefined);
        return { plan, answer: await by.links.ask<ShapeAnswer>("g", "shop", { what: "grant", tab: "p", id: plan.id }) };
      };
      const tries = async (want: Record<string, boolean>) => {
        const p = await as("pupil");
        for (const [k, can] of Object.entries(want)) {
          const [r, t] = k.split(" "), got = await p.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "t", sql: TRY[r](t, pg), size: 5 }).then(x => (x.failed ? x.failed.error : ""), e => String(e.said?.error || e.message));
          assert.equal(!got, can, `${k}: ${got || "worked"}`);
        }
        p.links.closeAll();
      };
      await tries({ "SELECT g1": false, "DELETE g1": false });
      const first = await save([at("g1", "SELECT"), at("g1", "INSERT"), at("g2", "SELECT")], [{ ...club, give: true }]);
      assert.deepEqual(first.answer, { done: true }, JSON.stringify(first));
      await tries({ "SELECT g1": true, "INSERT g1": true, "DELETE g1": true, "SELECT g2": true, "INSERT g2": false });
      const again = await c.links.ask<ShapePlan>("g", "shop", { what: "grants", tab: "p", wish: { who: who("pupil"), rights: [at("g1", "SELECT")], groups: [{ ...club, give: true }] } });
      assert.deepEqual(again.sql, []);
      // What was shown runs once.
      await assert.rejects(() => c.links.ask("g", "shop", { what: "grant", tab: "p", id: first.plan.id }), /not what was shown/);
      const second = await save([at("g1", "INSERT", false), at("g2", "SELECT", false)], [{ ...club, give: false }]);
      assert.deepEqual(second.answer, { done: true }, JSON.stringify(second));
      await tries({ "SELECT g1": true, "INSERT g1": false, "DELETE g1": false, "SELECT g2": false });
      // All of the database.
      const whole = await save([pg ? at("public", "CREATE", true, "schema") : at("shop", "UPDATE", true, "database")]);
      assert.deepEqual(whole.answer, { done: true }, JSON.stringify(whole));
      if (!pg) await tries({ "UPDATE g2": true, "INSERT g2": false });
      assert.deepEqual((await save([pg ? at("public", "CREATE", false, "schema") : at("shop", "UPDATE", false, "database")])).answer, { done: true });
      if (!pg) await tries({ "UPDATE g2": false, "SELECT g1": true });

      if (pg) {
        // What is made later, by each who makes it.
        await run("CREATE ROLE maker LOGIN PASSWORD 'pw'; CREATE SCHEMA mk AUTHORIZATION maker; GRANT USAGE ON SCHEMA mk TO pupil; CREATE TABLE mk.old (id int, v int); ALTER TABLE mk.old OWNER TO maker; ALTER DEFAULT PRIVILEGES FOR ROLE maker GRANT DELETE ON TABLES TO pupil");
        const soon = (name: string, right: string, give = true, kind: "newtable" | "newsequence" = "newtable") => ({ kind, schema: "mk", name, right, give }), row = (v: RoleView, name: string) => v.on.find(o => o.kind === "newtable" && o.schema === "mk" && o.name === name)!;
        const m = await as("maker"), makes = async (l: typeof m, sql: string) => { const r = await l.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "m", sql, size: 5 }); assert.equal(r.failed, undefined, JSON.stringify(r.failed)); };
        assert.deepEqual([row(await look(who("pupil")), "maker").from, row(await look(who("maker")), "maker").from.SELECT], [{ DELETE: [{ by: "own", over: "all schemas" }] }, [{ by: "owner" }]]);
        assert.deepEqual((await save([soon("maker", "SELECT"), soon("maker", "INSERT"), soon("maker", "USAGE", true, "newsequence")])).answer, { done: true });
        await makes(m, "CREATE TABLE mk.a (id int, v int)"); await makes(c, "CREATE TABLE mk.b (id int, v int)");
        await tries({ "SELECT mk.a": true, "INSERT mk.a": true, "DELETE mk.a": true, "UPDATE mk.a": false, "SELECT mk.old": false, "SELECT mk.b": false });       // b is by somebody else
        assert.deepEqual([row(await look(who("pupil")), "maker").can.sort(), row(await look(who("pupil")), "root").can], [["DELETE", "INSERT", "SELECT"], []]);
        const less = await save([soon("maker", "INSERT", false), soon("root", "SELECT")]);
        assert.deepEqual(less.answer, { done: true }, JSON.stringify(less));
        await makes(m, "CREATE TABLE mk.c (id int, v int)"); await makes(c, "CREATE TABLE mk.d (id int, v int)");
        await tries({ "SELECT mk.c": true, "INSERT mk.c": false, "INSERT mk.a": true, "SELECT mk.d": true });
        // One who may not change what others make is not offered it.
        const own = await look(who("pupil"), m); assert.deepEqual([!!row(own, "maker"), !!row(own, "root")], [true, false]);
        m.links.closeAll();
        // Given by somebody else: the server says nothing, and takes nothing.
        const g = await as("giver");
        assert.deepEqual((await save([at("g2", "SELECT")], [], g)).answer, { done: true });
        const no = await save([at("g2", "SELECT", false), at("g1", "SELECT", false)]);
        assert.ok("failed" in no.answer && /did not change SELECT on g2\. Somebody else gave that/.test(no.answer.failed.error), JSON.stringify(no.answer));
        await tries({ "SELECT g2": true, "SELECT g1": true });               // and the other half was taken back
        g.links.closeAll();
      } else {
        // Rights for more than this one database are not cut off by one on it.
        const wild = await c.links.ask<ShapePlan>("g", "shop", { what: "grants", tab: "w", wish: { who: who("wild"), rights: [at("shop", "DROP", true, "database")], groups: [] } });
        assert.match(wild.no || "", /all databases that fit sho_/);
        // An _ in a name stands for itself.
        await run("CREATE DATABASE a_b; CREATE DATABASE axb; CREATE TABLE a_b.t (id int, v int); CREATE TABLE axb.t (id int, v int)");
        c.databases.choose("g", ["shop", "a_b"]);
        const p = await c.links.ask<ShapePlan>("g", "a_b", { what: "grants", tab: "u", wish: { who: who("pupil"), rights: [at("a_b", "SELECT", true, "database")], groups: [] } });
        assert.deepEqual(await c.links.ask<ShapeAnswer>("g", "a_b", { what: "grant", tab: "u", id: p.id }), { done: true });
        await tries({ "SELECT a_b.t": true, "SELECT axb.t": false });
      }
      // One who may not give it changes nothing, and is told.
      const poor = await as("anna"), r = await save([at("g1", "UPDATE")], [], poor).catch(e => ({ answer: { failed: { error: String(e.said?.error || e.message) } } }));
      assert.ok("failed" in r.answer, JSON.stringify(r));
      await tries({ "UPDATE g1": false });
      poor.links.closeAll();
    });

    test(`${s.name}: somebody is made, changed and dropped, and signs in as that`, async () => {
      const c = s.c!, my = s.name === "MySQL", run = async (sql: string) => { const r = await c.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "acc", sql, size: 200 }); assert.equal(r.failed, undefined, `${sql}: ${JSON.stringify(r.failed)}`); return r; };
      const plan = (wish: AccountWish, by = c) => by.links.ask<AccountPlan>("g", "shop", { what: "account", tab: "acc", wish });
      const save = async (wish: AccountWish, password = "", by = c) => { const p = await plan(wish, by); assert.equal(p.no, undefined, p.no); assert.ok(!password || !JSON.stringify(p).includes(password)); return { p, a: await by.links.ask<ShapeAnswer>("g", "shop", { what: "saveAccount", tab: "acc", id: p.id, password }) }; };
      const enters = async (name: string, password: string) => { const x = connections({ engine: s.engine, port: s.at, user: name, database: pg ? "shop" : "" }), r = await x.links.connect("g", { password, remember: false }); x.links.closeAll(); return !!r.ok; };
      const base: Account = { login: true, limit: "", ...(pg ? { super: false, createdb: false, createrole: false, until: "" } : { lock: false, tls: false }) };
      const to = (name: string, more: Partial<Account> & { host?: string } = {}) => ({ ...base, ...who(name), ...more });
      // Everything that is run from here on is in the server's log, for the end.
      await run(pg ? "ALTER ROLE root SET log_statement = 'all'" : "SET GLOBAL log_output = 'TABLE'; SET GLOBAL general_log = 1");
      const P1 = `fir'st "\\p\u00e9$&`, P2 = "second-Pw-2";

      assert.deepEqual((await save({ was: null, to: to("new'b", { limit: "4" }), password: true }, P1)).a, { done: true });
      assert.deepEqual([await enters("new'b", P1), await enters("new'b", "no")], [true, false]);
      const v = await look(who("new'b"));
      assert.deepEqual(v.account, { ...base, limit: "4" });
      assert.deepEqual((await plan({ was: who("new'b"), to: to("new'b", { limit: "4" }), password: false })).sql, []);

      // Another password, no limit, and another name.
      const more = pg ? { createdb: true, until: "2099-01-01" } : {};
      const r = await save({ was: who("new'b"), to: to("newer", more), password: true }, P2);
      assert.deepEqual([r.a, r.p.sql.length], [{ done: true }, 2], JSON.stringify(r));
      assert.deepEqual([await enters("newer", P2), await enters("newer", P1), await enters("new'b", P2)], [true, false, false]);
      const w = (await look(who("newer"))).account!;
      assert.equal(w.limit, "");
      if (pg) { assert.deepEqual([w.createdb, w.until!.slice(0, 10)], [true, "2099-01-01"]); assert.deepEqual((await plan({ was: who("newer"), to: { ...w, name: "newer" }, password: false })).sql, []); }

      // Kept out, and let in again with the same password.
      assert.deepEqual((await save({ was: who("newer"), to: { ...to("newer"), ...w, ...(pg ? { login: false } : { lock: true }) }, password: false })).a, { done: true });
      assert.equal(await enters("newer", P2), false);
      assert.deepEqual((await save({ was: who("newer"), to: { ...to("newer"), ...w }, password: false })).a, { done: true });
      assert.equal(await enters("newer", P2), true);
      if (!pg) {
        assert.deepEqual((await save({ was: who("newer"), to: to("newer", { tls: true }), password: false })).a, { done: true });
        assert.equal((await look(who("newer"))).account!.tls, true);
        assert.deepEqual((await save({ was: who("newer"), to: to("newer", { host: "10.9.%" }), password: false })).a, { done: true });
        assert.equal(await enters("newer", P2), false);
        assert.deepEqual((await save({ was: { name: "newer", host: "10.9.%" }, to: to("newer"), password: false })).a, { done: true });
      }

      // A role to give to others.
      assert.deepEqual((await save({ was: null, to: { ...to("crew"), login: false, host: "" }, password: false })).a, { done: true });
      const crew = my ? who("crew") : { name: "crew" };
      assert.equal((await look(crew)).role.login, false);
      if (s.name.startsWith("MariaDB")) assert.match((await plan({ was: crew, to: { ...to("crew2"), login: false, host: "" }, password: false })).no!, /cannot rename a role/);
      else assert.deepEqual((await save({ was: crew, to: { ...to("crew2"), login: false, host: "" }, password: false })).a, { done: true });
      const last = s.name.startsWith("MariaDB") ? crew : { ...crew, name: "crew2" };
      assert.deepEqual((await save({ was: last, drop: true, heir: "" })).a, { done: true });
      await assert.rejects(() => look(last), /nobody called/);

      // Who OwlShell is connected as cannot be dropped, renamed or shut out.
      const all = await c.links.server<RoleList>("g", { what: "roles" }), self = all.roles.find(x => x.me)!, own = (await look(self)).account!;
      assert.match((await plan({ was: self, drop: true, heir: "newer" })).no!, /connected as/);
      assert.match((await plan({ was: self, to: { ...own, name: "other", host: self.host }, password: false })).no!, /connected as/);
      assert.match((await plan({ was: self, to: { ...own, name: self.name, host: self.host, ...(pg ? { login: false } : { lock: true }) }, password: false })).no!, /connected as/);

      if (pg) {
        await run("CREATE TABLE theirs (id int); ALTER TABLE theirs OWNER TO newer; GRANT SELECT ON orders TO newer");
        const p = await plan({ was: who("newer"), drop: true, heir: "" });
        assert.match(p.no!, /owns table theirs\. Choose who gets it/);
        assert.equal(p.owns!.length, 1);
        assert.deepEqual((await save({ was: who("newer"), drop: true, heir: "nil" })).a, { done: true });
        assert.equal((await run("SELECT tableowner FROM pg_tables WHERE tablename = 'theirs'")).page!.rows[0][0], "nil");
        // With something in another database, it can only be cleared there.
        await run("CREATE ROLE away; ");
        await run("CREATE DATABASE elsewhere OWNER away");
        c.databases.choose("g", ["shop", "elsewhere"]);
        const e = await c.links.ask<RunAnswer>("g", "elsewhere", { what: "run", tab: "e", sql: "CREATE TABLE x (id int); ALTER TABLE x OWNER TO away", size: 5 });
        assert.equal(e.failed, undefined);
        assert.match((await plan({ was: who("away"), drop: true, heir: "nil" })).no!, /in the database elsewhere/);
      } else {
        await run("CREATE DEFINER = 'newer'@'%' VIEW byme AS SELECT 1 AS id");
        const { p, a } = await save({ was: who("newer"), drop: true, heir: "" });
        assert.match(p.notes.join(), /The view shop\.byme was made by them/);
        assert.deepEqual(a, { done: true });
      }
      await assert.rejects(() => look(who("newer")), /nobody called/);

      // The name is taken: nothing happens, and the password is not repeated.
      const taken = await save({ was: null, to: to("anna"), password: true }, P2);
      assert.ok("failed" in taken.a && /^Nothing was changed/.test(taken.a.failed.error) && !JSON.stringify(taken.a).includes(P2), JSON.stringify(taken));
      // One who may not.
      const poor = await as("nil"), refused = await save({ was: null, to: to("sneak"), password: true }, P2, poor).catch(e => ({ a: { failed: { error: String(e.said?.error || e.message) } } }));
      assert.ok("failed" in refused.a, JSON.stringify(refused));
      poor.links.closeAll();

      const log = pg ? execFileSync("sh", ["-c", `docker logs ${idOf(s)} 2>&1`], { encoding: "utf8", maxBuffer: 1e8 }) : JSON.stringify((await run("SELECT CONVERT(argument USING utf8mb4) FROM mysql.general_log WHERE argument LIKE '%IDENTIFIED%'")).page!.rows);
      assert.match(log, pg ? /CREATE ROLE "new'b"/ : /CREATE USER/);
      assert.ok(!log.includes(P2) && !log.includes("fir'") && !log.includes("fir''st"), "the password is in the server's log");
    });
  }
});
