import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseProbe, parseAliases, kindOf, __script } from "../app/agents.ts";
import { tmp } from "./helpers/tmp.ts";

test("an alias is known by the program it ends up running", () => {
  assert.equal(kindOf("CLAUDE_CONFIG_DIR=~/.claude-quantm claude"), "claude");
  assert.equal(kindOf("env FOO=1 codex --full-auto"), "codex");
  assert.equal(kindOf("/home/me/.nvm/bin/gemini -y"), "gemini");
  assert.equal(kindOf("command claude"), "claude");
  assert.equal(kindOf("OPENCODE_CONFIG_DIR=~/x opencode --auto"), "opencode");
  assert.equal(kindOf("npx claude-thing"), null);
  assert.equal(kindOf("ls -la"), null);
  assert.equal(kindOf("echo claude"), null);
});

test("bash and zsh alias lists both parse", () => {
  const bash = "alias claude-quantm='CLAUDE_CONFIG_DIR=~/.claude-quantm claude'\nalias ll='ls -l'";
  const zsh = "claude-quantm='CLAUDE_CONFIG_DIR=~/.claude-quantm claude'\ncx=codex\nll='ls -l'";
  assert.deepEqual(parseAliases(bash), [{ name: "claude-quantm", kind: "claude" }]);
  assert.deepEqual(parseAliases(zsh), [{ name: "claude-quantm", kind: "claude" }, { name: "cx", kind: "codex" }]);
});

test("an alias named for the agent itself is not listed twice", () => {
  assert.deepEqual(parseAliases("alias claude='claude --verbose'"), []);
});

test("a name that is not a plain word is never offered to be typed", () => {
  assert.deepEqual(parseAliases("alias $(rm x)='claude'\nalias 'a b'='claude'"), []);
});

test("only marked lines count, whatever the rc files print", () => {
  const out = [
    "Welcome back!",
    "owl-agent:cmd:claude",
    "owl-agent:cmd:nonsense",
    "owl-agent:aliases",
    "alias cq='CLAUDE_CONFIG_DIR=/x claude'",
    "owl-agent:end",
    "owl-agent:cmd:codex",
    "owl-agent:cmd:opencode",
  ].join("\n");
  assert.deepEqual(parseProbe(out), [
    { name: "Claude", command: "claude", kind: "claude" },
    { name: "Codex", command: "codex", kind: "codex" },
    { name: "OpenCode", command: "opencode", kind: "opencode" },
    { name: "cq", command: "cq", kind: "claude" },
  ]);
});

test("the probe runs in a real bash and finds an alias from its rc file", { skip: process.platform === "win32" }, () => {
  const home = tmp("agents");
  fs.writeFileSync(path.join(home, ".bashrc"), "echo noise\nalias cq='FOO=1 claude'\n");
  const out = execFileSync("bash", ["-ic", __script], { env: { HOME: home, PATH: "/usr/bin:/bin" },
                                                       encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.deepEqual(parseProbe(out), [{ name: "cq", command: "cq", kind: "claude" }]);
});
