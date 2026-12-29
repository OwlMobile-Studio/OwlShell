// Small pure helpers, shared by the store and several components.
import type { FilesTab, AsleepTab, CompareTab, LocalTab, QueryTab, DocTab, RoleTab, Tab, TableTab } from "../../../types/state.ts";
import type { SessionState } from "../../../types/ipc.ts";

// Paths are shown relative to home, on whichever machine the session runs on.
export const shortCwd = (p: string | null | undefined): string => {
  if (!p) return "";
  const home = p.match(/^(\/home\/[^/]+|\/Users\/[^/]+|[A-Z]:\\Users\\[^\\]+)(.*)$/);
  return home ? "~" + home[2] : p;
};

// Ubuntu's default bashrc sets the title to "user@host: /full/path" on every
// prompt. Shown raw, every tab reads the same and the useful part is last, so
// the host prefix goes and the home directory collapses. A title a program
// chose for itself -- "file.c (~/src) - VIM" -- passes through untouched.
export function cleanTitle(raw: unknown): string {
  let s = String(raw || "").replace(/\s+/g, " ").trim();
  s = s.replace(/^[^\s:]+@[^\s:]+:\s*/, "");
  s = shortCwd(s);
  if (s.length > 80) s = s.slice(0, 79) + "\u2026";
  return s;
}

export const size = (b: number | null | undefined): string => !b && b !== 0 ? "" :
  b < 1024 ? `${b} B` :
  b < 1048576 ? `${(b / 1024).toFixed(0)} KB` :
  b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(1)} GB`;

// Joining inside a preview, where the separator must match the machine the
// file is on rather than the one we are looking from.
export const joinPath = (base: string, name: string): string => {
  const sep = base.includes("\\") && !base.includes("/") ? "\\" : "/";
  return base.endsWith(sep) ? base + name : base + sep + name;
};

export const quote = (p: string): string => (/[\s"'$`\\]/.test(p) ? `'${p.replace(/'/g, `'\\''`)}'` : p);

export const address = (s: { user: string; host: string; port?: number | null }): string => `${s.user}@${s.host}${s.port && s.port !== 22 ? `:${s.port}` : ""}`;

export const MAX_TEXT = 256 * 1024;
export const WORD: Record<SessionState, string> = { running: "Running", done: "Finished", failed: "Failed", idle: "Idle" };
export const COLORS = ["#f2a93b", "#93ba76", "#8fb4d0", "#e58469", "#c3a0cf"];
export const ACCENTS = ["#f2a93b", "#93ba76", "#8fb4d0", "#e58469", "#c3a0cf", "#86b8b4"];

// Local and remote session ids are separate namespaces, so the terminal pool
// is keyed by both. Without the prefix a remote session 3 would show the
// output of local session 3.
// A files tab owns no session, so it gets a namespace of its own. Terminals
// keyed F* never exist, which is exactly what makes Terminals.show() hide
// every terminal when one is selected.
// A tab with nothing running behind it: an explorer, or one brought back from
// the last run and not started yet. Neither can be typed into, searched or
// copied from, and neither has a session for the main process to mark active.
export const noSession = (t: Tab | null | undefined): t is FilesTab | AsleepTab | TableTab | QueryTab | CompareTab | RoleTab | DocTab => !!t?.kind;

// A shell on this computer, sandboxed or not.
export const isLocalTab = (t: Tab | null | undefined): t is LocalTab =>
  !!t && t.kind === undefined && t.device === undefined && !t.server;

// A sandboxed tab that cannot say whether something runs in it: its container
// has just started, or is in a virtual machine or on another computer.
export const isUnsure = (t: Tab | null | undefined): boolean => isLocalTab(t) && !!t.sandbox && !t.known;

export const keyOf = (t: Tab): string =>
  t.kind === "files" ? `F${t.fid}` :
  t.kind === "asleep" || t.kind === "table" || t.kind === "query" || t.kind === "compare" || t.kind === "role" || t.kind === "docs" ? t.id :        // Z*, T*, Q*, C*, U* and M*, and never a terminal
  t.device !== undefined ? `R${t.device}:${t.sid}` : `L${t.sessionId}`;

const RANK: SessionState[] = ["failed", "running", "done"];
export const busiest = (g: { tabs: Pick<Tab, "state">[] }): SessionState | undefined => RANK.find(s => g.tabs.some(t => t.state === s));

export function ago(then: number, now = Date.now()): string {
  const m = Math.floor((now - then) / 60000);
  if (!(m >= 1)) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  const d = Math.floor(m / 1440);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
