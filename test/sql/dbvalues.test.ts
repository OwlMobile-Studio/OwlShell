import { test } from "node:test";
import assert from "node:assert/strict";
import { about, brief, bytes, hexLines, pictureOf, jsonWrong, kindOfBytes, layOut, likeStored, rowAsInsert, rowAsJson, wantsRoom } from "../../app/renderer/src/features/sql/dbvalues.ts";
import type { DbColumn } from "../../app/types/db.ts";

test("JSON is laid out, and every digit of a number stays", () => {
  const text = '{"a":9007199254740993,"b":[1.10,{"c":null}],"d":{},"e":[ ],"f":"x, {y}: \\"z\\""}';
  const out = layOut(text)!;
  assert.equal(out, '{\n  "a": 9007199254740993,\n  "b": [\n    1.10,\n    {\n      "c": null\n    }\n  ],\n  "d": {},\n  "e": [],\n  "f": "x, {y}: \\"z\\""\n}');
  assert.deepEqual(JSON.parse(out), JSON.parse(text));
  for (const not of ["", "hello", "{oops", "12", "[1,]"]) assert.equal(layOut(not), null, not);
});

test("a cell in one line, with whether there is more to see", () => {
  assert.deepEqual(brief(null), { text: "NULL", more: false, plain: false });
  assert.deepEqual(brief("NULL"), { text: "NULL", more: false, plain: true });       // the word, not the absence
  assert.deepEqual(brief("a\n\nb"), { text: "a \u21b5 b", more: true, plain: true });
  assert.equal(brief({ cut: "abc" }).text, "abc\u2026");
  assert.equal(brief({ bytes: 12600, head: "89504e470d0a1a0a" }).text, "PNG image, 12 KB");
  assert.equal(brief({ big: 3 << 20 }).text, "JSON, about 3.0 MB");
});

test("what bytes are, and how many", () => {
  assert.equal(kindOfBytes("524946460000000057454250").name, "WebP image");
  assert.deepEqual(kindOfBytes("00ff"), { name: "Binary", ending: "bin" });
  assert.deepEqual([bytes(12), bytes(2048), bytes(5 << 20)], ["12 B", "2.0 KB", "5.0 MB"]);
});

test("about how many rows", () => {
  assert.deepEqual([0, 999, 4210, 48_000, 999_992, 12_400_000, 2e9].map(about), ["~0", "~999", "~4.2k", "~48k", "~1.0M", "~12M", "~2.0B"]);
});

test("JSON that was edited is written the way it was stored", () => {
  const on = (was: string, a: string, b: string) => likeStored(layOut(was)!.replace(a, b), was);
  assert.equal(on('{"a":1.10,"b":[1,2],"c":{}}', "1.10", "2.50"), '{"a":2.50,"b":[1,2],"c":{}}');
  assert.equal(on('{"a": 1, "b": [1, 2]}', "2", "3"), '{"a": 1, "b": [1, 3]}');
  assert.equal(on('{"id":9007199254740993,"s":"a, b: c"}', "a, b", "x,  y"), '{"id":9007199254740993,"s":"x,  y: c"}');
  for (const was of ['{ "a":1,\n"b" : 2 }', '{"a":1}', "[ ]", "plain", '{"a":1,"a":2}']) assert.equal(likeStored(layOut(was) ?? was, was), was);    // nothing changed is no change
  const laid = '{\n  "a": 1\n}';
  assert.equal(likeStored('{"a":2}', laid), '{\n  "a": 2\n}');
  assert.equal(likeStored('{"a":', '{"a":1}'), '{"a":');                       // not ready, and yours
  assert.equal(likeStored('{"a":1}', null), '{"a":1}');
});
test("where JSON is wrong", () => {
  assert.equal(jsonWrong('{"a": [1, 2]}'), null);
  assert.equal(jsonWrong(" "), null);
  assert.equal(jsonWrong('{\n  "a": x\n}'), "Something is wrong at line 2, character 8");
  for (const [text, line, at] of [["{a: 1}", 1, 2], ['{"a": 1,}', 1, 9], ["[1 2]", 1, 4], ["[1, 2]]", 1, 7], ['{"a" 1}', 1, 6], ["[01]", 1, 2], ["{'a': 1}", 1, 2], ["[1}", 1, 3], ['["a\nb"]', 1, 2], ["hello", 1, 1]] as const)
    assert.equal(jsonWrong(text), `Something is wrong at line ${line}, character ${at}`, text);
  for (const cut of ['{"a": 1', "[", '{"a":', '{"a": [1,\n']) assert.equal(jsonWrong(cut), "Something is missing at the end", cut);
});
test("what is edited beside the rows", () => {
  assert.deepEqual(["{}", '[{"a":1}]', "a\nb", "x".repeat(201)].map(t => wantsRoom(t, "text")), [true, true, true, true]);
  assert.deepEqual([null, "", "short", "{not json", "12"].map(t => wantsRoom(t, "text")), [false, false, false, false, false]);
  assert.equal(wantsRoom("{}", "other"), false);                              // an empty array of PostgreSQL
});
test("a whole row, as JSON and as SQL", () => {
  const col = (name: string, type: string, kind: DbColumn["kind"]): DbColumn => ({ name, type, kind, key: false });
  const columns = [col("id", "bigint", "number"), col("na\"me", "text", "text"), col("ok", "boolean", "other"), col("doc", "jsonb", "json"), col("n", "numeric", "number"), col("photo", "bytea", "binary"), col("gone", "text", "text")];
  const row = { id: "9007199254740993", 'na"me': "O'Neil \\", ok: "true", doc: '{"a": 1.10}', n: "NaN", gone: null };
  assert.equal(rowAsJson(columns, row), '{\n  "id": 9007199254740993,\n  "na\\"me": "O\'Neil \\\\",\n  "ok": true,\n  "doc": {"a": 1.10},\n  "n": "NaN",\n  "gone": null\n}');
  assert.equal(rowAsInsert("postgres", { schema: "public", table: "t" }, columns, row), `INSERT INTO "public"."t" ("id", "na""me", "ok", "doc", "n", "gone") VALUES (9007199254740993, 'O''Neil \\', 'true', '{"a": 1.10}', 'NaN', NULL);`);
  assert.match(rowAsInsert("mariadb", { schema: "shop", table: "t" }, columns, row), /'O''Neil \\\\'/);
});
test("bytes that are a picture, and bytes to be read", () => {
  assert.deepEqual(["89504e470d0a1a0a", "ffd8ffe0", "524946460000000057454250", "0000001c6674797061766966", "25504446", "00ff", ""].map(pictureOf), ["image/png", "image/jpeg", "image/webp", "image/avif", null, null, null]);
  assert.equal(hexLines(Buffer.from("PNG <b>\u0000\n!").toString("base64")), "0000  50 4e 47 20 3c 62 3e 00  PNG <b>.\n0008  0a 21                    .!");
  assert.equal(hexLines(""), "");
});
