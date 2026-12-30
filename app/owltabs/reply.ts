// What an agent answered to one message that OwlShell gave it. See
// docs/agent-tabs.md.
//
// Every such message has a tag of its own in it. An agent writes what it is
// told and what it answers to a file, or OpenCode to its database, so the conversation is the one with the
// tag in it, also when several work in one folder. Nothing before the tag is
// read as text, and no conversation without one.
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { isObject } from "../run/detect/util.ts";

export const TAG = /^owl-[a-z0-9]{12}$/;
export type Reply = { text: string } | { stopped: true } | { failed: string };
export type Helper = "codex" | "claude" | "opencode";
const MAX_WHY = 300;

const list = (dir: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
function* under(dir: string, deep: number): Generator<string> {
  for (const f of list(dir)) {
    const at = path.join(dir, f.name);
    if (f.isDirectory() && deep) yield* under(at, deep - 1);
    else if (f.isFile() && f.name.endsWith(".jsonl")) yield at;
  }
}
// Newest first, and none that was not written to since the message was sent.
function candidates(kind: "codex" | "claude", home: string, since: number): string[] {
  const found: { file: string; at: number }[] = [];
  for (const file of kind === "codex" ? under(path.join(home, "sessions"), 3) : under(path.join(home, "projects"), 1)) {
    try { const at = fs.statSync(file).mtimeMs; if (at >= since) found.push({ file, at }); } catch { /* gone */ }
  }
  return found.sort((a, b) => b.at - a.at).map(f => f.file);
}

// Where the tag is first in the file, which can be hundreds of megabytes.
async function placeOf(file: string, tag: string): Promise<number | null> {
  let at = 0, before = Buffer.alloc(0);
  const want = Buffer.from(tag);
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 << 20 })) {
    const all = Buffer.concat([before, chunk as Buffer]), i = all.indexOf(want);
    if (i >= 0) return at - before.length + i;
    before = all.subarray(Math.max(0, all.length - want.length + 1));
    at += (chunk as Buffer).length;
  }
  return null;
}

// Codex says it in one line as a turn ends. A thread that Codex has with
// itself can have a copy of what came before, and is not the one.
async function ofCodex(lines: AsyncIterable<string>): Promise<Reply | null> {
  for await (const line of lines) {
    if (!line.includes('"task_complete"') && !line.includes('"turn_aborted"')) continue;
    const d = parse(line), p = isObject(d) && d.type === "event_msg" ? d.payload : null;
    if (!isObject(p)) continue;
    if (p.type === "turn_aborted") return { stopped: true };
    if (p.type === "task_complete") return typeof p.last_agent_message === "string" ? { text: p.last_agent_message } : { text: "" };
  }
  return null;
}
// Claude writes each part of a message on a line of its own, by one ID.
async function ofClaude(lines: AsyncIterable<string>): Promise<Reply | null> {
  let id: unknown = null, said: string[] = [], over = false;
  for await (const line of lines) {
    if (!line.includes('"assistant"')) continue;
    const d = parse(line), m = isObject(d) && d.type === "assistant" && !d.isSidechain ? d.message : null;
    if (!isObject(m) || !Array.isArray(m.content)) continue;
    if (m.id !== id) { if (over) break; id = m.id; said = []; }
    for (const c of m.content as unknown[]) if (isObject(c) && c.type === "text" && typeof c.text === "string") said.push(c.text);
    if (m.stop_reason === "end_turn") over = true;
  }
  return over ? { text: said.join("\n\n") } : null;
}
function parse(line: string): unknown { try { return JSON.parse(line); } catch { return null; } }

async function isOwn(file: string): Promise<boolean> {
  const first = createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  try {
    for await (const line of first) {
      const d = parse(line), p = isObject(d) ? d.payload : null;
      return isObject(p) && (p.thread_source == null || p.thread_source === "user");
    }
    return false;
  } finally { first.close(); }
}

// OpenCode 2 has them all in one SQLite file. As a turn ends it writes how, which
// it does not say in what it reports: a turn that failed looks as if it were done.
// A copy of a conversation has the tag too, so the first one counts.
function ofOpenCode(file: string, tag: string, since: number): Reply | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
    const asked = db.prepare(`SELECT m.session_id AS id, m.seq AS seq FROM session_message m JOIN session_v2 s ON s.id = m.session_id
      WHERE m.time_created >= ? AND m.type = 'user' AND s.parent_id IS NULL AND instr(m.data, ?) > 0
      ORDER BY s.fork_session_id IS NOT NULL, m.time_created LIMIT 1`).get(since, tag);
    if (!asked) return null;
    const end = db.prepare("SELECT seq, data FROM session_message WHERE session_id = ? AND type = 'idle' AND seq > ? ORDER BY seq LIMIT 1").get(asked.id, asked.seq);
    if (!end) return null;
    const how = parse(String(end.data));
    if (!isObject(how)) return null;
    if (how.outcome === "interrupted") return { stopped: true };
    if (how.outcome === "failed") return { failed: isObject(how.error) && typeof how.error.message === "string" ? how.error.message.slice(0, MAX_WHY) : "" };
    const last = db.prepare("SELECT id FROM session_message WHERE session_id = ? AND type = 'assistant' AND seq > ? AND seq < ? ORDER BY seq DESC LIMIT 1").get(asked.id, asked.seq, end.seq);
    const parts = last ? db.prepare("SELECT data FROM session_part WHERE message_id = ? AND type = 'text' ORDER BY ordinal").all(last.id) : [];
    return { text: parts.map(p => parse(String(p.data))).flatMap(p => (isObject(p) && typeof p.text === "string" ? [p.text] : [])).join("\n\n") };
  } catch { return null; }             // busy, gone, or written in another way by a newer one
  finally { db?.close(); }
}

// Null while it is not written yet, or when there is none. `home` is the config
// folder of the agent, and for OpenCode the file.
export async function replyTo(kind: Helper, home: string, tag: string, since: number): Promise<Reply | null> {
  if (!TAG.test(tag)) return null;
  if (kind === "opencode") return ofOpenCode(home, tag, since);
  for (const file of candidates(kind, home, since)) {
    try {
      const at = await placeOf(file, tag);
      if (at === null || (kind === "codex" && !await isOwn(file))) continue;
      const lines = createInterface({ input: fs.createReadStream(file, { start: at }), crlfDelay: Infinity });
      try {
        const r = await (kind === "codex" ? ofCodex(lines) : ofClaude(lines));
        if (r) return r;
      } finally { lines.close(); }
    } catch { /* gone, or not to be read */ }
  }
  return null;
}
