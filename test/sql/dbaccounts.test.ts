import { test } from "node:test";
import assert from "node:assert/strict";
import { Accounts, literal, nativeHash, scram } from "../../app/db/accounts.ts";
import type { AccountWish } from "../../app/types/db.ts";
import type { Link } from "../../app/db/link.ts";

test("a password as PostgreSQL and MariaDB keep it", () => {
  // The one of RFC 7677, whose signatures are known.
  const s = scram("pencil", Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64"), 4096);
  assert.equal(s, "SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=");
  assert.notEqual(scram("pencil"), scram("pencil"));
  const salt = Buffer.alloc(16, 1);
  assert.equal(scram("\u2168 a\u00a0b\u00ad", salt), scram("IX a b", salt));
  assert.equal(nativeHash("password"), "*2470C0C06DEE42FD1618BB99005ADCA2EC9D1E19");
});
test("a password that is written out cannot get out of its quotes", () => {
  assert.equal(literal("a'b\\", true), "'a''b\\\\'");
  assert.equal(literal("a'b\\", false), "'a''b\\'");
});

const NEW: AccountWish = { was: null, to: { name: 'an"na', login: true, limit: "", until: "" }, password: true };
function server(change: (sql: string) => void = () => {}) {
  const sent: string[] = [], link = { product: "PostgreSQL", version: "18.1", finalEach: false, begin: async () => {}, commit: async () => {}, rollback: async () => {}, close() {}, change: async (sql: string) => { sent.push(sql); change(sql); return 0; } } as unknown as Link;
  return { sent, link, a: new Accounts(async () => link) };
}
test("the password is in nothing that is shown, and only comes when it runs", async () => {
  const { a, link, sent } = server(), p = await a.review(link, "t", NEW);
  assert.match(p.sql[0], /^CREATE ROLE "an""na" LOGIN PASSWORD '\u2022+'$/);
  await assert.rejects(() => a.apply("t", p.id, ""), /not a password/);
  await assert.rejects(() => a.apply("t", p.id + 1, "s3cret"), /not what was shown/);
  // A $ is not taken for something else.
  assert.deepEqual(await a.apply("t", p.id, "s3cret$&"), { done: true });
  assert.match(sent[0], /^CREATE ROLE "an""na" LOGIN PASSWORD 'SCRAM-SHA-256\$4096:[^']+'$/);
  assert.ok(!sent[0].includes("s3cret") && !JSON.stringify([...a.plans]).includes("s3cret"));
  await assert.rejects(() => a.apply("t", p.id, "s3cret$&"), /not what was shown/);
});
test("nor in what the server says went wrong", async () => {
  const { a, link } = server(sql => { throw Object.assign(new Error(`near "${sql}" for s3cret`), { code: "42601", severity: "ERROR" }); }), p = await a.review(link, "t", NEW), r = await a.apply("t", p.id, "s3cret");
  assert.ok(!/SCRAM|s3cret/.test(JSON.stringify(r)) && /near/.test(JSON.stringify(r)), JSON.stringify(r));
});
test("what cannot be is said before", async () => {
  const { a, link } = server(), no = async (to: object) => (await a.review(link, "t", { ...NEW, to: { ...NEW.to, ...to } } as AccountWish)).no || "";
  assert.match(await no({ name: " " }), /name/);
  assert.match(await no({ name: "\u00e9".repeat(32) }), /too long/);
  assert.match(await no({ limit: "3; DROP" }), /whole number/);
  assert.match(await no({ until: "2027-01-01' SUPERUSER" }), /Write the date/);
  assert.equal(await no({ until: "2027-12-31", limit: "3" }), "");
});
