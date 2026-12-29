// What to offer someone typing at a prompt: what the project in this folder
// can run, and what they have run before. Reading only, and nothing is kept.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as run from "./run/index.ts";

const MAX_BYTES = 1024 * 1024;   // the recent end of a long history
const MAX_LINES = 5000;
const FRESH_MS = 30000;          // how long a project scan is good for

// Newest first, each command once.
export function parseHistory(text: string): string[] {
  const seen = new Set<string>();
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0 && seen.size < MAX_LINES; i--) {
    const line = lines[i].trimEnd();
    // bash writes "#<seconds>" above a command when it is asked for times.
    if (!line.trim() || /^#\d+$/.test(line) || !run.isPlain(line)) continue;
    seen.add(line);
  }
  return [...seen];
}

let cached: { file: string; stamp: string; lines: string[] } | null = null;
export async function history(file = process.env.HISTFILE || path.join(os.homedir(), ".bash_history")): Promise<string[]> {
  let fh;
  try {
    fh = await fs.promises.open(file, "r");
    const st = await fh.stat();
    if (!st.isFile()) return [];
    const stamp = `${st.mtimeMs} ${st.size}`;
    if (cached?.file === file && cached.stamp === stamp) return cached.lines;
    const from = Math.max(0, st.size - MAX_BYTES);
    const buf = Buffer.alloc(st.size - from);
    const { bytesRead } = await fh.read(buf, 0, buf.length, from);
    let text = buf.toString("utf8", 0, bytesRead);
    if (from) text = text.slice(text.indexOf("\n") + 1);   // starts mid-line
    cached = { file, stamp, lines: parseHistory(text) };
    return cached.lines;
  } catch { return []; }         // none yet, or not ours to read
  finally { await fh?.close(); }
}

// Only commands that work from this very folder: the others would need a cd.
let scanned: { cwd: string; at: number; commands: string[] } | null = null;
async function commands(cwd: string): Promise<string[]> {
  if (scanned?.cwd === cwd && Date.now() - scanned.at < FRESH_MS) return scanned.commands;
  let found: string[] = [];
  try {
    const here = fs.realpathSync(cwd);
    found = (await run.list(cwd)).targets.filter(t => t.cwd === here).map(t => t.command);
  } catch { /* a folder that has gone away */ }
  scanned = { cwd, at: Date.now(), commands: found };
  return found;
}

export async function sources(cwd: string): Promise<{ commands: string[]; history: string[] }> {
  const [c, h] = await Promise.all([commands(cwd), history()]);
  return { commands: c, history: h };
}
