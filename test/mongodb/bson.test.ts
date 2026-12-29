import { test } from "node:test";
import assert from "node:assert/strict";
import { BSON } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "../../app/db/bson.ts";
import { readValue, Unread, writeValue } from "../../app/db/mongosh.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const same = (b: Uint8Array) => assert.equal(hex(writeDoc(readDoc(b))), hex(b));
const B = BSON;
const every = new Map<string, unknown>([
  ["b", 1], ["10", new B.Double(5)], ["2", new B.Int32(5)], ["a.b", "dot"], ["$x", null], ["__proto__", true], ["", "no name"],
  ["long", B.Long.fromString("9223372036854775807")], ["dec", B.Decimal128.fromString("1.10")], ["inf", B.Decimal128.fromString("-Infinity")],
  ["nan", NaN], ["neg", new B.Double(-0)], ["tiny", 5e-324], ["huge", new B.Double(1e300)], ["id", new B.ObjectId("65a1b2c3d4e5f60718293a4b")],
  ["at", new Date(-1)], ["re", new B.BSONRegExp("a/b", "ix")], ["re2", /a\/b/i], ["bin", new B.Binary(Buffer.from("hi"), 0)], ["old", new B.Binary(Buffer.from("hi"), 2)],
  ["uuid", new B.UUID("00112233-4455-6677-8899-aabbccddeeff")], ["ts", new B.Timestamp({ t: 4294967295, i: 7 })], ["min", new B.MinKey()], ["max", new B.MaxKey()],
  ["sym", new B.BSONSymbol("s")], ["code", new B.Code("x")], ["scoped", new B.Code("x", { y: 1 })], ["list", [1, [new B.Double(2)], {}]], ["text", "é\u2028\"\\\n\0😀"],
]);
const bytes = B.serialize(every);

test("a document with every type comes back byte for byte, in its order", () => {
  same(bytes);
  assert.deepEqual(readDoc(bytes).map(f => f.name), [...every.keys()]);
  const [, ten, two] = readDoc(bytes);
  assert.deepEqual([ten!.value, two!.value], [{ t: "double", v: 5 }, { t: "int", v: 5 }]);
});

test("what no driver would make is kept too", () => {
  const field = (type: number, name: string, value: string) => { const body = `${type.toString(16).padStart(2, "0")}${Buffer.from(name).toString("hex")}00${value}00`, n = Buffer.alloc(4); n.writeInt32LE(body.length / 2 + 4); return Buffer.concat([n, Buffer.from(body, "hex")]); };
  same(field(1, "n", "010000000000f87f"));                                 // another NaN
  same(field(2, "s", "02000000ff00"));                                     // not UTF-8
  same(field(4, "l", "0c0000001035000100000000".padEnd(24, "0")));         // a list whose first is called 5
  same(field(12, "p", "02000000610065a1b2c3d4e5f60718293a4b"));
  same(field(6, "u", ""));
});

test("bytes that are cut or wrong are refused, and never read past their end", () => {
  for (let n = 0; n < bytes.length; n++) assert.throws(() => readDoc(bytes.subarray(0, n)), /cannot be read/);
  for (let i = 0; i < bytes.length; i++) for (const v of [0, 1, 127, 255]) {
    const b = Uint8Array.from(bytes); b[i] = v;
    let doc: Field[];
    try { doc = readDoc(b); } catch (err) { assert.match(String(err), /cannot be read/, `byte ${i}`); continue; }
    assert.equal(hex(writeDoc(doc)), hex(b), `byte ${i} as ${v}`);
  }
  assert.throws(() => writeDoc([{ name: "a\0b", value: { t: "null" } }]), /zero/);
});

test("written as mongosh has it and read again, each value has its type and its bytes", () => {
  for (const f of readDoc(bytes)) for (const lines of [false, true]) {
    const text = writeValue(f.value, lines);
    assert.equal(hex(writeDoc([{ name: "x", value: readValue(text) }])), hex(writeDoc([{ name: "x", value: f.value }])), text);
  }
  const all = writeValue({ t: "object", v: readDoc(bytes) }, true), back = readValue(all);
  assert.ok(back.t === "object");
  assert.equal(hex(writeDoc(back.v)), hex(bytes));
  assert.equal(writeValue(readValue("{a:5,b:5.0,c:{},d:[1,2],'e f':NumberLong(5)}")), '{ a: 5, b: Double(5), c: {}, d: [1, 2], "e f": NumberLong("5") }');
});

test("thousands of made-up documents, both ways", () => {
  let seed = 7;
  const r = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const text = () => Array.from({ length: r(6) }, () => ["a", "$", ".", "\"", "\\", "\n", "é", "😀", "/", "7", " ", "\u0085"][r(12)]).join("");
  const some = (d: number): Bson => {
    switch (r(d > 4 ? 14 : 16)) {
      case 0: return { t: "int", v: (r(32768) - 16384) * 65536 + r(32768) };
      case 1: return { t: "double", v: [0, -0, 0.1, 1e21, -5, 1e-7, Infinity, NaN, r(1000) / 8][r(9)]! };
      case 2: case 3: return { t: "string", v: text() };
      case 4: return { t: "long", v: String(BigInt(r(32768)) * BigInt(r(32768)) * 1000003n - 5n) };
      case 5: return { t: "date", v: String((r(32768) - 16384) * 526000123) };
      case 6: return { t: "bool", v: r(2) === 1 };
      case 7: return { t: (["null", "undefined", "minKey", "maxKey"] as const)[r(4)]! };
      case 8: return { t: "binary", sub: [0, 2, 4, 5, 128][r(5)]!, v: Uint8Array.from({ length: r(20) }, () => r(256)) };
      case 9: return { t: "regex", v: text(), flags: ["", "i", "ims", "x", "im"][r(5)]! };
      case 10: return { t: "timestamp", s: r(32768), i: r(32768) };
      case 11: return { t: "decimal", v: Uint8Array.from(B.Decimal128.fromString(`${r(2) ? "-" : ""}${r(9999)}.${r(99)}E${r(200) - 100}`).bytes) };
      case 12: return { t: "objectId", v: Array.from({ length: 24 }, () => r(16).toString(16)).join("") };
      case 13: return { t: r(2) ? "code" : "symbol", v: text() };
      case 14: return { t: "array", v: Array.from({ length: r(4) }, () => some(d + 1)) };
      default: return { t: "object", v: fields(d + 1) };
    }
  };
  const fields = (d: number): Field[] => [...new Set(Array.from({ length: r(5) }, text))].map(name => ({ name, value: some(d) }));
  for (let i = 0; i < 4000; i++) {
    const doc = fields(0), b = writeDoc(doc);
    same(b);
    const mongosh = readValue(writeValue({ t: "object", v: doc }, i % 2 === 0));
    assert.ok(mongosh.t === "object");
    assert.equal(hex(writeDoc(mongosh.v)), hex(b), writeValue({ t: "object", v: doc }));
  }
});

test("what is typed: numbers, dates, comments and names", () => {
  const r = (s: string) => readValue(s);
  assert.deepEqual([r("5"), r("5.0"), r("-1e3"), r("5000000000")], [{ t: "int", v: 5 }, { t: "double", v: 5 }, { t: "double", v: -1000 }, { t: "double", v: 5e9 }]);
  assert.deepEqual(r("ISODate('2026-01-31')"), r("new Date(\"2026-01-31T02:00:00+02:00\")"));
  assert.deepEqual(r("ISODate('2026-01-31 10:00')"), { t: "date", v: String(Date.UTC(2026, 0, 31, 10)) });
  assert.equal(writeValue(r("{ // note\n a: 1, /* b */ 'b': 'it\\'s', 7: [1,], }")), '{ a: 1, b: "it\'s", "7": [1] }');
  assert.deepEqual(r("/a[/]b\\/c/si"), { t: "regex", v: "a[/]b\\/c", flags: "is" });
});

test("an error says what and where, and nothing is ever run", () => {
  const no = (s: string, why: RegExp, at?: number) => assert.throws(() => readValue(s), (e: unknown) => { assert.ok(e instanceof Unread, String(e)); assert.match(e.message, why, s); if (at !== undefined) assert.equal(e.at, at, s); return true; });
  no("{ a: 1 b: 2 }", /comma/, 7);
  no("{ a: foo }", /foo is not a value/, 5);
  no("{ a: 1, a: 2 }", /twice/, 8);
  no("{ a: 9223372036854775807 }", /rounded/, 5);
  no("{ a: ISODate('2026-02-30') }", /no such date/, 13);
  no("{ a: ISODate() }", /which date/);
  no("{ a: process.exit() }", /not a value/);
  no("{ a: exit() }", /not something/, 5);
  no("{ a: 'x }", /does not end/, 5);
  no("{ a: 1", /ends too early/, 6);
  no("{ a: 1 } x", /after the end/, 9);
  no("{ a: 1 + 1 }", /comma/);
  for (const s of ["", "{", "[1", "/a", "{a}", "{...a}", "ObjectId('5')", "UUID(1)", "Date('2026-01-01')", "012", "1n", "`x`", "BinData(0,'*')", "/a/g", "\"\\u12\"", "[".repeat(5000)]) no(s, /./);
});
