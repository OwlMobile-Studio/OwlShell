import { test } from "node:test";
import assert from "node:assert/strict";
import { suggestMongoSql } from "../../app/renderer/src/features/mongodb/mongosqlsuggest.ts";
import { translate } from "../../app/db/mongosql.ts";
import { Mistyped } from "../../app/db/mongofind.ts";
import type { KnownField } from "../../app/renderer/src/features/mongodb/mongosuggest.ts";

const f = (path: string, t = "string"): KnownField => ({ path: path.split("/"), types: [t], values: [] });
const FIELDS: Record<string, KnownField[]> = { users: [f("_id", "objectId"), f("name"), f("createdAt", "date"), f("address", "object"), f("address/city"), f("address/zip code"), f("first name"), f("order", "int"), f("a.b"), f("$x")], "fs.files": [f("length", "long")] };
const LIST = [{ name: "users", kind: "collection" }, { name: "fs.files", kind: "collection" }, { name: "my orders", kind: "collection" }, { name: "paid", kind: "view" }];
const at = (s: string, asked = true) => { const i = s.indexOf("|"), sql = s.replace("|", ""); return { sql, r: suggestMongoSql(sql, i, LIST, c => FIELDS[c] || [], asked) }; };
const labels = (s: string, asked?: boolean) => at(s, asked).r?.list.map(x => x.label) || [];
const take = (s: string, label: string) => {
  const { sql, r } = at(s), x = r?.list.find(y => y.label === label);
  assert.ok(r && x, `${label} is not in ${JSON.stringify(r?.list.map(y => y.label))} for ${s}`);
  const caret = r.from + x.insert.length - (x.back || 0), out = sql.slice(0, r.from) + x.insert + sql.slice(r.to);
  return `${out.slice(0, caret)}|${out.slice(caret)}`;
};

test("collections after FROM, with quotes where they are needed", () => {
  assert.deepEqual(labels("select * from |").sort(), ["fs.files", "my orders", "paid", "users"]);
  assert.equal(take("select * from us|", "users"), "select * from users|");
  assert.equal(take("select * from fs|", "fs.files"), "select * from fs.files|");
  assert.equal(take("select * from fs.fi|", "fs.files"), "select * from fs.files|");
  assert.equal(take("select * from my|", "my orders"), "select * from `my orders`|");
  assert.equal(take("select * from `my|", "my orders"), "select * from `my orders`|");
});

test("fields, nested ones by their path", () => {
  assert.equal(take("select na| from users", "name"), "select name| from users");
  assert.equal(take("select * from users where cre|", "createdAt"), "select * from users where createdAt|");
  assert.equal(take("select * from users where address.ci|", "address.city"), "select * from users where address.city|");
  assert.equal(take("select * from users where address.| = 1", "address.city"), "select * from users where address.city| = 1");
  assert.equal(take("select * from users where ci|", "address.city"), "select * from users where address.city|");
  assert.equal(take("select u.address.ci| from users u", "address.city"), "select u.address.city| from users u");
  assert.equal(take("select * from users where zip|", "address.zip code"), "select * from users where `address.zip code`|");
  assert.equal(take("select * from users order by ord|", "order"), "select * from users order by `order`|");
  assert.equal(take("select * from users where `fir|", "first name"), "select * from users where `first name`|");
  assert.deepEqual(labels("select len| from fs.files"), ["length"]);
  assert.ok(!labels("select | from users").some(l => l === "a.b" || l === "$x"));
});

test("only the words that work here", () => {
  assert.deepEqual(labels("sel|"), ["select"].map(w => labels("sel|").find(l => l.toLowerCase() === w)!));
  const all = ["|", "select | from users", "select * from users |", "select * from users where | ", "select * from users where name |", "select * from users where name = 'x' |"].flatMap(s => labels(s));
  for (const no of ["JOIN", "INNER JOIN", "UNION", "INSERT INTO", "CASE", "DISTINCT", "now", "upper"]) assert.ok(!all.some(l => l.toUpperCase() === no.toUpperCase()), no);
  for (const yes of ["COUNT", "WHERE", "GROUP BY", "ORDER BY", "LIMIT", "AND"]) assert.ok(all.some(l => l.toUpperCase() === yes), yes);
});

test("the types that need a word of their own, where a value goes", () => {
  assert.equal(take("select * from users where _id = Obj|", "ObjectId('')"), "select * from users where _id = ObjectId('|')");
  assert.ok(labels("select * from users where createdAt > |").includes("ISODate('')"));
  assert.ok(labels("select * from users where createdAt between |").includes("ISODate('')"));
  assert.ok(!labels("select * from users where name = 'x' and |").includes("ISODate('')"));
  assert.ok(!labels("select | from users").includes("ISODate('')"));
  for (const s of ["select * from users where a = ''|", "select * from users where a = 'x' |", "select * from users where a = 5 |"]) assert.ok(!labels(s).includes("ISODate('')"), s);
});

test("nothing inside a text or a comment, and any place in it is read without an error", () => {
  for (const s of ["select * from users where name = 'na|", "select * from users where name = 'na|'", "select * from users -- na|", "select /* na|"]) assert.deepEqual(labels(s), [], s);
  const s = "select u.name, `first name` as x from users u where u.address.city like 'x''%' and _id = ObjectId('5') /* c */ order by name -- d\n limit 5";
  for (let i = 0; i <= s.length; i++) for (const t of [s.slice(0, i), s]) { const r = suggestMongoSql(t, i, LIST, c => FIELDS[c] || [], true); if (r) assert.ok(r.from <= i && r.to >= i && r.to <= t.length && r.list.length > 0, `${t} at ${i}`); }
});

test("what is put in is what the translation takes", () => {
  for (const k of FIELDS.users!) {
    const label = k.path.join("."), x = at("select | from users").r?.list.find(l => l.label === label);
    if (x) try { assert.match(translate(`select ${x.insert} from users`).fields, new RegExp(k.path.join("\\."))); } catch (e) { assert.fail(`${label}: ${e instanceof Mistyped ? e.message : e}`); }
  }
});
