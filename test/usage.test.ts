import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import * as U from "../app/usage.ts";

const HOME = "/home/nobody-here";
const shell = (aliases: Record<string, string> = {}, env = {}) => ({ env: { PATH: "/bin", ...env }, aliases: new Map(Object.entries(aliases)) });
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));

test("an alias with a config folder is an account of its own", () => {
  const sh = shell({ "claude-two": 'CLAUDE_CONFIG_DIR="$HOME/.claude-two" claude' });
  const list = U.accountsOf([{ name: "Claude", command: "claude" }, { name: "two", command: "claude-two --resume" },
    { name: "Yolo", command: "claude --yolo" }, { name: "Codex", command: "codex" }, { name: "Gemini", command: "gemini" }], sh, HOME);
  assert.deepEqual(list.map(a => [a.name, a.id, a.dir]), [
    // An account is told by its folder as the system spells it.
    ["Claude", `claude:${path.resolve(HOME, ".claude")}`, null],
    ["two", `claude:${path.resolve(HOME, ".claude-two")}`, `${HOME}/.claude-two`],
    ["Codex", `codex:${path.resolve(HOME, ".codex")}`, null]]);
});

test("an alias of the program's own name is followed once", () => {
  assert.equal(U.resolve("claude", shell({ claude: "CLAUDE_CONFIG_DIR=~/x claude" }), HOME)?.dir, `${HOME}/x`);
});

test("what cannot be worked out gets no account", () => {
  assert.equal(U.resolve("CLAUDE_CONFIG_DIR=$(pick) claude", shell(), HOME), null);
  assert.equal(U.resolve("CLAUDE_CONFIG_DIR=$HOMER/x claude", shell(), HOME), null);
  assert.equal(U.resolve("ANTHROPIC_BASE_URL=http://x claude", shell(), HOME), null);
  assert.equal(U.resolve("my-script", shell(), HOME), null);
});

test("the default account leaves the variable unset", () => {
  assert.ok(!("CLAUDE_CONFIG_DIR" in U.envFor({ kind: "claude", dir: null }, { PATH: "/bin" })));
  assert.equal(U.envFor({ kind: "codex", dir: "/c" }, {}).CODEX_HOME, "/c");
});

const NOW = new Date(2026, 11, 24, 8, 0).getTime();
const answer = (result: unknown) => JSON.stringify({ local_command: "usage", result });

test("Claude Code's answer is read", () => {
  const { windows } = U.parseClaude(answer(["You are currently using your subscription", "",
    "Current session: 2% used · 14m of 5h · resets Dec 24, 12:50pm (Asia/Bangkok)",
    "Current week (all models): 20% used · day 6 of 7 · resets Dec 26, 3am (Asia/Bangkok)",
    "  84%  Start fresh"].join("\n")), NOW, "Asia/Bangkok");
  assert.deepEqual(windows, [
    { label: "5h", used: 2, resets: new Date(2026, 11, 24, 12, 50).getTime() },
    { label: "week", used: 20, resets: new Date(2026, 11, 26, 3).getTime() }]);
  assert.deepEqual(U.parseClaude(answer("Current session: 0% used")).windows, [{ label: "5h", used: 0, resets: null }]);
});

test("words it does not know give no number", () => {
  assert.deepEqual(U.parseClaude(answer("Session usage is 14 percent")).windows, []);
  assert.equal(U.parseClaude(JSON.stringify({ result: "Current session: 5% used" })).unsupported, true);
  assert.throws(() => U.parseClaude("not json"));
});

test("a reset time in another zone is not guessed, and January follows December", () => {
  assert.equal(U.resetTime("Dec 26, 3am (Europe/Paris)", NOW, "Asia/Bangkok"), null);
  assert.equal(U.resetTime("Jan 2, 12am (Asia/Bangkok)", NOW, "Asia/Bangkok"), new Date(2027, 0, 2).getTime());
});

test("Codex's answer is read", () => {
  assert.deepEqual(U.parseCodex({ rateLimits: { primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 10 },
    secondary: { usedPercent: 95, windowDurationMins: 10080, resetsAt: null } } }).windows,
    [{ label: "5h", used: 0, resets: 10000 }, { label: "week", used: 95, resets: null }]);
  assert.deepEqual(U.parseCodex({ rateLimits: {} }).windows, []);
});

type Options = ConstructorParameters<typeof U.Usage>[0];
function make(over: Partial<Options> = {}) {
  const asked: string[] = [], prefs = { on: true };
  const id = U.accountId("claude", null), codex = U.accountId("codex", null);
  const u = new U.Usage({ enabled: () => prefs.on, agents: () => [{ name: "Claude", command: "claude" }, { name: "Codex", command: "codex" }],
    shell: "sh", sessionPid: s => Number(s), under: () => id, lookup: async () => shell(),
    fetch: async a => { asked.push(a.kind); return { windows: [{ label: "5h", used: 1, resets: null }] }; }, ...over });
  return { u, asked, prefs, id, codex };
}

test("asked once at the start, then after a turn but not too often", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const { u, asked } = make();
  await u.start(); await settle();
  assert.deepEqual(asked, ["claude", "codex"]);
  u.working(["1"]); u.working([]); u.working(["1"]); u.working([]);
  await settle();
  assert.equal(asked.length, 2, "too soon");
  t.mock.timers.tick(U.GAP_MS); await settle();
  assert.deepEqual(asked.slice(2), ["claude"], "once, for that account only");
  t.mock.timers.tick(U.BUSY_MS * 5); await settle();
  assert.equal(asked.length, 3, "nothing while no agent works");
  u.working(["1"]);
  t.mock.timers.tick(U.BUSY_MS); await settle();
  assert.equal(asked.length, 4, "during a long turn");
  u.stop();
});

test("asked once when a limit resets", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  let n = 0;
  const { u } = make({ agents: () => [{ name: "Claude", command: "claude" }],
    fetch: async () => { n++; return { windows: [{ label: "5h", used: 1, resets: NOW + 60_000 }] }; } });
  await u.start(); await settle();
  t.mock.timers.tick(90_000); await settle();
  assert.equal(n, 2);
  t.mock.timers.tick(3600_000); await settle();
  assert.equal(n, 2);
  u.stop();
});

test("a failure keeps the last numbers and says so", async () => {
  let bad = false;
  const { u, id } = make({ fetch: async () => { if (bad) throw new Error("x"); return { windows: [{ label: "5h", used: 7, resets: null }] }; } });
  await u.start(); await u.line;
  bad = true;
  await u.refresh(id);
  assert.equal(u.list()[0].windows[0].used, 7);
  assert.equal(u.list()[0].failed, true);
  u.stop();
});

test("a version that took it for a prompt is never asked again", async () => {
  let n = 0;
  const { u, id } = make({ agents: () => [{ name: "C", command: "claude" }], fetch: async () => { n++; return { unsupported: true, windows: [] }; } });
  await u.start(); await u.line;
  await u.refresh(id);
  assert.equal(n, 1);
  assert.deepEqual(u.list(), []);
  u.stop();
});

test("switched off, nothing is asked", async () => {
  const { u, asked, prefs, id } = make();
  prefs.on = false;
  await u.start(); u.refresh(id); u.working(["1"]); u.working([]);
  await settle();
  assert.deepEqual(asked, []);
  assert.deepEqual(u.list(), []);
});

test("the bar is for the fullest limit", async () => {
  const { fullest, level } = await import("../app/renderer/src/features/settings/usage.ts");
  assert.equal(fullest([3, 95].map(used => ({ label: "5h", used, resets: null }))).used, 95);
  assert.deepEqual([74, 75, 90].map(level), ["", "warn", "full"]);
});
