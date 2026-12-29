import { test } from "node:test";
import assert from "node:assert/strict";
import type { Folder, Row } from "../app/renderer/src/features/files/filetree.ts";
import type { Entry } from "../app/types/ipc.ts";

const lib = () => import("../app/renderer/src/features/files/filetree.ts");

// A small project: a folder with a folder in it, a dotfile, and a file at
// each level. Listings come back from files.list() in this shape.
const folder = (entries: Entry[], extra: Partial<Folder> = {}): Folder => ({ entries, truncated: false, total: entries.length, ...extra });
const entry = (name: string, dir: boolean, bytes: number | null): Entry =>
  ({ name, dir, bytes, link: false, hidden: name.startsWith("."), mtime: 0, kind: dir ? "dir" : "text" });
const dir = (name: string) => entry(name, true, null);
const file = (name: string) => entry(name, false, 10);

const tree = () => new Map([
  ["", folder([dir("app"), dir(".git-ish"), file("README.md"), file(".env")])],
  ["app", folder([dir("renderer"), file("main.js")])],
  ["app/renderer", folder([file("App.vue")])],
]);

const names = (rows: Row[]) => rows.map(r => `${"  ".repeat(r.depth)}${r.name}${r.dir ? "/" : ""}`);

test("flat mode shows one folder, whatever is expanded", async () => {
  const { buildRows } = await lib();
  const rows = buildRows(tree(), "", { tree: false, isOpen: () => true });
  assert.deepEqual(names(rows), ["app/", "README.md"]);
});

test("the tree splices open folders in under their parents, with a depth each", async () => {
  const { buildRows } = await lib();
  const open = new Set(["app", "app/renderer"]);
  const rows = buildRows(tree(), "", { tree: true, isOpen: r => open.has(r) });
  assert.deepEqual(names(rows), [
    "app/",
    "  renderer/",
    "    App.vue",
    "  main.js",
    "README.md",
  ]);
  // Every row carries the path the rest of the pane works from: the file
  // panel, the git badge and "open with" all key off this.
  assert.deepEqual(rows.map(r => r.rel),
                   ["app", "app/renderer", "app/renderer/App.vue", "app/main.js", "README.md"]);
});

test("a closed folder's children are not rows, even when they have been read", async () => {
  const { buildRows } = await lib();
  const open = new Set(["app"]);          // app/renderer is read but shut
  const rows = buildRows(tree(), "", { tree: true, isOpen: r => open.has(r) });
  assert.deepEqual(names(rows), ["app/", "  renderer/", "  main.js", "README.md"]);
});

test("an open folder that has not been read yet simply has no children yet", async () => {
  const { buildRows } = await lib();
  const half = new Map([["", folder([dir("app")])]]);
  const rows = buildRows(half, "", { tree: true, isOpen: () => true });
  assert.deepEqual(names(rows), ["app/"]);
});

test("dotfiles are out until asked for, at every level", async () => {
  const { buildRows } = await lib();
  const open = new Set(["app"]);
  const shown = buildRows(tree(), "", { tree: true, hidden: true, isOpen: r => open.has(r) });
  // Order is the host's: files.list sorts, and the rows keep that order.
  assert.deepEqual(names(shown),
                   ["app/", "  renderer/", "  main.js", ".git-ish/", "README.md", ".env"]);
});

test("the root can be any folder, and depth starts again there", async () => {
  const { buildRows } = await lib();
  const open = new Set(["app/renderer"]);
  const rows = buildRows(tree(), "app", { tree: true, isOpen: r => open.has(r) });
  assert.deepEqual(names(rows), ["renderer/", "  App.vue", "main.js"]);
  assert.deepEqual(rows.map(r => r.rel), ["app/renderer", "app/renderer/App.vue", "app/main.js"]);
});

test("a folder cut short says so under its own entries, not at the bottom", async () => {
  const { buildRows, MORE } = await lib();
  const big = new Map([
    ["", folder([dir("app"), file("README.md")])],
    ["app", folder([file("a.js")], { truncated: true, total: 900 })],
  ]);
  const rows = buildRows(big, "", { tree: true, isOpen: () => true });
  assert.deepEqual(rows.map(r => r.more ? `…${r.more.total}` : r.name),
                   ["app", "a.js", "…900", "README.md"]);
  assert.equal(rows[2].depth, 1);          // indented with the folder it counts
  assert.equal(rows[2].rel, "app" + MORE);
});

test("a folder that links back to one above it stops rather than recurring", async () => {
  const { buildRows } = await lib();
  const loop = new Map([
    ["", folder([dir("a")])],
    ["a", folder([dir("b")])],
    ["a/b", folder([file("deep.txt")])],
  ]);
  // A symlink can make the same listing appear under itself; the walk must
  // not follow a path it is already inside.
  loop.set("a/b/a", loop.get("a")!);
  const rows = buildRows(loop, "", { tree: true, isOpen: () => true });
  assert.deepEqual(names(rows), ["a/", "  b/", "    deep.txt"]);
});

// ---- where a drop lands ---------------------------------------------------
test("a drop goes to the folder under the pointer, not the one on show", async () => {
  const { buildRows, folderOf, within } = await import("../app/renderer/src/features/files/filetree.ts");
  const entry = (name: string, dir = false) => ({ name, dir }) as Entry;
  for (const top of ["", "/", "/srv"]) {
    const at = (p: string) => (top && top !== "/" ? `${top}/${p}` : top + p);
    const folders = new Map([
      [top, { entries: [entry("src", true), entry("a.txt")], total: 2, truncated: false }],
      [at("src"), { entries: [entry("b.txt")], total: 900, truncated: true }],
    ]);
    const rows = buildRows(folders, top, { tree: true, isOpen: () => true });
    // The folder, the file in it, the line saying there is more, the file beside it.
    assert.deepEqual(rows.map(r => folderOf(r, top)), [at("src"), at("src"), at("src"), top]);
    assert.deepEqual(rows.map(r => within(r.rel, at("src"))), [true, true, true, false]);
    assert.equal(folderOf(null, top), top);
  }
  assert.ok(!within("src-old/a", "src"));
});
