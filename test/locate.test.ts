import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { locate } from "../app/files.ts";
import { tmp } from "./helpers/tmp.ts";

function room() {
  const top = tmp("locate");
  const root = path.join(top, "project");
  fs.mkdirSync(path.join(root, "src", "deep"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "a.txt"), "abc");
  fs.mkdirSync(path.join(top, "project-other"));
  fs.writeFileSync(path.join(top, "secret"), "s");
  return { top, root };
}

test("a path is taken whole, or from the folder on show", () => {
  const { root } = room();
  const deep = { path: path.join("src", "deep"), file: null };
  assert.deepEqual(locate(root, "", path.join(root, "src", "deep")), deep);
  assert.deepEqual(locate(root, "", " src/deep/ "), deep);
  assert.deepEqual(locate(root, "src", "deep"), deep);
  assert.deepEqual(locate(root, "src/deep", ".."), { path: "src", file: null });
  assert.deepEqual(locate(root, "src", root), { path: "", file: null });
});

test("a file is its folder and its name", () => {
  const { root } = room();
  assert.deepEqual(locate(root, "", "src/a.txt"), { path: "src", file: { name: "a.txt", bytes: 3 } });
});

test("~ is the home folder", () => {
  assert.deepEqual(locate("~", "", "~"), { path: "", file: null });
});

test("nothing outside the group's folder is opened, or said to exist", () => {
  const { top, root } = room();
  fs.symlinkSync(top, path.join(root, "out"));
  for (const p of ["/", "..", "../secret", "../missing", path.join(top, "project-other"), "out", "out/secret"]) {
    assert.throws(() => locate(root, "", p), /outside this group's folder/, p);
  }
});

test("a folder reached by a link to it is still that folder", () => {
  const { top, root } = room();
  const link = path.join(top, "link");
  fs.symlinkSync(root, link);
  assert.equal(locate(root, "", path.join(link, "src")).path, "src");
  assert.equal(locate(link, "", path.join(root, "src")).path, "src");
});

test("/work is the folder in a sandboxed group, and only there", () => {
  const { root } = room();
  assert.equal(locate(root, "", "/work/src", { sandboxed: true }).path, "src");
  assert.equal(locate(root, "src", "/work", { sandboxed: true }).path, "");
  assert.throws(() => locate(root, "", "/work/../..", { sandboxed: true }), /outside/);
  assert.throws(() => locate(root, "", "/work/src"), /outside/);
});

test("what is not there is said plainly", () => {
  const { root } = room();
  assert.throws(() => locate(root, "", "nope"), /nothing at nope/);
  // Through a file is ENOTDIR on Linux, and nothing there on Windows.
  assert.throws(() => locate(root, "", "src/a.txt/x"), process.platform === "win32" ? /nothing at src\/a\.txt\/x/ : /Cannot open/);
});
