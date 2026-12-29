import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LAUNCH, OwlDb, codexSettings, openCodeSettings } from "../app/owldb/index.ts";
import { Refusal } from "../app/db/process.ts";
import { notReading } from "../app/db/statements.ts";
import type { Ask } from "../app/db/link.ts";
import type { AgentRan, PaneAnswer, PaneAsk } from "../app/types/ipc.ts";
import { connections } from "./helpers/databases.ts";
import { tmp } from "./helpers/tmp.ts";

const made: OwlDb[] = [];
after(() => { for (const o of made) o.stop(); });

// A pane as the window keeps one: what is typed counts, what an agent writes does not.
function bench(agents: "" | "write" | "run" = "write") {
  const c = connections({ agents, user: "secretuser", host: "127.0.0.1" });
  const pane = { sql: "", version: 0, error: null as string | null };
  const where: string[] = [], asked: Ask[] = [], ran: AgentRan[] = [];
  const now = { locked: false, open: true };
  const owl = new OwlDb({
    databases: c.databases, locked: () => now.locked, dir: path.join(tmp("owl"), "d"), ran: (_t, what) => { ran.push(what); },
    pane: async (_tab: string, what: PaneAsk): Promise<PaneAnswer> => {
      if (what.what === "show") return { ...pane };
      if (what.seen !== pane.version && (pane.sql || what.seen !== null)) return { error: "The person changed the SQL since you last saw it. Call show, then write again." };
      pane.sql = what.sql;
      return { ...pane };
    },
    links: {
      docs: async () => { throw new Error("not here"); },
      state: () => (now.open ? { open: true, since: 1, product: "PostgreSQL", version: "16.4" } : null),
      ask: async <T>(_g: string, db: string, a: Ask): Promise<T> => {
        asked.push(a); where.push(db);
        if (a.what === "schemas") return [{ name: "public", shown: true, count: 2 }, { name: "billing", shown: false, count: 1 }] as T;
        if (a.what === "objects") return (a.schema === "public" ? [{ name: "orders", kind: "table", rows: 5 }, { name: "s", kind: "sequence", rows: null }] : [{ name: "invoices", kind: "view", rows: null }]) as T;
        if (a.what === "columns") return [{ name: "id", type: "bigint", kind: "number", key: true, nullable: false }, { name: "who", type: "bigint", kind: "number", key: false, nullable: true, fk: { schema: "public", table: "customers", column: "id" } }] as T;
        if (a.what === "indexes") return [{ name: "orders_pkey", columns: "id", unique: true }] as T;
        if (a.what === "peek" && a.sql.includes("bad")) throw new Refusal({ error: 'column "bad" does not exist', detail: "42703" });
        if (a.what === "peek") return { columns: ["n"], rows: [["1"], [null]], more: false, ms: 3 } as T;
        throw new Error(a.what);
      },
    },
  });
  made.push(owl);
  const job = owl.begin("g", "shop", "Q1");
  const token = job.env.OWL_DB_TOKEN;
  const call = async (tool: string, args: object = {}) => { const r = await owl.answer({ token, tool, args }) as { text?: string; error?: string }; return r.text ?? `! ${r.error}`; };
  return { ...c, owl, job, token, call, pane, asked, where, ran, now };
}

test("it is told what there is, and never who signs in or where", async () => {
  const b = bench();
  assert.match(await b.call("info"), /PostgreSQL 16\.4\nDatabase: shop\nRead-only: no\n.*no, only write/);
  assert.equal(await b.call("tables"), "public.orders\nbilling.invoices (view)");
  const orders = await b.call("describe", { table: '"orders"' });
  assert.match(orders, /id  bigint  not null  primary key\n  who  bigint  -> public\.customers\.id\nIndexes\n  orders_pkey  \(id\)  unique/);
  assert.match(await b.call("describe", { table: "invoices" }), /! There is no table/);        // it needs its schema
  assert.match(await b.call("describe", { table: "billing.invoices" }), /^View billing\.invoices/);
  const all = [await b.call("info"), await b.call("tables"), orders, JSON.stringify(b.owl.command("claude", "claude"))].join();
  assert.ok(!/secretuser|127\.0\.0\.1/.test(all));
});

test("it writes in the pane, and never over what it has not seen", async () => {
  const b = bench();
  assert.match(await b.call("write", { sql: "SELECT 1" }), /^Written/);
  assert.equal(b.pane.sql, "SELECT 1");
  assert.match(await b.call("write", { sql: "SELECT 2" }), /^Written/);        // its own, so it knows it
  Object.assign(b.pane, { sql: "SELECT 2 -- and me", version: 1 });
  assert.match(await b.call("write", { sql: "SELECT 3" }), /! .*changed the SQL/);
  assert.equal(b.pane.sql, "SELECT 2 -- and me");
  b.pane.error = 'relation "x" does not exist';
  assert.equal(await b.call("show"), 'SELECT 2 -- and me\n\nIts last run failed: relation "x" does not exist');
  assert.match(await b.call("write", { sql: "SELECT 3" }), /^Written/);
  assert.match(await b.call("write", { sql: "  " }), /! There is no SQL/);
  assert.match(await b.call("write", { sql: 7 }), /! There is no SQL/);
});

test("it runs nothing until the settings say so, and that is asked each time", async () => {
  const b = bench("write");
  assert.match(await b.call("run", { sql: "SELECT 1" }), /! The person has not allowed/);
  assert.equal(b.asked.length, 0);
  b.databases.setAgents("g", "run");
  assert.equal(await b.call("run", { sql: "SELECT 1" }), '2 rows\n["n"]\n["1"]\n[null]');
  assert.equal(await b.call("run", { sql: "SELECT bad" }), '! column "bad" does not exist\n42703');
  assert.deepEqual(b.ran, [{ sql: "SELECT 1", rows: 2, ms: 3 }, { sql: "SELECT bad", error: 'column "bad" does not exist' }]);
  b.databases.setAgents("g", "write");
  assert.match(await b.call("run", { sql: "SELECT 1" }), /! The person has not/);
  b.databases.setAgents("g", "yes please");
  for (const tool of ["info", "tables", "show", "write", "run"]) assert.match(await b.call(tool, { sql: "x" }), /! Agents are not allowed/, tool);
  assert.throws(() => b.owl.begin("g", "shop", "Q2"), /not allowed/);
});

test("one query gives as many rows as the group says, from the next one on", async () => {
  const b = bench("run");
  const given = () => b.asked.flatMap(a => (a.what === "peek" ? [a.rows] : []));
  assert.match(await b.call("info"), /up to 100 rows/);
  await b.call("run", { sql: "SELECT 1", rows: 9999 });          // it has no say in it
  for (const agentRows of [1000, 7, "500"]) {
    b.databases.store.save({ databases: b.databases.list().map(d => ({ ...d, agentRows })) });
    await b.call("run", { sql: "SELECT 1" });
  }
  assert.deepEqual(given(), [100, 1000, 100, 100]);
  b.databases.save("g", { ...b.databases.find("g"), agentRows: 2000 });
  b.databases.setAgents("g", "run");
  assert.match(await b.call("info"), /up to 2000 rows/);
});

test("it is only in the database of its query, and is told when that changes", async () => {
  const b = bench("run");
  await b.call("tables", { database: "crm" });                 // it has no say in it
  assert.deepEqual([...new Set(b.where)], ["shop"]);
  b.owl.move("Q9", "crm");                                     // another tab's
  assert.match(await b.call("info"), /^Engine.*\nDatabase: shop\n/);
  b.owl.move("Q1", "crm");
  assert.match(await b.call("info"), /moved this query to the database "crm".*\n\nEngine.*\nDatabase: crm\n/);
  b.where.length = 0;
  assert.doesNotMatch(await b.call("run", { sql: "SELECT 1" }), /moved/);
  assert.deepEqual(b.where, ["crm"]);
});

test("nothing for a closed terminal, a wrong token, or while locked", async () => {
  const b = bench("run");
  b.now.locked = true;
  for (const tool of ["info", "tables", "show", "write", "run"]) assert.match(await b.call(tool, { sql: "SELECT 1" }), /! OwlShell is locked/);
  b.now.locked = false;
  b.now.open = false;
  assert.match(await b.call("info"), /! .*not connected/);
  for (const asked of [null, 4, {}, { token: "x", tool: "tables" }, { token: null, tool: "tables" }]) assert.ok("error" in await b.owl.answer(asked));
  assert.match(await b.call("drop_everything"), /! There is no such tool/);
  b.job.end();
  assert.match(await b.call("tables"), /! .*not beside a query any more/);
  assert.equal(b.asked.length, 0);
});

test("how it is started says nothing secret, and no agent's settings change", () => {
  const b = bench();
  const claude = b.owl.command("claude", "CLAUDE_X=1 claude"), codex = b.owl.command("codex", "codex");
  assert.ok(claude.startsWith("CLAUDE_X=1 claude --mcp-config '"));
  const file = fs.readFileSync(path.join(b.job.cwd, "owl-db.json"), "utf8");
  for (const s of [claude, codex, file]) assert.ok(!s.includes(b.token) && !s.includes(b.job.env.OWL_DB_SOCK));
  assert.throws(() => b.owl.command("gemini", "gemini"), /Only Claude Code, Codex and OpenCode/);
  const config = JSON.parse(file).mcpServers["owl-db"];
  assert.deepEqual([config.command, config.args, config.env.ELECTRON_RUN_AS_NODE], [LAUNCH.command, LAUNCH.args, LAUNCH.env.ELECTRON_RUN_AS_NODE]);
  if (process.platform === "win32") {
    // Windows runs no shell script: Electron itself, as Node, is started.
    assert.deepEqual(LAUNCH, { command: process.execPath, args: [path.resolve("app/owldb/server.js")], env: { ELECTRON_RUN_AS_NODE: "1" } });
    assert.match(codex, /-c 'mcp_servers\.owl-db\.env=\{ELECTRON_RUN_AS_NODE="1"\}'/);
    return;
  }
  // The shell hands each part on whole.
  const parts = execFileSync("sh", ["-c", `codex() { printf '%s\\n' "$@"; }; ${codex}`], { encoding: "utf8" }).split("\n");
  assert.deepEqual(parts.filter((_, i) => i % 2 === 1), codexSettings().map(c => `mcp_servers.owl-db.${c}`));
  assert.equal(parts[1], `mcp_servers.owl-db.command=${JSON.stringify(path.resolve("app/owldb/owl-db.sh"))}`);
  assert.ok((fs.statSync("app/owldb/owl-db.sh").mode & 0o100) !== 0, "it can be started");
});

test("OpenCode gets the tools from its environment, and a server of its own", () => {
  const b = bench(), { env, end } = b.owl.begin("g", "shop", "Q2", "opencode"), said = env.OPENCODE_CONFIG_CONTENT;
  assert.equal(said, openCodeSettings());
  assert.ok(!said.includes(env.OWL_DB_TOKEN) && !said.includes(env.OWL_DB_SOCK));
  const { mcp, permissions } = JSON.parse(said), server = mcp.servers["owl-db"];
  assert.deepEqual([server.type, server.command, server.codemode, server.environment.OWL_DB_TOKEN], ["local", [LAUNCH.command, ...LAUNCH.args], false, "{env:OWL_DB_TOKEN}"]);
  assert.deepEqual(permissions, [{ action: "owl-db_*", resource: "*", effect: "allow" }]);
  end();
  assert.ok(!("OPENCODE_CONFIG_CONTENT" in b.job.env), "not for the others");
  assert.equal(b.owl.command("opencode", "oc --auto"), "oc --auto --standalone");
  assert.equal(b.owl.command("opencode", "opencode --standalone"), "opencode --standalone");
  assert.throws(() => b.owl.command("opencode", "opencode --server=http://x"), /Take --server out/);
});

test("the server an agent starts, spoken to as an agent does", async () => {
  const b = bench();
  const p = spawn(LAUNCH.command, LAUNCH.args, { env: { PATH: process.env.PATH, ...b.job.env, ...LAUNCH.env }, stdio: ["pipe", "pipe", "inherit"] });
  const got: Record<string, { result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean; instructions?: string }; error?: { code: number } }> = {};
  let text = "";
  p.stdout.on("data", (d: Buffer) => { text += d; for (let i; (i = text.indexOf("\n")) >= 0; text = text.slice(i + 1)) { const m = JSON.parse(text.slice(0, i)); got[m.id] = m; } });
  const say = (m: object) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  say({ method: "notifications/initialized" });
  say({ id: 2, method: "tools/list" });
  say({ id: 3, method: "tools/call", params: { name: "tables", arguments: {} } });
  say({ id: 4, method: "tools/call", params: { name: "run", arguments: { sql: "SELECT 1" } } });
  say({ id: 5, method: "resources/list" });
  p.stdin.write("oops\n");
  for (let i = 0; Object.keys(got).length < 6 && i < 200; i++) await new Promise(ok => setTimeout(ok, 20));
  assert.match(got[1].result!.instructions!, /put the SQL in the pane with write/);
  assert.deepEqual(got[2].result!.tools!.map(t => t.name), ["info", "tables", "describe", "show", "write", "run"]);
  assert.match(got[3].result!.content![0].text, /public\.orders/);
  assert.equal(got[4].result!.isError, true);
  assert.equal(got[5].error!.code, -32601);
  const gone = new Promise(ok => p.once("exit", ok));
  p.stdin.end();
  await gone;
});

test("what begins like a query and is not one that reads", () => {
  for (const sql of ["SELECT 1", " /* a */ with x as (select 1) select * from x;", "SHOW TABLES", "EXPLAIN SELECT 1", "TABLE a", "VALUES (1)"]) assert.equal(notReading(sql, "mariadb"), null, sql);
  for (const sql of ["", "SELECT 1; SELECT 2", "DELETE FROM a", "CALL p()", "DO 1", "SET x = 1", "BEGIN", "SELECT 1 INTO DUMPFILE 'x'"]) assert.ok(notReading(sql, "mariadb"), sql);
});
