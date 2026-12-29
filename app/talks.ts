// Which conversation an agent in a tab is having, so that a reopened tab can go
// on with it. See docs/resume.md.
//
// Claude Code says so itself: while it runs there is sessions/<pid>.json in its
// config folder. Only the ID and the folder are taken from it. What was said is
// never read; whether there is a conversation is told by the name of its file.
// Codex does not say it, see codextalks.ts. OpenCode does, see opencodetalks.ts.
import fs from "node:fs";
import path from "node:path";
import { codexKept, codexTalk } from "./codextalks.ts";
import { openCodeTalk, SESSION, sessionDir } from "./opencodetalks.ts";
import { isObject } from "./run/detect/util.ts";
import { isPlain } from "./run/index.ts";
import { agentUnder } from "./usage.ts";
import type { AgentUnder } from "./usage.ts";
import type { Talk } from "./types/settings.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX = 64 << 10;             // the file is under 1 KB

const folder = (v: unknown): v is string => typeof v === "string" && path.isAbsolute(v) && isPlain(v);

// From settings.json or from the agent's file, both of which anybody can edit,
// and the ID is typed into a shell.
export function readTalk(t: unknown): Talk | null {
  if (!isObject(t) || !folder(t.dir) || !folder(t.home) || (t.agent !== undefined && t.agent !== "codex" && t.agent !== "opencode")) return null;
  const at: Omit<Talk, "id"> = { dir: t.dir, home: t.home, ...(t.agent ? { agent: t.agent } : {}) };
  if (t.agent === "opencode") return typeof t.id === "string" && SESSION.test(t.id) ? { id: t.id, ...at } : null;
  if (t.id === null && t.agent) return { id: null, ...at };
  return typeof t.id === "string" && UUID.test(t.id) ? { id: t.id.toLowerCase(), ...at } : null;
}

// Claude Code keeps none for a conversation in which nothing was asked, and
// deletes old ones.
export function kept(t: Talk): boolean {
  if (t.agent === "codex") return codexKept(t.home, t.id);
  if (t.agent === "opencode") return !!t.id && sessionDir(t.home, t.id) !== null;
  const all = path.join(t.home, "projects");
  try { return fs.readdirSync(all).some(d => fs.existsSync(path.join(all, d, `${t.id}.jsonl`))); }
  catch { return false; }
}

// When a process began, as Linux counts it. The name in front of it can hold
// spaces and brackets.
function began(pid: number): string | null {
  try { const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2).split(" ")[19] ?? null; }
  catch { return null; }
}

export function talkOf(a: AgentUnder | null, start = began): Talk | null {
  if (a?.kind !== "claude") return null;
  let said: unknown;
  try {
    const file = path.join(a.dir, "sessions", `${a.pid}.json`);
    if (fs.statSync(file).size > MAX) return null;
    said = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { return null; }
  if (!isObject(said) || said.pid !== a.pid) return null;
  // One that was killed leaves its file, and its number can be given out again.
  if (typeof said.procStart === "string" && said.procStart !== start(a.pid)) return null;
  const t = readTalk({ id: said.sessionId, dir: said.cwd, home: a.dir });
  return t && kept(t) ? t : null;
}

export function talkUnder(pid: number, was: unknown = null, others: unknown = [], said: unknown = null): Talk | null {
  if (typeof said === "string") return readTalk({ ...openCodeTalk(pid, said), agent: "opencode" });
  const a = agentUnder(pid);
  if (a?.kind !== "codex") return talkOf(a);
  const t = codexTalk(a.pid, a.dir, typeof was === "string" ? was : null, Array.isArray(others) ? others.filter(o => typeof o === "string") : []);
  return t && readTalk({ ...t, home: a.dir, agent: "codex" });
}

// The line that goes on with it, or null for a command that says itself what to
// open, or that is more than one: the words are added at its end.
const OWN = /^(-r|-c|-p|--resume|--continue|--session-id|--from-pr|--print|--fork-session)(=|$)/;
const OWN_CODEX = new Set(["resume", "fork", "exec", "e", "review", "agents", "--last", "--remote", "--cloud"]);
const OWN_OPENCODE = /^(-c|-s.*|-p.*|--|(--continue|--session|--prompt|--fork)(=.*)?|upgrade|update|uninstall|acp|api|debug|auth|login|mcp|plugin|models|stats|mini|run|session|service|reload|machine|pair|serve)$/;
export function resumeLine(command: unknown, t: Talk): string | null {
  if (typeof command !== "string" || !command.trim() || !isPlain(command) || /[;|&<>#`]/.test(command)) return null;
  const words = command.trim().split(/\s+/);
  if (t.agent === "codex") return words.some(w => OWN_CODEX.has(w)) ? null : `${command.trim()} resume${t.id ? ` ${t.id}` : ""}`;
  // It would begin one by an ID that it does not have, so `kept` is asked first.
  if (t.agent === "opencode") return words.some(w => OWN_OPENCODE.test(w)) ? null : `${command.trim()} --session ${t.id}`;
  if (words.some(w => OWN.test(w))) return null;
  return `${command.trim()} --resume ${t.id}`;
}

// What to type and where, or null when there is nothing to go on with.
export function resuming(command: unknown, talk: unknown): { line: string; dir: string } | null {
  const t = readTalk(talk);
  const line = t && kept(t) ? resumeLine(command, t) : null;
  if (!t || !line) return null;
  try { if (!fs.statSync(t.dir).isDirectory()) return null; fs.accessSync(t.dir, fs.constants.X_OK); }
  catch { return null; }
  return { line, dir: t.dir };
}
