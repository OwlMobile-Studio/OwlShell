import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SafeFile } from "../app/safefile.ts";
import { tmp } from "./helpers/tmp.ts";

function setup(t: TestContext) {
  const dir = tmp("safe");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "in", "settings.json");
  const json = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  return { file, bak: `${file}.bak`, json };
}

test("the version before is kept, and nothing half written is left", t => {
  const { file, bak, json } = setup(t);
  const f = new SafeFile(file);
  assert.equal(f.read(), null);
  f.write({ n: 1 });
  assert.equal(fs.existsSync(bak), false);
  f.write({ n: 2 });
  assert.deepEqual([json(file), json(bak)], [{ n: 2 }, { n: 1 }]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["settings.json", "settings.json.bak"]);
});

test("a broken file is read from the backup, and does not replace it", t => {
  const { file, bak, json } = setup(t);
  const f = new SafeFile(file);
  f.write({ n: 1 });
  f.write({ n: 2 });
  for (const broken of ['{"n": 2, "gro', "", "null", "[]"]) {
    fs.writeFileSync(file, broken);
    const again = new SafeFile(file);
    assert.deepEqual(again.read(), { n: 1 });
    again.write({ n: 3 });
    assert.deepEqual([json(file), json(bak)], [{ n: 3 }, { n: 1 }]);
  }
});

test("both broken is nothing, and a removed file starts afresh", t => {
  const { file, bak } = setup(t);
  const f = new SafeFile(file);
  f.write({ n: 1 });
  f.write({ n: 2 });
  fs.rmSync(file);
  assert.equal(new SafeFile(file).read(), null);
  fs.writeFileSync(file, "{");
  fs.writeFileSync(bak, "{");
  assert.equal(new SafeFile(file).read(), null);
});

test("what was removed on purpose is not in the backup", t => {
  const { file, bak } = setup(t);
  const f = new SafeFile(file);
  f.write({ last: "secret" });
  f.write({}, true);
  assert.ok(!fs.readFileSync(bak, "utf8").includes("secret"));
});

test("a link to a file kept elsewhere stays one", { skip: process.platform === "win32" }, t => {
  const { file, json } = setup(t);
  const real = path.join(path.dirname(path.dirname(file)), "real.json");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(real, "{}");
  fs.symlinkSync(real, file);
  new SafeFile(file).write({ n: 1 });
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.deepEqual(json(real), { n: 1 });
});
