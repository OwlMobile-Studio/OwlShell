// Which conversation an OpenCode in a tab is having. See docs/resume.md.
//
// OpenCode 2 says the ID itself, in what it reports as it works. Anything
// printed in the tab can say that too, so it only counts while OpenCode runs
// there and has a conversation by that ID. They are all in one SQLite file. Of
// it only the folder is read, and whether the conversation is part of another.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { programUnder } from "./usage.ts";
import type { Env } from "./usage.ts";

// Typed into a shell. Capitals matter in it.
export const SESSION = /^ses_[A-Za-z0-9]{8,60}$/;

// The file it keeps them in, from its environment.
export function fileOf(env: Env): string | null {
  const data = env.XDG_DATA_HOME || (env.HOME ? path.join(env.HOME, ".local/share") : "");
  if (!path.isAbsolute(data) || env.OPENCODE_DB === ":memory:") return null;
  return path.resolve(data, "opencode", env.OPENCODE_DB || "opencode.db");
}

// The folder of a conversation, or null when there is none. Not one that an
// agent began for a part of its work.
export function sessionDir(file: string, id: string): string | null {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
    const row = db.prepare("SELECT directory FROM session_v2 WHERE id = ? AND parent_id IS NULL").get(id);
    return typeof row?.directory === "string" ? row.directory : null;
  } catch { return null; }
  finally { db?.close(); }
}

export function openCodeTalk(pid: number, said: string): { id: string; dir: string; home: string } | null {
  if (!SESSION.test(said)) return null;
  const p = programUnder(pid, name => name === "opencode"), home = p && fileOf(p.env);
  const dir = home && sessionDir(home, said);
  return home && dir ? { id: said, dir, home } : null;
}
