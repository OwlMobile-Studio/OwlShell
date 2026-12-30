import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_MESSAGE, OwlTabs } from "../app/owltabs/index.ts";
import { replyTo } from "../app/owltabs/reply.ts";
import type { LinkAsk } from "../app/types/ipc.ts";
import { tmp } from "./helpers/tmp.ts";

const made: OwlTabs[] = [];
after(() => { for (const o of made) o.stop(); });

function bench() {
  const now = { allowed: true, locked: false }, asked: [string, LinkAsk][] = [], back: string[] = [];
  const dir = path.join(tmp("tabs"), "it's");
  const owl = new OwlTabs({ dir, allowed: g => g === "g" && now.allowed, locked: () => now.locked, back: s => { back.push(s); },
                            window: async (s, what) => { asked.push([s, what]); return { text: `did ${what.what}` }; } });
  made.push(owl);
  const job = owl.begin("g");
  job.started("7");
  const token = job.env.OWL_TABS_TOKEN;
  return { now, asked, back, owl, job, token, dir, call: (tool: string, args: object = {}) => owl.answer({ token, tool, args }) };
}

test("only a tab that was given the tools can use them, and only while its group allows it", async () => {
  const b = bench();
  assert.deepEqual(await b.call("tabs"), { text: "did tabs" });
  assert.deepEqual(await b.call("send", { tab: " Fox ", message: "draw" }), { text: "did send" });
  assert.deepEqual(b.asked.at(-1), ["7", { what: "send", tab: "Fox", message: "draw" }]);
  const n = b.asked.length;
  for (const bad of [null, {}, { token: "x", tool: "tabs" }, [1]]) assert.ok("error" in await b.owl.answer(bad));
  assert.ok("error" in await b.call("close", { tab: "Fox" }));
  assert.ok("error" in await b.call("send", { tab: "Fox", message: "  " }));
  assert.ok("error" in await b.call("send", { tab: "Fox", message: "x".repeat(MAX_MESSAGE + 1) }));
  b.now.allowed = false;
  assert.ok("error" in await b.call("tabs"));
  b.now.allowed = true;
  b.job.end();
  assert.ok("error" in await b.call("tabs"));
  assert.equal(b.asked.length, n);
});

test("while locked nothing is passed on, and Claude hears of it once you are back", async () => {
  const b = bench();
  b.owl.unlocked();
  assert.deepEqual(b.back, []);
  b.now.locked = true;
  assert.match(((await b.call("send", { tab: "a", message: "b" })) as { error: string }).error, /locked/);
  assert.equal(b.asked.length, 0);
  b.now.locked = false;
  b.owl.unlocked(); b.owl.unlocked();
  assert.deepEqual(b.back, ["7"]);
});

test("Claude is started with the tools, and neither the socket nor the token is in the file", () => {
  const b = bench(), line = b.owl.line("7", "CLAUDE_CONFIG_DIR=~/x claude --resume 1");
  assert.equal(line, `CLAUDE_CONFIG_DIR=~/x claude --resume 1 --mcp-config '${path.join(b.dir, "owl-tabs.json").replace("'", "'\\''")}' --allowedTools mcp__owl-tabs`);
  assert.equal(b.owl.line("8", "claude"), "claude");
  for (const c of ["claude; ls", "claude | tee x", "claude && ls", "claude\nls"]) assert.equal(b.owl.line("7", c), c);
  const said = fs.readFileSync(path.join(b.dir, "owl-tabs.json"), "utf8");
  assert.ok(!said.includes(b.token) && !said.includes(b.job.env.OWL_TABS_SOCK));
});

test("the program that Claude starts speaks to OwlShell", async () => {
  const b = bench();
  const p = spawn(process.execPath, [path.join(import.meta.dirname, "../app/owltabs/server.ts")], { env: { ...process.env, ...b.job.env }, stdio: ["pipe", "pipe", "inherit"] });
  let out = "";
  p.stdout.setEncoding("utf8").on("data", d => { out += d; });
  const ask = (m: object) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  ask({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  ask({ method: "notifications/initialized" });
  ask({ id: 2, method: "tools/list" });
  ask({ id: 3, method: "tools/call", params: { name: "tabs", arguments: {} } });
  ask({ id: 4, method: "tools/call", params: { name: "nothing" } });
  while (out.split("\n").length < 5) await new Promise(r => setTimeout(r, 20));
  p.stdin.end();
  const said = Object.fromEntries(out.trim().split("\n").map(l => JSON.parse(l)).map(m => [m.id, m.result]));
  assert.match(said[1].instructions, /Never wait/);
  assert.deepEqual(said[2].tools.map((t: { name: string }) => t.name), ["tabs", "open", "send", "read"]);
  assert.equal(said[3].content[0].text, "did tabs");
  assert.equal(said[4].isError, true);
});

// ---- the reply ---------------------------------------------------------------
const TAG = "owl-abcdefghijkl", OTHER = "owl-mnopqrstuvwx";
const lines = (...all: object[]) => all.map(l => JSON.stringify(l) + "\n").join("");
const codex = (home: string, name: string, tag: string, source: string | null, ...events: object[]) => {
  const dir = path.join(home, "sessions/2026/12/29");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-${name}.jsonl`);
  fs.writeFileSync(file, lines({ type: "session_meta", payload: { thread_source: source } }, { type: "event_msg", payload: { type: "task_complete", last_agent_message: "from before" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ text: `[${tag}] draw` }] } }, ...events.map(payload => ({ type: "event_msg", payload }))));
  return file;
};
const over = (text: string) => ({ type: "task_complete", last_agent_message: text });

test("of several Codex in one folder, each reply is of the one with the tag", async () => {
  const home = tmp("codex");
  codex(home, "a", TAG, "user", { type: "task_started" }, over("a fox"), over("something you asked after that"));
  codex(home, "b", OTHER, "user", over("an owl"));
  codex(home, "c", TAG, "subagent", over("a copy of its own"));
  assert.deepEqual(await replyTo("codex", home, TAG, 0), { text: "a fox" });
  assert.deepEqual(await replyTo("codex", home, OTHER, 0), { text: "an owl" });
  assert.equal(await replyTo("codex", home, "owl-zzzzzzzzzzzz", 0), null);
  assert.equal(await replyTo("codex", home, "../x", 0), null);
  assert.equal(await replyTo("codex", home, TAG, Date.now() + 60_000), null);        // not written to since
});

test("a turn that is not over has no reply yet, and one that was stopped says so", async () => {
  const home = tmp("codex");
  const file = codex(home, "a", TAG, null, { type: "task_started" });
  assert.equal(await replyTo("codex", home, TAG, 0), null);
  fs.appendFileSync(file, lines({ type: "event_msg", payload: { type: "turn_aborted" } }));
  assert.deepEqual(await replyTo("codex", home, TAG, 0), { stopped: true });
});

test("the tag is found where two parts of a big file meet", async () => {
  const home = tmp("codex"), file = codex(home, "a", OTHER, "user");
  const head = lines({ type: "session_meta", payload: { thread_source: "user" } });
  fs.writeFileSync(file, head + "x".repeat((4 << 20) - head.length - 5) + TAG + "\n" + lines({ type: "event_msg", payload: over("found") }));
  assert.deepEqual(await replyTo("codex", home, TAG, 0), { text: "found" });
});

test("Claude's reply is its last message, without what its own helpers said", async () => {
  const home = tmp("claude"), dir = path.join(home, "projects/-x");
  fs.mkdirSync(dir, { recursive: true });
  const says = (id: string, stop: string | null, text: string, more = {}) => ({ type: "assistant", ...more, message: { id, stop_reason: stop, content: [{ type: "text", text }] } });
  fs.writeFileSync(path.join(dir, "1.jsonl"), lines({ type: "user", message: { content: `[${TAG}] draw` } }, says("1", "tool_use", "I look first"),
    says("9", "end_turn", "aside", { isSidechain: true }), says("2", null, "Done."), says("2", "end_turn", "See a.png"), says("3", "end_turn", "later")));
  assert.deepEqual(await replyTo("claude", home, TAG, 0), { text: "Done.\n\nSee a.png" });
});

// ---- OpenCode, which has them all in one database ----------------------------
function openCode() {
  const file = path.join(tmp("opencode"), "opencode.db"), db = new DatabaseSync(file);
  db.exec(`CREATE TABLE session_v2 (id text PRIMARY KEY, parent_id text, fork_session_id text);
    CREATE TABLE session_message (id text PRIMARY KEY, session_id text, type text, seq integer, time_created integer, data text);
    CREATE TABLE session_part (message_id text, ordinal integer, type text, data text)`);
  let n = 0;
  return {
    file, close: () => db.close(),
    session: (id: string, parent: string | null = null, fork: string | null = null) => { db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?)").run(id, parent, fork); },
    add: (session: string, type: string, data: object, ...said: string[]) => {
      const id = `msg_${++n}`;
      db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)").run(id, session, type, n, 1000 + n, JSON.stringify(data));
      const part = db.prepare("INSERT INTO session_part VALUES (?, ?, ?, ?)");
      part.run(id, 0, "reasoning", JSON.stringify({ text: "I think" }));
      said.forEach((text, i) => part.run(id, i + 1, "text", JSON.stringify({ text })));
    },
  };
}
const asks = (tag: string) => ({ text: `[${tag}] draw` });

test("OpenCode's reply is its last message of the turn, from the conversation with the tag", async () => {
  const o = openCode();
  o.session("a"); o.session("b"); o.session("part", "a"); o.session("copy", null, "a");
  o.add("a", "assistant", {}, "from before"); o.add("a", "idle", { outcome: "succeeded" });
  o.add("part", "user", asks(TAG)); o.add("part", "assistant", {}, "of a part"); o.add("part", "idle", { outcome: "succeeded" });
  o.add("copy", "user", asks(TAG)); o.add("copy", "assistant", {}, "of a copy"); o.add("copy", "idle", { outcome: "succeeded" });
  o.add("a", "user", asks(TAG)); o.add("a", "assistant", {}, "I look first");
  assert.equal(await replyTo("opencode", o.file, TAG, 0), null, "not over");
  o.add("b", "user", asks(OTHER)); o.add("b", "assistant", {}, "an owl"); o.add("b", "idle", { outcome: "succeeded" });
  o.add("a", "assistant", {}, "Done.", "See a.png"); o.add("a", "idle", { outcome: "succeeded" });
  o.add("a", "assistant", {}, "later"); o.add("a", "idle", { outcome: "succeeded" });
  assert.deepEqual(await replyTo("opencode", o.file, TAG, 0), { text: "Done.\n\nSee a.png" });
  assert.deepEqual(await replyTo("opencode", o.file, OTHER, 0), { text: "an owl" });
  assert.equal(await replyTo("opencode", o.file, TAG, 99_999), null, "from before it was sent");
  o.close();
});

test("a turn of OpenCode that was stopped or failed is told from one that is done", async () => {
  const o = openCode();
  o.session("a");
  o.add("a", "user", asks(TAG)); o.add("a", "idle", { outcome: "interrupted" });
  o.add("a", "user", asks(OTHER)); o.add("a", "idle", { outcome: "failed", error: { message: "Your credit is used up" } });
  assert.deepEqual(await replyTo("opencode", o.file, TAG, 0), { stopped: true });
  assert.deepEqual(await replyTo("opencode", o.file, OTHER, 0), { failed: "Your credit is used up" });
  o.close();
});

test("a database that is not there, or is laid out in another way, has no reply and is not made", async () => {
  const no = path.join(tmp("opencode"), "no.db");
  assert.equal(await replyTo("opencode", no, TAG, 0), null);
  assert.ok(!fs.existsSync(no));
  const db = new DatabaseSync(no); db.exec("CREATE TABLE other (id text)"); db.close();
  assert.equal(await replyTo("opencode", no, TAG, 0), null);
});
