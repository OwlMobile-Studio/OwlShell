import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { importsOf } from "../packaging/imports.js";

test("every way of asking for a module is seen", () => {
  assert.deepEqual(importsOf("a.js", `const a = require("a");\nfunction f() { return require('b/c'); }`), ["a", "b/c"]);
  assert.deepEqual(importsOf("a.ts", [
    `import a from "a";`, `import {\n  b,\n  type B,\n} from "b";`, `import "c";`,
    `export { d } from "d";`, `const e = await import("e");`,
  ].join("\n")).sort(), ["a", "b", "c", "d", "e"]);
});

test("a type that is gone when the app runs is not a need", () => {
  assert.deepEqual(importsOf("a.ts", `import type { A } from "a";\nlet b: typeof import("b");\nexport const from = "c";`), []);
});

// A renamed file is otherwise only missed when the line that asks for it runs,
// and Electron wants the ending of a .ts file, or of anything a .ts file
// imports, written out. The type check does not notice either.
test("every file the main process asks for is there, by its exact name", () => {
  const app = path.join(import.meta.dirname, "../app");
  const wrong = [];
  for (const f of fs.readdirSync(app, { recursive: true, encoding: "utf8" })) {
    if (!/\.[jt]s$/.test(f) || f.startsWith("renderer")) continue;
    const file = path.join(app, f);
    for (const dep of importsOf(f, fs.readFileSync(file, "utf8"))) {
      if (!dep.startsWith(".")) continue;
      try {
        if (f.endsWith(".ts")) assert(fs.statSync(path.join(path.dirname(file), dep)).isFile());
        else createRequire(file).resolve(dep);
      } catch { wrong.push(`${f}: ${dep}`); }
    }
  }
  assert.deepEqual(wrong, []);
});
