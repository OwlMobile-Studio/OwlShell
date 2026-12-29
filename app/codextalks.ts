// Which conversation a Codex in a tab is having. See docs/resume.md.
//
// Codex does not say, and one background process can write for every tab. But
// it writes to the conversation's file as a turn ends, and OwlShell hears of
// that. So it is the one in that folder that was just written to. With several
// at once, those of other tabs are left out, and then the start decides: a new
// conversation is made as Codex starts, and its ID has the time in it.
//
// Of a file only the name, the time and the first line are looked at. That line
// says where the conversation is and who began it, and not what was said.
import fs from "node:fs";
import path from "node:path";
import { isObject } from "./run/detect/util.ts";

const NAME = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/;
export const JUST_MS = 10_000;           // written to for the turn that ended now
export const START_MS = 5000;            // from the start of Codex to its first ID
const SAME_MS = 300;
const HEAD = 256 << 10;                  // the first line is about 20 KB

export const madeAt = (id: string): number => parseInt(id.replaceAll("-", "").slice(0, 12), 16);

const list = (dir: string): string[] => { try { return fs.readdirSync(dir); } catch { return []; } };
// sessions/2026/12/27/rollout-<time>-<id>.jsonl
function* files(home: string): Generator<{ id: string; file: string }> {
  const root = path.join(home, "sessions");
  for (const y of list(root)) for (const m of list(path.join(root, y))) for (const d of list(path.join(root, y, m))) {
    for (const f of list(path.join(root, y, m, d))) { const id = f.match(NAME)?.[1]; if (id) yield { id, file: path.join(root, y, m, d, f) }; }
  }
}

export function codexKept(home: string, id: string | null): boolean {
  for (const f of files(home)) if (id === null || f.id === id) return true;
  return false;
}

function head(file: string): unknown {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const b = Buffer.alloc(HEAD), n = fs.readSync(fd, b, 0, HEAD, 0), end = b.subarray(0, n).indexOf(10);
    return end < 0 ? null : JSON.parse(b.toString("utf8", 0, end));
  } catch { return null; }
  finally { if (fd !== null) fs.closeSync(fd); }
}

// Those in a folder that were just written to. Not the ones Codex has with itself.
export function justWritten(home: string, dir: string, now = Date.now()): string[] {
  const out: string[] = [];
  for (const { id, file } of files(home)) {
    try { if (Math.abs(now - fs.statSync(file).mtimeMs) > JUST_MS) continue; } catch { continue; }
    const h = head(file), p = isObject(h) && h.type === "session_meta" ? h.payload : null;
    if (!isObject(p) || p.id !== id || p.cwd !== dir) continue;
    if (p.thread_source != null && p.thread_source !== "user") continue;
    if (typeof p.session_id === "string" && p.session_id !== id) continue;
    out.push(id);
  }
  return out;
}

// `was` is the one this tab had, `others` those of other tabs, `start` when this
// Codex began, and `rest` when each other one on this computer did. Null when nothing
// was written, "unclear" when it cannot be told.
export interface Clues { just: string[]; was: string | null; others: string[]; start: number; rest: number[] }
export function pick({ just, was, others, start, rest }: Clues): string | null {
  const free = just.filter(id => !others.includes(id));
  if (was && free.includes(was) && rest.length) return was;
  if (free.length < 2) return free[0] ?? null;
  // Made soon after this one started, and before any other did. Two that started
  // together cannot be told apart.
  const mine = free.filter(id => { const at = madeAt(id); return at >= start - 50 && at <= start + START_MS && !rest.some(s => s > start && s <= at); });
  return mine.length === 1 && !rest.some(s => Math.abs(s - start) < SAME_MS) ? mine[0] : "unclear";
}

// ---- the ones that are running, from /proc --------------------------------
const TICKS = 100;                       // a second, on every Linux that Electron runs on
function stat(pid: number | string): { start: number; tty: boolean } | null {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" ");
    const up = Number(fs.readFileSync("/proc/uptime", "utf8").split(" ")[0]);
    return { start: Date.now() - (up - Number(f[19]) / TICKS) * 1000, tty: f[4] !== "0" };
  } catch { return null; }
}

// The background process has no terminal.
function startsBut(pid: number): number[] {
  const out: number[] = [];
  for (const p of list("/proc")) {
    if (!/^\d+$/.test(p) || Number(p) === pid) continue;
    try { if (fs.readFileSync(`/proc/${p}/comm`, "utf8").trim() !== "codex") continue; } catch { continue; }
    const s = stat(p);
    if (s?.tty) out.push(s.start);
  }
  return out;
}

export function codexTalk(pid: number, home: string, was: string | null, others: string[]): { id: string | null; dir: string } | null {
  const s = stat(pid);
  if (!s) return null;
  let dir: string;
  try { dir = fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return null; }
  const id = pick({ just: justWritten(home, dir), was, others, start: s.start, rest: startsBut(pid) });
  return id ? { id: id === "unclear" ? null : id, dir } : null;
}
