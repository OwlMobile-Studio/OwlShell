import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sources, parseHistory, history } from "../app/suggest.ts";
import { tmp } from "./helpers/tmp.ts";

test("history is newest first, once each, without times or control characters", () => {
  assert.deepEqual(parseHistory("#1700000000\nls\ngit status\nls\nbad\x1b[2J\n\n"), ["ls", "git status"]);
});

test("a missing history file is not an error", async () =>
  assert.deepEqual(await history("/nonexistent/history"), []));

test("the project's commands come first, the last used of them before the others", async () => {
  const { match } = await import("../app/renderer/src/features/terminal/match.ts");
  const commands = ["npm run dev", "npm run test"];
  assert.equal(match("npm r", { commands, history: ["npm run other"] }), "npm run dev");
  assert.equal(match("npm r", { commands, history: ["npm run other", "npm run test"] }), "npm run test");
  assert.equal(match("git", { commands, history: ["git push", "git pull"] }), "git push");
  for (const typed of ["", " ", " git", "git push", "x"]) {
    assert.equal(match(typed, { commands, history: ["git push"] }), null, JSON.stringify(typed));
  }
});

test("only commands that run from the folder itself are offered", async () => {
  const root = tmp("suggest");
  fs.mkdirSync(path.join(root, "sub"));
  fs.writeFileSync(path.join(root, "package.json"), '{"scripts":{"top":"x"}}');
  fs.writeFileSync(path.join(root, "sub", "package.json"), '{"scripts":{"deep":"x"}}');
  const { commands } = await sources(root);
  assert.ok(commands.some(c => c.includes("top")), JSON.stringify(commands));
  assert.ok(!commands.some(c => c.includes("deep")));
});
