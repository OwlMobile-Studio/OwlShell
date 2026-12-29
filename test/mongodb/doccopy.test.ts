import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BSON } from "mongodb";
import { readDoc, writeDoc, type Field } from "../../app/db/bson.ts";
import { indexOf, itemsOf, optionsOf } from "../../app/db/doccopy.ts";
import { DocCopier, type DocSide } from "../../app/db/doccopyjob.ts";
import { pack } from "../../app/db/docedit.ts";
import { join, listOf, putInPlace, split } from "../../app/db/docraw.ts";
import type { DocAsk } from "../../app/db/link.ts";
import { wrongDocs } from "../../app/db/newdb.ts";
import { GONE, Refusal } from "../../app/db/process.ts";
import type { DocCopyPlan, DocCopyWish, DocObject, DocShape } from "../../app/types/db.ts";

const bytes = (d: object): Buffer => Buffer.from(BSON.serialize(d)), fields = (d: object): Field[] => readDoc(bytes(d)), back = (d: Field[]): unknown => BSON.deserialize(writeDoc(d));
// Two fields with one name, a name that is a number, and text that is no text.
const ODD = writeDoc([{ name: "10", value: { t: "int", v: 1 } }, { name: "_id", value: { t: "int", v: 7 } }, { name: "a", value: { t: "undefined" } }, { name: "a", value: { t: "string", v: "\ufffd", raw: Uint8Array.of(0xff) } }]);

test("documents go as one piece and come apart the same", () => {
  const docs = [ODD, bytes({}), bytes({ _id: 1, t: "\u00e9" })];
  assert.deepEqual(split(join(docs)).map(d => d.toString("hex")), docs.map(d => Buffer.from(d).toString("hex")));
  assert.deepEqual(split(join([])), []);
  assert.throws(() => split(join(docs).subarray(0, -1)), /whole/);
  assert.throws(() => split(Uint8Array.of(0, 0, 0, 0, 0)), /whole/);
});
// The driver has no public way to do this, so a new version of it could end it.
test("the driver sends such a list byte for byte", () => {
  const { OpMsgRequest } = createRequire(import.meta.url)("mongodb/lib/cmap/commands.js") as { OpMsgRequest: new (db: string, c: object, o: object) => { toBin(): Uint8Array[] } };
  const sent = Buffer.concat(new OpMsgRequest("shop", { insert: "a", documents: listOf("documents", [ODD, bytes({ _id: 1 })]) }, {}).toBin());
  const list = Buffer.concat([Buffer.from("documents\0"), ODD, bytes({ _id: 1 })]), size = Buffer.alloc(4);
  size.writeInt32LE(list.length + 4);
  assert.ok(sent.subarray(-list.length - 5).equals(Buffer.concat([Buffer.from([1]), size, list])));
});
test("one that takes the place of another is found by its own _id", () => {
  const u = readDoc(putInPlace(Buffer.from(ODD)));
  assert.deepEqual(u.map(f => f.name), ["q", "u", "upsert"]);
  assert.deepEqual(u[0]!.value, { t: "object", v: [{ name: "_id", value: { t: "int", v: 7 } }] });
  assert.ok(u[1]!.value.t === "object" && Buffer.from(writeDoc(u[1]!.value.v)).equals(Buffer.from(ODD)));
  assert.throws(() => putInPlace(bytes({ a: 1 })), /no _id/);
});
test("what belongs to the server and not to the collection is left out", () => {
  assert.deepEqual(back(optionsOf(fields({ capped: true, temp: true, collation: { locale: "vi", version: "57.1" }, timeseries: { timeField: "at", fixedBucketing: true } }))), { capped: true, collation: { locale: "vi" }, timeseries: { timeField: "at" } });
  assert.deepEqual(back(indexOf(fields({ v: 2, key: { a: 1 }, name: "a", ns: "x.y", collation: { locale: "vi", version: "57.1" } }), true)), { key: { a: 1 }, name: "a", collation: { locale: "vi" } });
  assert.deepEqual(back(indexOf(fields({ v: 2, key: { g: "2dsphere" }, name: "g", "2dsphereIndexVersion": 4 }), false)), { key: { g: "2dsphere" }, name: "g" });
  assert.deepEqual(back(indexOf(fields({ v: 1, key: { g: "2dsphere" }, name: "g", "2dsphereIndexVersion": 1 }), false)), { v: 1, key: { g: "2dsphere" }, name: "g", "2dsphereIndexVersion": 1 });
  assert.deepEqual(back(indexOf(fields({ v: 1, key: { a: 1 }, name: "a" }), false)), { v: 1, key: { a: 1 }, name: "a" });
  assert.deepEqual(back(indexOf(fields({ v: 2, key: { a: 1 }, name: "a" }), true)), { key: { a: 1 }, name: "a", collation: { locale: "simple" } });
});

const shape = (name: string, kind: DocObject["kind"] = "collection", options: object = {}): DocShape => ({ name, kind, options: pack(fields(options)), indexes: [], about: 3 });
const view = (name: string, viewOn: string): DocShape => shape(name, "view", { viewOn, pipeline: [] });
const wish = (names: string[], over: Partial<DocCopyWish> = {}): DocCopyWish => ({ from: { group: "a", database: "s" }, to: { group: "b", database: "s" }, fresh: false, what: "both", items: names.map(n => ({ from: n, to: n })), there: "skip", same: "stop", ...over });
const seen = (w: DocCopyWish, shapes: DocShape[], there: [string, DocObject["kind"]][] = [], here = false) => { const r = itemsOf(w, shapes, new Map(there), here); return { is: r.items.map(i => `${i.to} ${i.as}`), no: r.no }; };

test("views are made after what they read, and left out when that is not there", () => {
  const all = [view("top", "mid"), view("mid", "a"), shape("a"), view("lost", "b"), view("loster", "lost")], names = all.map(s => s.name);
  assert.deepEqual(seen(wish(names), all), { is: ["a new", "mid new", "top new", "lost skip", "loster skip"], no: undefined });
  assert.deepEqual(seen(wish(names), all, [["b", "collection"]]).is, ["a new", "mid new", "lost new", "top new", "loster new"]);
  assert.match(seen(wish(["lost"], { there: "stop" }), all).no!, /lost reads b, which is not there/);
});
test("what is there already is never made again", () => {
  const all = [shape("a"), shape("b"), view("v", "a")], there: [string, DocObject["kind"]][] = [["a", "collection"], ["v", "collection"]];
  assert.deepEqual(seen(wish(["a", "b", "v"]), all, there).is, ["a skip", "b new", "v skip"]);
  assert.deepEqual(seen(wish(["a", "b", "v"], { there: "add" }), all, there).is, ["a add", "b new", "v skip"]);
  assert.deepEqual(seen(wish(["a", "b"], { there: "add", what: "made" }), all, there).is, ["a skip", "b new"]);
  assert.deepEqual(seen(wish(["a", "b"], { there: "add", what: "docs" }), all, there).is, ["a add", "b skip"]);
  assert.match(seen(wish(["a"], { there: "stop" }), all, there).no!, /already a collection called a there.*only the documents/);
  assert.equal(seen(wish(["a"], { there: "stop", what: "docs" }), all, there).no, undefined);
  assert.match(seen(wish(["b"], { there: "stop", what: "docs" }), all, there).no!, /no collection called b/);
  assert.match(seen(wish(["a"], { there: "stop", what: "docs" }), all, there, true).no!, /same collection/);
  assert.match(seen(wish(["a"]), all, there).no!, /nothing to copy/);
  assert.match(seen(wish(["gone"], { there: "stop" }), all).no!, /not there any more/);
  assert.match(seen(wish([], { there: "stop", items: [{ from: "a", to: "x$" }] }), all).no!, /cannot have a \$/);
});
test("a new database needs a name that MongoDB takes", () => {
  assert.match(wrongDocs("Shop", ["shop"])!, /already a database called shop/);
  for (const n of ["", "a b", "a.b", "a/b", "admin", "x".repeat(64)]) assert.ok(wrongDocs(n, []), n);
  assert.equal(wrongDocs("shop_2", ["shop"]), undefined);
});

// ---- the main process's side, between two that are made up
function sides(over: { put?: (n: number) => unknown; undo?: () => unknown; more?: (n: number) => unknown; as?: "new" | "add"; check?: boolean } = {}) {
  const asked: string[] = [], shown: DocCopyPlan = { id: 5, items: [{ from: "a", to: "a", kind: "collection", as: over.as || "new", note: "", about: 4 }], commands: "", say: [], check: !!over.check, old: null };
  let reads = 0, puts = 0;
  const one = (side: string) => async <T>(a: DocAsk): Promise<T> => {
    asked.push(`${side} ${a.what}`);
    const answer = (): unknown => { switch (a.what) {
      case "copyShapes": return [];
      case "copyPlan": return shown;
      case "copyRead": reads = 0; return null;
      case "copyMore": reads++; return over.more?.(reads) ?? { docs: new Uint8Array(), n: 2, over: reads === 2 };
      case "copyCheck": return { n: 1, some: ["7"] };
      case "copyPut": return over.put?.(++puts) ?? { added: 2, replaced: 0, skipped: 0 };
      case "copyUndo": return over.undo?.() ?? [];
      default: return null;
    } };
    return answer() as T;
  };
  const from: DocSide = { ask: one("from"), readOnly: false }, to: DocSide = { ask: one("to"), readOnly: false };
  return { asked, from, to, start: async (c: DocCopier) => { await c.plan("j", from, to, wish(["a"])); return c.run("j", 5, () => {}); } };
}
test("all of it is read and written, and then the indexes are made", async () => {
  const s = sides();
  assert.deepEqual(await s.start(new DocCopier()), { done: { made: 1, into: 0, added: 4, replaced: 0, skipped: 0 } });
  assert.deepEqual(s.asked.filter(x => /Make|Put|End|Undo/.test(x)), ["to copyMake", "to copyPut", "to copyPut", "to copyEnd"]);
});
test("a stop between two parts takes the new collection away", async () => {
  const c = new DocCopier(), s = sides({ put: () => { c.stop("j"); return { added: 2, replaced: 0, skipped: 0 }; } });
  assert.deepEqual(await s.start(c), { failed: { error: "Stopped." }, left: [], stays: [], unsure: false });
  assert.deepEqual(s.asked.filter(x => /Put|End|Undo|stop/.test(x)), ["to copyPut", "to stop", "to copyUndo"]);
  assert.equal(c.jobs.size, 0);
});
test("in one that was there, what is in stays and is counted", async () => {
  const s = sides({ as: "add", put: n => (n === 1 ? { added: 2, replaced: 0, skipped: 0 } : { added: 1, replaced: 0, skipped: 0, failed: { error: "No." } }) });
  assert.deepEqual(await s.start(new DocCopier()), { failed: { error: "No." }, left: [{ name: "a", docs: 3 }], stays: [], unsure: false });
  assert.ok(!s.asked.includes("to copyUndo"));
});
test("an _id that is there is found before anything is written", async () => {
  const s = sides({ as: "add", check: true }), r = await s.start(new DocCopier());
  assert.ok("failed" in r && /^2 documents are there already, by _id: 7, 7\./.test(r.failed.error), JSON.stringify(r));
  assert.ok(!s.asked.some(x => /Make|Put/.test(x)));
});
test("when one side goes, it says what may be left", async () => {
  const gone = () => { throw new Refusal(GONE); };
  const r = await sides({ put: gone, undo: gone }).start(new DocCopier());
  assert.deepEqual(r, { failed: { error: GONE.error }, left: [], stays: ["a"], unsure: true });
  // The source went, and the destination can still tidy up.
  assert.deepEqual(await sides({ more: n => (n > 1 ? gone() : null) }).start(new DocCopier()), { failed: { error: GONE.error }, left: [], stays: [], unsure: false });
});
test("only what was shown last runs, and once", async () => {
  const c = new DocCopier(), s = sides();
  await c.plan("j", s.from, s.to, wish(["a"]));
  await assert.rejects(c.run("j", 4, () => {}), /not what was shown/);
  await c.run("j", 5, () => {});
  await assert.rejects(c.run("j", 5, () => {}), /not what was shown/);
  assert.match((await c.plan("j", s.from, { ...s.to, readOnly: true }, wish(["a"]))).no!, /read-only/);
});
