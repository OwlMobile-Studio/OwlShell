import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { list, isSafe, projectRoot, globToRegExp } from "../app/run/index.ts";
import { shellArg } from "../app/run/detect/util.ts";
import { FIXTURES } from "./fsContext.ts";
import { tmp } from "./helpers/tmp.ts";

const POSIX = process.platform !== "win32";
function project(files: Record<string, string>) {
  const dir = tmp("run");
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });
const commands = (r: Pick<Awaited<ReturnType<typeof list>>, "targets">) => r.targets.map(t => t.command);

test("a quoted argument reaches the program unchanged and runs nothing", { skip: !POSIX }, () => {
  for (const name of ["$(touch x)", "`id`", "a'b", "a\"b", "a; b", "$HOME", "a && b", "!!", "a\\b", "*"]) {
    const cmd = `printf %s ${shellArg(name)}`;
    for (const sh of ["sh", "bash"]) assert.equal(execFileSync(sh, ["-c", cmd], { encoding: "utf8" }), name);
    assert.ok(isSafe(`npm run ${shellArg(name)}`), name);
  }
});

test("a command with anything live outside quotes is refused", { skip: !POSIX }, () => {
  for (const c of ["npm run $(id)", "npm run \"a\"", "go run ./a;id", "a | b", "a > b", "a\nb", "a 'b\nc'",
                   "a 'b\x1b[2J'", "a && b && c", "a 'b\u202ec'", "a `b`", "a 'b' $c", "a 'b"]) {
    assert.ok(!isSafe(c), JSON.stringify(c));
  }
  for (const c of ["npm run dev", "cd src && python3 -m tool", "./gradlew :app:bootRun", "go test ./..."]) assert.ok(isSafe(c), c);
});

test("every command from every sample project passes that check", async () => {
  let n = 0;
  for (const f of fs.readdirSync(FIXTURES)) {
    for (const t of (await list(path.join(FIXTURES, f), path.join(FIXTURES, f))).targets) { assert.ok(isSafe(t.command)); n++; }
  }
  assert.ok(n > 100, `only ${n}`);
});

test("hostile names in unquoted places come out quoted", { skip: !POSIX }, async () => {
  const dir = project({
    "package.json": pkg({ "$(touch pwned)": "x" }),
    "go.mod": "module m\n", "cmd/$(id)/main.go": "package main\nfunc main() {}\n",
    "pom.xml": "<project><packaging>pom</packaging><modules><module>a;id</module></modules></project>",
    "a;id/pom.xml": "<project><build><plugins><plugin><artifactId>jetty-maven-plugin</artifactId></plugin></plugins></build></project>",
  });
  const c = commands(await list(dir, dir));
  assert.ok(c.includes("npm run '$(touch pwned)'"), c.join("\n"));
  assert.ok(c.includes("go run './cmd/$(id)'"), c.join("\n"));
  assert.ok(c.includes("mvn -pl 'a;id' jetty:run"), c.join("\n"));
});

test("the project around a folder, with what is nearest first", async () => {
  const dir = project({ ".git/HEAD": "", "package.json": pkg({ root: "x" }),
    "web/package.json": pkg({ web: "x" }), "web/src/a.js": "", "node_modules/z/package.json": pkg({ no: "x" }) });
  const r = await list(path.join(dir, "web/src"));
  assert.equal(r.root, dir);
  assert.deepEqual(commands(r), ["npm run web", "npm run root"]);
});

test("a project deeper than the scan goes is still found from inside it", async () => {
  const deep = "a/b/c/d/e/f/g";
  const dir = project({ ".git/HEAD": "", [`${deep}/package.json`]: pkg({ deep: "x" }) });
  assert.deepEqual(commands(await list(path.join(dir, deep))), ["npm run deep"]);
});

test("the home folder is not scanned", () => {
  const home = fs.realpathSync(os.homedir());
  assert.deepEqual(projectRoot(home), { root: home, depth: 0 });
  assert.equal(projectRoot(path.parse(home).root).depth, 0);
});

test("a bounded search neither climbs out nor follows links out", { skip: !POSIX }, async () => {
  const dir = project({ ".git/HEAD": "", "package.json": pkg({ outside: "x" }), "box/Makefile": "inside:\n\ttrue\n" });
  fs.symlinkSync(path.join(dir, "package.json"), path.join(dir, "box/package.json"));
  fs.writeFileSync(path.join(dir, "box/pom.xml"), "<project><modules><module>..</module></modules></project>");
  const r = await list(path.join(dir, "box"), path.join(dir, "box"));
  assert.equal(r.root, path.join(dir, "box"));
  assert.ok(!commands(r).some(c => c.includes("outside") || c.includes("..")), commands(r).join("\n"));
  assert.ok(commands(r).includes("make inside"));
  await assert.rejects(list(dir, path.join(dir, "box")));
});

test("globs", () => {
  const m = (g: string, p: string) => globToRegExp(g).test(p);
  assert.ok(m("**/package.json", "package.json") && m("**/package.json", "a/b/package.json"));
  assert.ok(m("**/*.{csproj,fsproj}", "a/b.fsproj") && !m("**/*.{csproj,fsproj}", "a/b.vbproj"));
  assert.ok(m("*.py", "a.py") && !m("*.py", "a/b.py") && !m("**/a.py", "xa.py"));
});
