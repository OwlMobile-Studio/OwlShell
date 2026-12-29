// What the SQL editor suggests, against real servers: that the functions are
// there, that names get quotes where they have to, and that what it writes runs.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { quoteName, suggest, type Names } from "../../app/renderer/src/features/database/sqlsuggest.ts";
import { functions } from "../../app/renderer/src/features/database/sqlwords.ts";
import type { Ask } from "../../app/db/link.ts";
import type { DbColumn, DbObject, DbSchema, RunAnswer } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
interface Server { product: SqlProduct; engine: SqlEngine; port: number; env: string[]; c?: ReturnType<typeof connections> }
const SERVERS: Server[] = [
  { product: "PostgreSQL", engine: "postgres", port: 5432, env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"] },
  ...(["MariaDB", "MySQL"] as const).map((product): Server => { const p = product.toUpperCase(); return { product, engine: "mariadb", port: 3306, env: [`${p}_ROOT_PASSWORD=root`, `${p}_USER=shop`, `${p}_PASSWORD=pw`, `${p}_DATABASE=shop`] }; }),
];
const nameOf = (s: Server) => `owlshell-suggest-${s.product.toLowerCase()}-${process.pid}`;
const ask = <T>(s: Server, a: Ask) => s.c!.links.ask<T>("g", "shop", a);
const run = (s: Server, sql: string) => ask<RunAnswer>(s, { what: "run", tab: "w", sql, size: 1000 });
const good = async (s: Server, sql: string) => { const r = await run(s, sql); assert.equal(r.failed, undefined, `${s.product}: ${JSON.stringify(r.failed)}\n${sql}`); return r.page?.rows || []; };

describe("suggestions on real servers", { skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    for (const s of SERVERS) docker("run", "-d", "--rm", "--name", nameOf(s), ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, IMAGES[s.product]);
    await Promise.all(SERVERS.map(async s => {
      s.c = connections({ engine: s.engine, port: Number(docker("port", nameOf(s)).split("\n")[0].split(":").pop()) });
      for (const end = Date.now() + 90000; ; await new Promise(r => setTimeout(r, 300))) {
        if ((await s.c.links.connect("g", { password: "pw", remember: false })).ok) break;
        if (Date.now() > end) throw new Error(`waited too long for ${s.product}`);
      }
    }));
  });
  after(() => { for (const s of SERVERS) { s.c?.links.closeAll(); try { docker("rm", "-f", "-v", nameOf(s)); } catch { /* gone already */ } } });

  for (const s of SERVERS) {
    const pg = s.engine === "postgres";
    test(`${s.product}: every function is there`, async () => {
      const missing: string[] = [];
      if (pg) {
        const have = new Set((await good(s, "SELECT string_agg(DISTINCT proname, ' ') FROM pg_proc")).flatMap(r => String((r[0] as { cut?: string })?.cut ?? r[0]).split(" ")));
        const all = have.size > 500 ? have : null;      // it can come cut, and is asked for one by one then
        for (const f of functions(s.engine)) if (!/^(coalesce|nullif|greatest|least|extract|trim)$/.test(f.name) && !(all ? all.has(f.name) : (await good(s, `SELECT 1 FROM pg_proc WHERE proname = '${f.name}'`)).length)) missing.push(f.name);
      } else for (const f of functions(s.engine)) { const r = await run(s, `SELECT ${f.name}()`); if (/does not exist/i.test(r.failed?.error || "")) missing.push(f.name); }
      assert.deepEqual(missing, []);
    });
    test(`${s.product}: a name gets its quotes where it needs them`, async () => {
      const q = (n: string) => quoteName(n, s.engine), odd = ["order", "user", "rank", "offset", "system", "returning", "Mixed", "with space", "name", "status", "date", "value", 'qu"ote', "ti`ck", "é", "$x", "1st"];
      for (const n of odd) await good(s, `CREATE TABLE ${q(`t_${n}`)} (${q(n)} int); SELECT ${q(n)} FROM ${q(`t_${n}`)}; DROP TABLE ${q(`t_${n}`)}`);
      if (pg) assert.deepEqual((await good(s, "SELECT word FROM pg_get_keywords() WHERE catcode IN ('R', 'T')")).map(r => String(r[0])).filter(w => q(w) === w), []);
      if (s.product === "MySQL") assert.deepEqual((await good(s, "SELECT LOWER(word) FROM information_schema.keywords WHERE reserved = 1")).map(r => String(r[0])).filter(w => q(w) === w), []);
    });
    test(`${s.product}: what it writes runs`, async () => {
      await good(s, `CREATE TABLE customers (id int PRIMARY KEY, name varchar(20)); CREATE TABLE orders (id int PRIMARY KEY, customer_id int, ${pg ? '"order"' : "`order`"} int, FOREIGN KEY (customer_id) REFERENCES customers (id)); INSERT INTO customers VALUES (1, 'Ann'); INSERT INTO orders VALUES (5, 1, 9)`);
      const schemas = await ask<DbSchema[]>(s, { what: "schemas" }), columns: Record<string, DbColumn[]> = {}, tables: Names["tables"] = [];
      for (const c of schemas) for (const o of await ask<DbObject[]>(s, { what: "objects", schema: c.name })) if (o.kind !== "sequence") {
        tables.push({ schema: c.name, name: o.name, kind: o.kind, shown: c.shown });
        columns[`${c.name}.${o.name}`] = await ask<DbColumn[]>(s, { what: "columns", schema: c.name, table: o.name });
      }
      const names: Names = { tables, schemas: schemas.map(c => c.name), columns: (a, b) => columns[`${a}.${b}`] || null };
      // Typed, with the first suggestion taken at each ~. What is selected comes last, when its tables are known.
      const type = (text: string, rest = "") => {
        let sql = "";
        for (const [i, part] of text.split("~").entries()) {
          if (i) { const x = suggest(sql + rest, sql.length, s.engine, names, false); assert.ok(x, `nothing for: ${sql}`); sql = sql.slice(0, x.from) + x.list[0].insert; }
          sql += part;
        }
        return sql;
      };
      const from = type("SELECT 1 FR~ ord~ o JO~ ~ c ON ~ WH~ o.cust~ = 1 AND COAL~").slice("SELECT 1".length).replace(/COALESCE\(\)$/i, "COALESCE(o.id, 0) = 5");
      const whole = type("SEL~ c.na~, ord~", from) + from;
      assert.deepEqual(await good(s, whole), [["Ann", "9"]], whole);
    });
  }
});
