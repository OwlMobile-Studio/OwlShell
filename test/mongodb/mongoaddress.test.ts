import { test } from "node:test";
import assert from "node:assert/strict";
import { readAddress, type Address } from "../../app/renderer/src/features/mongodb/mongoaddress.ts";

const read = (s: string): Address => { const a = readAddress(s); assert.ok(!("error" in a), JSON.stringify(a)); return a; };
const no = (s: string): string => { const a = readAddress(s); return "error" in a ? a.error : assert.fail(JSON.stringify(a)); };

test("an address becomes the fields of the form, and its password is apart", () => {
  const a = read(" mongodb://anna:p%40ss%3A%2F@db.example.com:27018/shop?authSource=admin&tls=true ");
  assert.deepEqual(a, { fields: { host: "db.example.com", port: "27018", user: "anna", database: "shop", authDb: "", tls: "verify", cluster: "" }, password: "p@ss:/", left: [] });
  assert.deepEqual(read("mongodb://localhost").fields, { host: "localhost", port: "", user: "", database: "", authDb: "", cluster: "" });
  assert.deepEqual(read("mongodb://[::1]:27017/?ssl=false").fields, { host: "::1", port: "27017", user: "", database: "", authDb: "", tls: "off", cluster: "" });
});

test("its own database holds the user, unless it says another", () => {
  assert.equal(read("mongodb://a:b@h/shop").fields.authDb, "shop");
  assert.equal(read("mongodb://a:b@h/").fields.authDb, "");
  assert.equal(read("mongodb://a:b@h/shop?authSource=people").fields.authDb, "people");
  assert.equal(read("mongodb://h/shop").fields.authDb, "", "nobody signs in");
});

test("what is not used is named, and what makes no difference is not", () => {
  assert.deepEqual(read("mongodb://h/?replicaSet=rs&retryWrites=true&w=majority&appName=x&directConnection=true&tlsInsecure=true").left, ["w", "tlsInsecure"]);
  assert.deepEqual(read("mongodb://a:b@h/?authMechanism=SCRAM-SHA-256").left, []);
  assert.deepEqual(read("mongodb://a:b@h/?authMechanism=MONGODB-X509").left, ["authMechanism"]);
});

test("what cannot be done yet is said", () => {
  assert.match(no("mongodb+srv://a,b/"), /one name/);
  assert.match(no("mongodb+srv://a.example.net:27017/"), /no port/);
  assert.match(no("mongodb://a,,b/"), /no host/);
  assert.match(no("mongodb://%2Ftmp%2Fmongodb-27017.sock/"), /no host/);
  assert.match(no("mongodb://a:100%@h/"), /%25/);
  for (const s of ["", "postgres://h/x", "localhost:27017", "mongodb://", "mongodb://h:port/"]) no(s);
});

test("several servers, a set by its name and +srv are a cluster", () => {
  const some = (t: string) => { const { host, port, cluster, authDb } = read(t).fields; return [cluster, host, port, authDb]; };
  assert.deepEqual(some("mongodb://u:p@a:27017,b,[::1]:3/shop"), ["set", "a:27017, b, [::1]:3", "", "shop"]);
  assert.deepEqual(some("mongodb://a:5/?replicaSet=rs"), ["set", "a:5", "", ""]);
  assert.deepEqual(some("mongodb://a:5/?replicaSet=rs&directConnection=true"), ["", "a", "5", ""]);
  assert.deepEqual(some("mongodb+srv://u:p%40@c0.example.net/shop?retryWrites=true"), ["srv", "c0.example.net", "", ""], "DNS says where the user is");
  assert.equal(read("mongodb+srv://u:p%40@c0.example.net/").password, "p@");
});
