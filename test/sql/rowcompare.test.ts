import test from "node:test";
import assert from "node:assert/strict";
import { KEPT, RowComparer, alike, alikeAcross, byNumber, byText, cellOf, reading, sortingOf, walk } from "../../app/db/rowcompare.ts";
import type { Side } from "../../app/db/copy.ts";
import type { Ask } from "../../app/db/link.ts";
import type { RowDiff, RowKind, Structure, StructureColumn } from "../../app/types/db.ts";

const col = (name: string, type = "text", over: Partial<StructureColumn> = {}): StructureColumn => ({ name, type, nullable: true, key: false, default: "", ...over });
const id = (type = "bigint") => col("id", type, { key: true, nullable: false });
const made = (columns: StructureColumn[], over: Partial<Structure> = {}): Structure => ({ view: false, columns, indexes: [], types: [], methods: [], ...over });
const sorted = (l: string[], by: (a: string, b: string) => number) => [...l].reverse().sort(by);

test("numbers are put in order with all of their digits", () => {
  const l = ["-Infinity", "-9223372036854775808", "-12.5", "-12.25", "-0.001", "0", "0.5", "2", "10", "10.000000000000000001", "9007199254740992", "9007199254740993", "9007199254740993.1", "Infinity", "NaN"];
  assert.deepEqual(sorted(l, byNumber), l);
  for (const [a, b] of [["1.50", "1.5"], ["-0.0", "0"], ["9007199254740993.10", "9007199254740993.1"], ["NaN", "NaN"], ["Infinity", "Infinity"], ["-0.00000000000000000", "0"]]) assert.ok(byNumber(a, b) === 0, `${a} ${b}`);
  assert.throws(() => byNumber("1e400000000000000000", "2"), /put in order/);
});

test("text is put in the order of its bytes", () => {
  const l = ["", "A", "B", "a", "a ", "ab", "b", "é", "\ue000", "\uffff", "😀", "😀a", "😁"];
  assert.deepEqual(sorted(l, byText), l);
  assert.deepEqual([...l].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))), l);
});

test("what means the same is the same, and no more than that", () => {
  const yes = (a: Parameters<typeof alike>[0], b: typeof a, x: string | null, y: string | null) => alike(a, b)(x, y);
  for (const [a, b, x, y] of [["number", "number", "1.50", "1.5"], ["int", "number", "10", "10.00"], ["stamp", "stamp", "2026-01-02 03:04:05.000000", "2026-01-02 03:04:05"], ["stamptz", "stamptz", "2026-01-02 03:04:05.50+00", "2026-01-02 03:04:05.5+00"],
    ["json", "json", '{"a":1,"b":[1,2]}', '{ "b": [1, 2.0], "a": 1 }'], ["text", "text", null, null]] as const) assert.ok(yes(a, b, x, y), `${x} ${y}`);
  for (const [a, b, x, y] of [["int", "int", "10", "1"], ["int", "int", "100", "10"], ["text", "text", "1.50", "1.5"], ["text", "text", "", null], ["text", "text", "a", "A"], ["json", "json", "9007199254740993", "9007199254740992"], ["json", "json", '"1"', "1"],
    ["json", "json", "[1,2]", "[2,1]"], ["json", "json", "null", null], ["json", "text", "{", "{ "], ["stamp", "stamp", "2026-01-02 03:04:05.05", "2026-01-02 03:04:05.5"]] as const) assert.ok(!yes(a, b, x, y), `${x} ${y}`);
});

test("rows that cannot be matched are refused, with why", () => {
  const no = (a: Structure, b: Structure) => reading(["PostgreSQL", "PostgreSQL"], [a, b], ["a", "b"], []) as string;
  assert.match(no(made([col("a")]), made([id()])), /in the source has none/);
  assert.match(no(made([col("a")]), made([col("a")])), /source and the destination has none/);
  assert.match(no(made([id()]), made([col("a", "text", { key: true })])), /\(id\) in the source, and \(a\)/);
  assert.match(no(made([id()]), made([id("text")])), /key id is bigint in the source and text/);
  assert.match(no(made([id()], { view: true }), made([id()])), /source is a view/);
});

test("columns of one side, or that you left out, are not read", () => {
  const r = reading(["PostgreSQL", "PostgreSQL"], [made([col("a"), id("integer"), col("mine"), col("at", "timestamp with time zone"), col("raw", "bytea")]), made([id(), col("a"), col("at", "timestamp with time zone"), col("theirs"), col("raw")])], ['"s"."t"', '"s"."u"'], ["at", "id"]);
  assert.ok(typeof r !== "string");
  assert.deepEqual(r.columns.map(c => c.name), ["id", "a"]);
  assert.deepEqual(r.say, ["mine: only in the source, so not compared.", "theirs: only in the destination, so not compared.", "raw: bytea in the source and text in the destination, so not compared."]);
  assert.equal(r.sql[0], 'SELECT owl_rows."id"::text, owl_rows."id"::text, owl_rows."a"::text FROM "s"."t" AS owl_rows ORDER BY owl_rows."id"');
  assert.match(sortingOf("mariadb", "varchar(9)").by("c"), /AS BINARY/);
  assert.match(sortingOf("postgres", "text").by("c"), /COLLATE "C"/);
});

const from = (rows: (string | null)[][], n = 2) => { let at = 0; return async () => { const part = rows.slice(at, at + n); at += n; return part; }; };
async function diff(a: (string | null)[][], b: (string | null)[][], n = 2) {
  const found: string[] = [];
  const tally = await walk({ columns: [{ name: "v", type: "text", there: "text", key: false, kind: "text", same: (x, y) => x === y }], order: [byNumber] }, [from(a, n), from(b, n + 1)],
    (kind, f) => { found.push(`${kind} ${f.here?.[0] ?? "-"} ${f.there?.[0] ?? "-"}`); }, () => {});
  return { found, tally };
}
test("two tables are walked side by side, however their parts fall", async () => {
  const a = [["1", "a"], ["2", "b"], ["4", "d"], ["5", null], ["9", "i"]], b = [["2", "B"], ["3", "c"], ["4", "d"], ["5", null], ["10", "j"], ["11", "k"]];
  for (const n of [1, 2, 3, 9]) assert.deepEqual(await diff(a, b, n), { found: ["here a -", "changed b B", "there - c", "here i -", "there - j", "there - k"], tally: { changed: 1, here: 2, there: 3, same: 2 } });
  assert.deepEqual((await diff([], b)).tally, { changed: 0, here: 0, there: 6, same: 0 });
  assert.deepEqual((await diff([], [])).tally, { changed: 0, here: 0, there: 0, same: 0 });
});
test("rows that come out of order are refused, and not called missing", async () => {
  await assert.rejects(diff([["1", "a"], ["3", "c"], ["2", "b"]], [["1", "a"], ["2", "b"], ["3", "c"]]), /order of their key/);
});

test("a long value is shown where the two begin to differ", () => {
  const long = "x".repeat(500);
  assert.deepEqual(cellOf("ab", false), "ab");
  assert.equal(cellOf(`${long}END`, false, 500), `\u2026${"x".repeat(10)}END`);
  assert.deepEqual(cellOf(long, false), { cut: "x".repeat(200) });
  assert.equal((cellOf(`${"x".repeat(199)}\u{1f600}${long}`, false) as { cut: string }).cut, "x".repeat(199));
  assert.deepEqual(cellOf("00FF10", true), { bytes: 3, head: "00ff10" });
  assert.equal(cellOf(null, false), null);
});

// Two tables that are not there, given by what they are asked.
function sides(rows: [(string | null)[][], (string | null)[][]], hold?: Promise<void>) {
  const asked: string[] = [];
  const make = (n: number): Side => { const more = from(rows[n], 700); return { at: { group: `g${n}`, database: "d", schema: "s" }, product: "PostgreSQL", readOnly: true, ask: async <T>(a: Ask): Promise<T> => {
    asked.push(`${n} ${a.what}`);
    if (a.what === "structure") return made([id(), col("v")]) as T;
    if (a.what === "more") { if (hold) await hold; return await more() as T; }
    return null as T;
  } }; };
  return { asked, a: make(0), b: make(1) };
}
const at = { here: "t", there: "t", without: [] };
test("all are counted, the first are kept, and both connections are let go", async () => {
  const c = new RowComparer(), n = KEPT + 50, all = Array.from({ length: n }, (_x, i) => [String(i), String(i), "v"]), s = sides([all, []]);
  const r = await c.run("t", s.a, s.b, at, () => {});
  assert.ok(r.no === undefined && r.here === n && r.read[0] === n);
  assert.deepEqual([c.page("t", "here", 0).kept, c.page("t", "here", 50).rows.length], [KEPT, 0]);
  assert.deepEqual(c.page("t", "here", 0).rows[1], { here: ["1", "v"], there: null, off: [] } satisfies RowDiff);
  assert.deepEqual(c.value("t", "here", 1, 1), { here: { text: "v", size: 1 }, there: undefined });
  assert.deepEqual(s.asked.slice(-2), ["0 given", "1 given"]);
  c.clear();                          // which is what the lock does
  assert.throws(() => c.page("t", "here" satisfies RowKind, 0), /not kept/);
});
test("stopped, it says so and keeps what it found", async () => {
  let go = () => {};
  const c = new RowComparer(), s = sides([[["1", "1", "a"]], []], new Promise(ok => { go = ok; })), run = c.run("t", s.a, s.b, at, () => {});
  await new Promise(r => setTimeout(r, 5));
  c.stop("t");
  go();
  await assert.rejects(run, /Stopped/);
  assert.equal(c.page("t", "here", 0).kept, 0);
});

test("between two products the same value can be written in two ways", () => {
  const yes = (a: Parameters<typeof alike>[0], b: typeof a, x: string | null, y: string | null, doubles = false) => alikeAcross(a, b, doubles)(x, y);
  for (const [a, b, x, y] of [["bool", "bool", "1", "true"], ["bool", "int", "0", "false"], ["real", "real", "0.10000000149011612", "0.1"], ["double", "double", "1e+300", "1e300"], ["number", "number", "1.50", "1.5"], ["bytes", "bytes", "00ff", "00FF"],
    ["stamptz", "stamp", "2026-01-02 03:04:05", "2026-01-02 03:04:05.000000"], ["date", "stamp", "2026-01-02", "2026-01-02 00:00:00"], ["uuid", "text", "ab-1", "AB-1"], ["json", "json", '{"a":[1e3,0.012],"b":1}', '{"b":1.0,"a":[1000,1.2e-2]}'], ["text", "text", null, null]] as const) assert.ok(yes(a, b, x, y), `${a} ${x} ${y}`);
  for (const [a, b, x, y] of [["bool", "bool", "1", "false"], ["int", "number", "9007199254740993", "9007199254740992"], ["text", "text", "ab", "AB"], ["text", "text", "", null], ["json", "json", "9007199254740993", "9007199254740992"], ["stamp", "stamp", "2026-01-02 03:04:05", "2026-01-02 03:04:06"]] as const) assert.ok(!yes(a, b, x, y), `${a} ${x} ${y}`);
  assert.ok(yes("json", "json", "9007199254740993", "9007199254740992", true));          // which MySQL cannot tell apart
});
test("only counted, none of the rows is kept, and nothing can be applied", async () => {
  const c = new RowComparer(), s = sides([[["1", "1", "a"], ["2", "2", "b"]], [["2", "2", "c"]]]), r = await c.run("t", s.a, s.b, { ...at, count: true }, () => {});
  assert.ok(r.no === undefined);
  assert.deepEqual([r.changed, r.here, r.there, c.page("t", "here", 0).kept], [1, 1, 0, 0]);
  assert.throws(() => c.found("t"), /Compare all/);
});
