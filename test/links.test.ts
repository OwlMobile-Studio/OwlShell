import test from "node:test";
import assert from "node:assert";
import type { Buffer } from "../app/renderer/src/features/terminal/links.ts";

const lib = () => import("../app/renderer/src/features/terminal/links.ts");

// Just enough of xterm's buffer. A row starting with "+" continues the last.
function buffer(cols: number, rows: string[]): Buffer {
  const lines = rows.map(r => {
    const isWrapped = r.startsWith("+");
    const cells: [string, number][] = [];
    for (const c of isWrapped ? r.slice(1) : r) {
      const w = /[\u3000-\u9fff]/.test(c) ? 2 : 1;
      cells.push([c, w]);
      if (w === 2) cells.push(["", 0]);
    }
    while (cells.length < cols) cells.push(["", 1]);
    return { isWrapped, length: cols,
             getCell: (x: number) => cells[x] && { getChars: () => cells[x][0], getWidth: () => cells[x][1] } };
  });
  return { getLine: (y: number) => lines[y] };
}

test("each row has its own address, port and path included", async () => {
  const { linksOnRow } = await lib();
  const b = buffer(60, ["Asset viewer: http://127.0.0.1:4173", "Mockup:       http://127.0.0.1:4173/mockup/", ""]);
  assert.deepEqual(linksOnRow(b, 0), [
    { kind: "url", text: "http://127.0.0.1:4173", start: { x: 14, y: 0 }, end: { x: 34, y: 0 } }]);
  assert.deepEqual(linksOnRow(b, 1).map(l => l.text), ["http://127.0.0.1:4173/mockup/"]);
  assert.deepEqual(linksOnRow(b, 2), []);
  assert.deepEqual(linksOnRow(b, 3), []);
});

test("punctuation around an address is not part of it", async () => {
  const { urlsIn } = await lib();
  const urls = (s: string) => urlsIn(s).map(u => u.text);
  assert.deepEqual(urls("See https://a.dev/x. (or http://b.dev/y), ok"), ["https://a.dev/x", "http://b.dev/y"]);
  assert.deepEqual(urls("https://en.wikipedia.org/wiki/Owl_(bird)"), ["https://en.wikipedia.org/wiki/Owl_(bird)"]);
  assert.deepEqual(urls('"http://[::1]:80/?a=1&b=2#c"'), ["http://[::1]:80/?a=1&b=2#c"]);
  assert.deepEqual(urls("http:// file:///etc/passwd javascript:alert(1)"), []);
});

test("an address that wraps is whole from either row", async () => {
  const { linksOnRow, linkAt } = await lib();
  const b = buffer(12, ["http://a.dev", "+/one/two.js"]);
  const want = { kind: "url", text: "http://a.dev/one/two.js", start: { x: 0, y: 0 }, end: { x: 10, y: 1 } };
  assert.deepEqual(linksOnRow(b, 0), [want]);
  assert.deepEqual(linksOnRow(b, 1), [want]);
  assert.equal(linkAt(b, 3, 1)?.kind, "url");
});

test("a dotfile is a filename, with or without a folder in front", async () => {
  const { linksOnRow, linkAt } = await lib();
  const b = buffer(40, ["edit .gitignore and docs/.npmrc", "cat .env"]);
  assert.deepEqual(linksOnRow(b, 0).map(l => l.text), [".gitignore", "docs/.npmrc"]);
  assert.equal(linkAt(b, 6, 1)?.text, ".env");
  // The dot has to start the name: this is one word, not a dotfile inside one.
  assert.deepEqual(linksOnRow(buffer(40, ["foo.gitignore"]), 0), []);
  // Naming a folder is not naming the file under it.
  assert.deepEqual(linksOnRow(buffer(40, ["node_modules/.bin/vite"]), 0), []);
});

test("extensionless names light up only where they are really filenames", async () => {
  const { linksOnRow } = await lib();
  const on = (row: string) => linksOnRow(buffer(44, [row]), 0).map(l => l.text);
  assert.deepEqual(on("make -f Makefile && cat app/README"), ["Makefile", "app/README"]);
  assert.deepEqual(on("TODO: fix this"), ["TODO"]);
  // A bare word is not a candidate, or every other word of prose would be.
  assert.deepEqual(on("and/or, TCP/IP, see end. Next"), []);
  assert.deepEqual(on("READMEX is not README"), ["README"]);
});

test("the boundary holds for the whole pattern, not just its last branch", async () => {
  const { linksOnRow } = await lib();
  const on = (row: string) => linksOnRow(buffer(40, [row]), 0).map(l => l.text);
  // An extension of more than five characters is no extension at all, and
  // must not match the first five of one.
  assert.deepEqual(on("a.verylongext"), []);
  assert.deepEqual(on("page.html"), ["page.html"]);
});

test("filenames still light up, beside an address and after wide characters", async () => {
  const { linksOnRow, linkAt } = await lib();
  const b = buffer(50, ["src/main.js http://a.dev/b.js", "文件 a.txt"]);
  assert.deepEqual(linksOnRow(b, 0).map(l => [l.kind, l.text]), [["url", "http://a.dev/b.js"], ["file", "src/main.js"]]);
  assert.deepEqual(linkAt(b, 5, 1), { kind: "file", text: "a.txt", start: { x: 5, y: 1 }, end: { x: 9, y: 1 } });
  assert.equal(linkAt(b, 4, 1), null);
});
