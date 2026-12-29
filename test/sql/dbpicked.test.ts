import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MOST, Picked, readFile, withBytes } from "../../app/db/picked.ts";
import { insertSql, mariadb, postgres, updateSql } from "../../app/db/sql.ts";
import type { DbColumn, DbFile, TableChanges } from "../../app/types/db.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owlshell-picked-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (name: string, data: Buffer | string): string => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f; };
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(5000, 7)]);
const changes = (set: Record<string, string | DbFile | null>, added: TableChanges["added"] = []): TableChanges => ({ schema: "public", table: "t", gone: [], changed: [{ key: ["1"], was: {}, full: {}, set }], added });

test("a file has a number and what to show of it, and the window is not told where it is", () => {
  const p = new Picked(), f = p.add(put("cat.png", PNG));
  assert.deepEqual(f, { file: 1, name: "cat.png", bytes: 5008, head: PNG.subarray(0, 16).toString("hex") });
  assert.ok(!JSON.stringify(f).includes(dir));
  assert.deepEqual(Buffer.from(p.bytes(1, true).data, "base64"), PNG);
  assert.equal(Buffer.from(p.bytes(1, false).data, "base64").length, 4096);
  assert.equal(p.add(put("none", "")).head, "");
  assert.throws(() => p.add(dir), /not a file/);
  assert.throws(() => p.bytes(9, true), /Choose it again/);
  const big = path.join(dir, "big"); fs.writeFileSync(big, ""); fs.truncateSync(big, MOST + 1);
  assert.throws(() => p.add(big), /16\.0 MB/);
});
test("one that changed since is not saved", () => {
  const p = new Picked(), file = put("a.bin", "one"), f = p.add(file), where = p.in(changes({ b: f }))[f.file];
  assert.equal(readFile(where).toString(), "one");
  fs.writeFileSync(file, "two"); fs.utimesSync(file, 1, 1);
  assert.throws(() => readFile(where), /"a.bin" was changed or removed/);
  fs.rmSync(file);
  assert.throws(() => withBytes(changes({ b: f }), p.in(changes({ b: f })), null), /changed or removed/);
});
test("only a file that main knows is read, and only what the server can take", () => {
  const p = new Picked(), f = p.add(put("b.png", PNG)), made = { ...f, file: 77 };
  assert.throws(() => p.in(changes({ b: made })), /not known/);
  assert.throws(() => withBytes(changes({ b: made }), {}, null), /not known/);
  assert.throws(() => withBytes(changes({ b: f }), p.in(changes({ b: f })), 6000), /max_allowed_packet/);
  const both = changes({ b: f, v: "x", n: null }, [{ b: f }]), got = withBytes(both, p.in(both), 1 << 20);
  assert.deepEqual([got.changed[0].set.v, got.changed[0].set.n], ["x", null]);
  assert.equal(got.changed[0].set.b, got.added[0].b);                          // read once
});
test("the SQL has the bytes apart, and names the file", () => {
  const col = (name: string, kind: DbColumn["kind"], key = false): DbColumn => ({ name, type: kind, kind, key });
  const columns = [col("id", "number", true), col("b", "binary"), col("v", "text")], b = { name: "a*/ DROP.png", data: PNG };
  const u = updateSql(postgres, { schema: "public", table: "t" }, columns, { key: ["1"], set: { b, v: "x" } });
  assert.deepEqual([u.sql, u.params], ['UPDATE "public"."t" SET "b" = $1, "v" = $2 WHERE "id" = $3', [PNG, "x", "1"]]);
  assert.equal(u.shown, `UPDATE "public"."t" SET "b" = /* a_ DROP.png, 5,008 bytes */, "v" = 'x' WHERE "id" = 1;`);
  assert.deepEqual(insertSql(mariadb, { schema: "s", table: "t" }, columns, { b }).params, [PNG]);
  assert.throws(() => updateSql(postgres, { schema: "public", table: "t" }, columns, { key: ["1"], set: { v: b } }), /not binary/);
  assert.throws(() => updateSql(postgres, { schema: "public", table: "t" }, columns, { key: ["1"], set: { b: "typed" } }), /cannot be typed/);
});
