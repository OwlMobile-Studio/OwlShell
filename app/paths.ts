// Shared path handling. A folder typed by a person starts with ~ more often
// than not, and neither a PTY nor Docker expands it.
import os from "node:os";
import path from "node:path";

// Nothing in, the same nothing out: callers pass a folder that may not be set.
export function expandHome<T extends string | null | undefined>(p: T): T | string {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
  return p;
}
