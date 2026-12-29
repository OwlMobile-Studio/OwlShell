import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createUnder, freeIn, howToShow, measureUnder, placeUnder, previewUnder, renameUnder, removeUnder, nameOf } from "../app/files.ts";
import { tmp } from "./helpers/tmp.ts";

const room = () => tmp("manage");
const at = (root: string, ...p: string[]) => path.join(root, ...p);

test("a new file is created empty, and only where it was asked for", () => {
  const root = room();
  assert.deepEqual(createUnder(root, "", "notes.md"), { ok: true, name: "notes.md" });
  assert.equal(fs.readFileSync(at(root, "notes.md"), "utf8"), "");

  fs.mkdirSync(at(root, "sub"));
  createUnder(root, "sub", "deep.txt");
  assert.ok(fs.existsSync(at(root, "sub", "deep.txt")));
});

test("a name already in use is refused, and what was there is untouched", () => {
  const root = room();
  fs.writeFileSync(at(root, "a.txt"), "mine\n");
  assert.throws(() => createUnder(root, "", "a.txt"), /already something called/);
  assert.equal(fs.readFileSync(at(root, "a.txt"), "utf8"), "mine\n");

  fs.writeFileSync(at(root, "b.txt"), "theirs\n");
  assert.throws(() => renameUnder(root, "a.txt", "b.txt"), /already something called/);
  assert.equal(fs.readFileSync(at(root, "b.txt"), "utf8"), "theirs\n");
  assert.ok(fs.existsSync(at(root, "a.txt")), "and the one being renamed stays put");
});

test("renaming works for a folder as well as a file", () => {
  const root = room();
  fs.mkdirSync(at(root, "old"));
  fs.writeFileSync(at(root, "old", "inside.txt"), "still here\n");
  renameUnder(root, "old", "new");
  assert.equal(fs.readFileSync(at(root, "new", "inside.txt"), "utf8"), "still here\n");

  fs.writeFileSync(at(root, "x.txt"), "x\n");
  renameUnder(root, "x.txt", "y.txt");
  assert.ok(!fs.existsSync(at(root, "x.txt")) && fs.existsSync(at(root, "y.txt")));
});

test("renaming keeps a thing where it was, never moving it elsewhere", () => {
  const root = room();
  fs.mkdirSync(at(root, "sub"));
  fs.writeFileSync(at(root, "sub", "a.txt"), "a\n");
  renameUnder(root, "sub/a.txt", "b.txt");
  assert.ok(fs.existsSync(at(root, "sub", "b.txt")), "renamed beside itself");
  assert.ok(!fs.existsSync(at(root, "b.txt")), "and not at the root");
});

test("a name that is a path, or no name at all, is not a name", () => {
  const root = room();
  for (const bad of ["a/b", "a\\b", "..", ".", "", "   ", null, "x".repeat(300)]) {
    assert.throws(() => nameOf(bad), Error, `nameOf ${JSON.stringify(bad)}`);
    assert.throws(() => createUnder(root, "", bad), Error, `create ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(fs.readdirSync(root), []);
});

test("nothing reaches outside the folder, symlinks included", () => {
  const root = room(), away = room();
  fs.writeFileSync(at(away, "secret.txt"), "not yours\n");
  fs.symlinkSync(away, at(root, "out"));

  assert.throws(() => createUnder(root, "../", "x.txt"), /outside the folder/);
  assert.throws(() => removeUnder(root, "out/secret.txt"), /outside the folder/);
  assert.throws(() => renameUnder(root, "out/secret.txt", "mine.txt"), /outside the folder/);
  assert.equal(fs.readFileSync(at(away, "secret.txt"), "utf8"), "not yours\n");
});

test("a file goes, and so does an empty folder", () => {
  const root = room();
  fs.writeFileSync(at(root, "a.txt"), "a\n");
  removeUnder(root, "a.txt");
  assert.ok(!fs.existsSync(at(root, "a.txt")));

  fs.mkdirSync(at(root, "empty"));
  removeUnder(root, "empty");
  assert.ok(!fs.existsSync(at(root, "empty")));
});

test("a folder with anything in it is kept, and says how much", () => {
  const root = room();
  fs.mkdirSync(at(root, "full"));
  fs.writeFileSync(at(root, "full", "a.txt"), "a\n");
  fs.writeFileSync(at(root, "full", "b.txt"), "b\n");

  assert.throws(() => removeUnder(root, "full"), /still has 2 items/);
  assert.ok(fs.existsSync(at(root, "full", "a.txt")), "and keeps what is in it");
  // One reads as one.
  fs.unlinkSync(at(root, "full", "b.txt"));
  assert.throws(() => removeUnder(root, "full"), /still has 1 item in it/);
});

test("deleting a link removes the link, not what it points at", () => {
  const root = room(), away = room();
  fs.writeFileSync(at(away, "real.txt"), "keep me\n");
  fs.symlinkSync(at(away, "real.txt"), at(root, "pointer"));

  removeUnder(root, "pointer");
  assert.ok(!fs.existsSync(at(root, "pointer")));
  assert.equal(fs.readFileSync(at(away, "real.txt"), "utf8"), "keep me\n");
});

test("the group's own folder cannot be renamed or deleted", () => {
  const root = room();
  assert.throws(() => removeUnder(root, ""), /the folder itself/);
  assert.throws(() => renameUnder(root, "", "elsewhere"), /the folder itself/);
  assert.ok(fs.existsSync(root));
});

// A file carried in from a server lands in the folder it was dropped on. The
// window names a group and a path inside it, so the fence is the same one.
test("a file brought in from elsewhere is placed inside the folder", () => {
  const root = room(), away = room();
  fs.mkdirSync(at(root, "sub"));

  assert.equal(placeUnder(root, "", "notes.md"), at(root, "notes.md"));
  assert.equal(placeUnder(root, "sub", "notes.md"), at(root, "sub", "notes.md"));
  // Nothing is made: whoever writes it opens it exclusively, and that is what
  // refuses a name in use.
  assert.deepEqual(fs.readdirSync(at(root, "sub")), []);

  // A server chose the name, so it is cleaned up like a typed one, and no
  // path of any shape reaches out of the folder.
  for (const bad of ["a/b", "a\\b", "..", ".", "", null]) {
    assert.throws(() => placeUnder(root, "", bad), Error, `placeUnder ${JSON.stringify(bad)}`);
  }
  assert.throws(() => placeUnder(root, "../", "x.txt"), /outside the folder/);

  fs.symlinkSync(away, at(root, "out"));
  assert.throws(() => placeUnder(root, "out", "x.txt"), /outside the folder/);
});

// What is said before a folder is copied has to be what goes: the count and
// the copy come from one walk. See docs/ssh.md section 7a.
test("a folder is counted the way it will be copied", () => {
  const root = room(), away = room();
  fs.mkdirSync(at(root, "p/src/deep"), { recursive: true });
  fs.mkdirSync(at(root, "p/.git/objects"), { recursive: true });
  fs.writeFileSync(at(root, "p/read.me"), "12345");          // 5 bytes
  fs.writeFileSync(at(root, "p/.env"), "123");               // 3
  fs.writeFileSync(at(root, "p/src/deep/a.ts"), "1234");     // 4
  fs.writeFileSync(at(root, "p/.git/objects/pack"), "never mind this one");
  fs.writeFileSync(at(away, "elsewhere.txt"), "not counted");
  fs.symlinkSync(away, at(root, "p/out"));

  const m = measureUnder(root, "p");
  assert.equal(m.name, "p");
  assert.equal(m.files, 3, "the three ordinary files, dotfile included");
  assert.equal(m.bytes, 12, "and nothing from .git or through the link");
  assert.equal(m.dirs, 2, "src and src/deep");
  assert.equal(m.links, 1);
  assert.equal(m.git, true, "so that the window can say .git is not sent");
});

test("a folder to count is a folder, and one inside the group's own", () => {
  const root = room();
  fs.writeFileSync(at(root, "a.txt"), "x");
  assert.throws(() => measureUnder(root, "a.txt"), /not a folder/);
  assert.throws(() => measureUnder(root, "../"), /outside the folder/);
  assert.throws(() => measureUnder(root, "nope"), Error);

  // An empty one is not an error: it is nothing to send, and says so.
  fs.mkdirSync(at(root, "empty"));
  assert.deepEqual(measureUnder(root, "empty"),
                   { name: "empty", files: 0, dirs: 0, bytes: 0, links: 0, odd: 0, git: false });
});

test("a download that asks nothing takes a name that is free", () => {
  const dir = tmp("free");
  const next = (name: string) => {
    const at = freeIn(dir, name);
    fs.writeFileSync(at, "", { flag: "wx" });
    return path.relative(dir, at);
  };
  assert.deepEqual([next("a.txt"), next("a.txt"), next("a.txt")], ["a.txt", "a (1).txt", "a (2).txt"]);
  assert.deepEqual([next(".env"), next(".env")], [".env", ".env (1)"]);
  assert.throws(() => freeIn(dir, "../a.txt"));
});

test("the file manager opens a folder and points at a file, inside the group only", () => {
  const root = fs.realpathSync(room());
  fs.mkdirSync(at(root, "sub"));
  fs.mkdirSync(at(root, "Some.app"));
  fs.writeFileSync(at(root, "a.txt"), "");
  assert.deepEqual(howToShow(root, ""), { abs: root, open: true });
  assert.deepEqual(howToShow(root, "sub"), { abs: at(root, "sub"), open: true });
  assert.deepEqual(howToShow(root, "a.txt"), { abs: at(root, "a.txt"), open: false });
  // On a Mac that folder is a program, and opening it would run it.
  assert.equal(howToShow(root, "Some.app", "darwin").open, false);
  assert.equal(howToShow(root, "Some.app", "linux").open, true);
  assert.throws(() => howToShow(root, "../"), /outside the folder/);
});

test("a picture is sent whole only where that is asked for", () => {
  const root = room(), bytes = Buffer.alloc(800 * 1024, 7);
  fs.writeFileSync(at(root, "a.jpg"), bytes);
  const r = previewUnder(root, "a.jpg", { whole: true });
  assert.ok(r.kind === "image" && r.full && r.mime === "image/jpeg" && r.data === bytes.toString("base64"));
  // Without it, as for another device, it has to fit the relay.
  assert.throws(() => previewUnder(root, "a.jpg"), /no image support/);
});
