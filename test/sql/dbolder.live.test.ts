// A MariaDB from before it had the type uuid, which came with 10.7. A file of its
// own, as the tables of the other live tests need that type.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { connections } from "../helpers/databases.ts";
import { IMAGES } from "../helpers/images.ts";
import { tmp } from "../helpers/tmp.ts";
import { Copier, type Side } from "../../app/db/copy.ts";
import { Importer } from "../../app/db/import.ts";
import type { RunAnswer } from "../../app/types/db.ts";
import type { SqlEngine } from "../../app/types/settings.ts";
import type { SqlProduct } from "../../app/types/ipc.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
interface Server { product: SqlProduct; engine: SqlEngine; image: string; port: number; env: string[]; schema: string; c?: ReturnType<typeof connections> }
const PG: Server = { product: "PostgreSQL", engine: "postgres", image: IMAGES.PostgreSQL, port: 5432, schema: "public", env: ["POSTGRES_USER=shop", "POSTGRES_PASSWORD=pw"] };
const OLD: Server = { product: "MariaDB", engine: "mariadb", image: "mariadb:10.6@sha256:75079c0fb96894284d00d035bc4bef94234814f6f6c28b79877bc69d3285d760", port: 3306, schema: "shop", env: ["MARIADB_RANDOM_ROOT_PASSWORD=1", "MARIADB_USER=shop", "MARIADB_PASSWORD=pw", "MARIADB_DATABASE=shop"] };
const nameOf = (s: Server) => `owlshell-older-${s.product.toLowerCase()}-${process.pid}`;
const side = (s: Server): Side => ({ at: { group: s.product, database: "shop", schema: s.schema }, product: s.product, readOnly: false, ask: a => s.c!.links.ask("g", "shop", a) });
const run = async (s: Server, sql: string) => { const r = await s.c!.links.ask<RunAnswer>("g", "shop", { what: "run", tab: "w", sql, size: 1000 }); assert.equal(r.failed, undefined, JSON.stringify(r.failed)); return r.page?.rows; };
const A = "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11", B = "b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11";

describe("a MariaDB without the type uuid", { skip: !process.env.OWL_DOCKER }, () => {
  before(async () => {
    for (const s of [PG, OLD]) docker("run", "-d", "--rm", "--name", nameOf(s), ...s.env.flatMap(e => ["-e", e]), "-p", `127.0.0.1:0:${s.port}`, s.image);
    await Promise.all([PG, OLD].map(async s => {
      s.c = connections({ engine: s.engine, port: Number(docker("port", nameOf(s)).split("\n")[0].split(":").pop()) });
      for (const end = Date.now() + 60000; !(await s.c.links.connect("g", { password: "pw", remember: false })).ok; await new Promise(r => setTimeout(r, 300))) if (Date.now() > end) throw new Error(`waited too long for ${s.product}`);
    }));
  });
  after(() => { for (const s of [PG, OLD]) { s.c?.links.closeAll(); try { docker("rm", "-f", "-v", nameOf(s)); } catch { /* never started */ } } });

  test("a copy from PostgreSQL has them as varchar(36), in keys and links too", async () => {
    await run(PG, `CREATE TABLE people (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tag uuid UNIQUE, ip inet, doc jsonb); CREATE TABLE bills (id bigint PRIMARY KEY, person uuid NOT NULL REFERENCES people (id));
      INSERT INTO people VALUES ('${A}', '${B}', '10.0.0.1', '{"a": 1}'), ('${B}', NULL, NULL, NULL); INSERT INTO bills VALUES (1, '${A}')`);
    const c = new Copier(), plan = await c.plan("j", side(PG), side(OLD), { from: side(PG).at, to: side(OLD).at, tables: ["people", "bills"].map(n => ({ from: n, to: n })), what: "both", there: "stop", fresh: false });
    assert.match(plan.tables.flatMap(t => t.say).join(), /id: becomes varchar\(36\), as this version of MariaDB has no type uuid\./);
    const r = await c.run("j", plan.id, [], () => {});
    assert.ok("done" in r && r.done.rows === 3, JSON.stringify(r));
    assert.deepEqual(await run(OLD, "SELECT p.id, p.tag FROM people p JOIN bills b ON b.person = p.id"), [[A, B]]);
    assert.deepEqual(await run(OLD, "SELECT DISTINCT column_type FROM information_schema.columns WHERE table_schema = 'shop' AND column_name IN ('tag', 'person') OR (table_name = 'people' AND column_name = 'id')"), [["varchar(36)"]]);
  });
  test("a file with them makes a new table", async () => {
    const x = new Importer(), file = path.join(tmp("owl-import-"), "keys.csv");
    fs.writeFileSync(file, `id,v\n${A},1\n${B},2\n`);
    await x.choose("i", file);
    const plan = await x.plan("i", side(OLD), { to: side(OLD).at, table: null, fresh: { columns: null, key: "guess" }, separator: null, nil: null, names: null, encoding: null, map: null, there: "stop", bad: "stop" });
    assert.deepEqual([plan.no, plan.fresh!.columns[0].type, plan.fresh!.key], [undefined, "varchar(36)", 0]);
    assert.deepEqual(await x.run("i", plan.id, () => {}), { done: { rows: 2 } });
  });
});
