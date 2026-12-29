import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import * as files from "../app/files.ts";
import { tmp } from "./helpers/tmp.ts";

const sandbox = () => tmp("edit");
const put = (root: string, rel: string, text: string, mode?: number) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, mode ? { mode } : undefined);
  return abs;
};

test("reading for an edit gives the whole file, not a head of it", () => {
  const root = sandbox();
  const text = "line\n".repeat(80_000);          // well past the preview's 256 KB
  put(root, "big.txt", text);
  const r = files.readTextUnder(root, "big.txt");
  assert.equal(r.text, text);
  assert.equal(r.text.length, text.length);
  // The preview of the same file is cut short and says so, which is exactly
  // why editing cannot be built on it.
  const p = files.previewUnder(root, "big.txt");
  assert.ok(p.kind === "text");
  assert.equal(p.truncated, true);
  assert.ok(p.text.length < text.length);
});

test("a file too large to hold is refused rather than cut", () => {
  const root = sandbox();
  put(root, "huge.bin", "x".repeat(files.MAX_EDIT + 1));
  assert.throws(() => files.readTextUnder(root, "huge.bin"), /too large to edit/);
});

test("something that is not text is refused", () => {
  const root = sandbox();
  fs.writeFileSync(path.join(root, "a.bin"), Buffer.from([0x7f, 0x45, 0x4c, 0x00, 0x01]));
  assert.throws(() => files.readTextUnder(root, "a.bin"), /not a text file/);
  assert.throws(() => files.readTextUnder(root, "."), /that is a folder/);
});

test("a save replaces the file and leaves nothing behind", () => {
  const root = sandbox();
  put(root, "a.txt", "before");
  const { mtime } = files.readTextUnder(root, "a.txt");
  const r = files.writeTextUnder(root, "a.txt", "after", mtime);
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(path.join(root, "a.txt"), "utf8"), "after");
  // The temp file it writes through must not survive the rename.
  assert.deepEqual(fs.readdirSync(root), ["a.txt"]);
});

test("an executable file is still executable after a save", { skip: process.platform === "win32" && "Windows has no mode bits" }, () => {
  const root = sandbox();
  put(root, "run.sh", "#!/bin/sh\necho hi\n", 0o755);
  const { mtime } = files.readTextUnder(root, "run.sh");
  files.writeTextUnder(root, "run.sh", "#!/bin/sh\necho bye\n", mtime);
  assert.equal(fs.statSync(path.join(root, "run.sh")).mode & 0o777, 0o755);
});

test("a save onto someone else's change is refused, and can be forced", () => {
  const root = sandbox();
  const abs = put(root, "a.txt", "mine");
  const { mtime } = files.readTextUnder(root, "a.txt");

  // The shell next door writes the same file, two seconds on.
  const later = new Date(Date.now() + 2000);
  fs.writeFileSync(abs, "theirs");
  fs.utimesSync(abs, later, later);

  const refused = files.writeTextUnder(root, "a.txt", "mine again", mtime);
  assert.equal(refused.stale, true);
  assert.equal(fs.readFileSync(abs, "utf8"), "theirs");   // untouched

  // Without a version to check against, the save goes through.
  assert.equal(files.writeTextUnder(root, "a.txt", "mine again", null).ok, true);
  assert.equal(fs.readFileSync(abs, "utf8"), "mine again");
});

test("neither reading nor writing can leave the folder", () => {
  const root = sandbox();
  put(root, "in.txt", "inside");
  const outside = path.join(root, "..", `escape-${process.pid}.txt`);
  fs.writeFileSync(outside, "untouched");
  try {
    assert.throws(() => files.readTextUnder(root, `../${path.basename(outside)}`), /outside the folder/);
    assert.throws(() => files.writeTextUnder(root, `../${path.basename(outside)}`, "owned", null),
                  /outside the folder/);
    // A symlink pointing out is checked on the real path, so it cannot aim a
    // write at something the group does not contain.
    fs.symlinkSync(outside, path.join(root, "link.txt"));
    assert.throws(() => files.writeTextUnder(root, "link.txt", "owned", null), /outside the folder/);
    assert.equal(fs.readFileSync(outside, "utf8"), "untouched");
  } finally {
    fs.rmSync(outside, { force: true });
  }
});

test("one file has one real path, from a shell and from a group's folder", () => {
  const root = sandbox();
  const abs = put(root, "src/a.txt", "x"), key = abs.split(path.sep).join("/");   // a real path is always with /
  fs.symlinkSync(path.join(root, "src"), path.join(root, "ln"));
  type Session = Parameters<typeof files.where>[0];
  const at = (cwd: string, folder?: string) =>
    ({ cwd, ...(folder ? { sandbox: { image: "x", folder } } : {}) }) as unknown as Session;
  // What was typed does not depend on where the shell goes next.
  assert.deepEqual(files.where(at(path.join(root, "src")), "a.txt"), { real: key, path: abs });
  assert.deepEqual(files.where(at(root, root), "/work/ln/a.txt"), { real: key, path: "/work/src/a.txt" });
  assert.equal(files.where(at(root), "ln/a.txt").real, key);
  assert.deepEqual(files.whereUnder(root, "ln/a.txt"), { real: key, path: "ln/a.txt" });
  fs.unlinkSync(abs);
  assert.equal(files.whereUnder(root, "src/a.txt").real, key);
  assert.throws(() => files.whereUnder(root, "../x"), /outside/);
});
