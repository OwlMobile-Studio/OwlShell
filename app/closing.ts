// What to say before the window closes and takes its shells with it. Kept
// apart from the window so it can be tested without one.
import type { MessageBoxOptions } from "electron";

const MAX_NAMED = 5;

// `busy` holds the names of what is running, `boxes` counts sandboxed tabs
// that cannot tell whether anything runs in them, and `idle` the shells at their prompt. Those are asked about too: a shell holds
// a place, a history and what it printed. Null means no shell is open.
// Locked, it says how many and not what: the question is asked in front of the
// lock.
// `queries` counts tabs whose SQL is in no file, in a window that does not keep it.
// `what` is closed: OwlShell, or only a window of it.
// `rows` counts what was changed in a database and not saved: rows, and what users may do. Nothing else keeps it.
export function warning(busy: string[], boxes: number, idle = 0, locked = false, rows = 0, queries = 0, what = "OwlShell"): MessageBoxOptions | null {
  const lose = `${rows === 1 ? "1 change to a database is" : `${rows} changes to databases are`} not saved, and will be lost.`;
  const sql = `The SQL of ${queries === 1 ? "1 query is" : `${queries} queries is`} not in a file, and will be lost.`;
  const shell = !!(busy.length || boxes || idle);
  if (!shell && !rows && !queries) return null;
  const shells = idle === 1 ? "1 shell" : `${idle} shells`;
  const tabs = boxes === 1 ? "1 sandboxed tab" : `${boxes} sandboxed tabs`;
  const lines = locked ? [] : busy.slice(0, MAX_NAMED).map(n => `\u2022  ${n.length > 60 ? n.slice(0, 59) + "\u2026" : n}`);
  if (!locked && busy.length > MAX_NAMED) lines.push(`and ${busy.length - MAX_NAMED} more`);
  if (boxes) {
    if (lines.length) lines.push("");
    lines.push(`${tabs} will be ended too. OwlShell cannot tell whether anything is still running in ${boxes === 1 ? "it" : "them"}.`);
  }
  if (idle && (busy.length || boxes)) {
    lines.push("", `${shells} with nothing running will be ended too.`);
  } else if (idle) lines.push(`Nothing is running in ${idle === 1 ? "it" : "them"}.`);
  if (rows) { if (lines.length) lines.push(""); lines.push(lose); }
  if (queries) { if (lines.length && !rows) lines.push(""); lines.push(sql); }
  return {
    type: "warning",
    title: `Close ${what}?`,
    message: !shell ? `Close ${what} without saving?` : !busy.length ? `Close ${what} and end ${boxes ? tabs : shells}?`
      : busy.length === 1 ? "1 program is still running. Close anyway?"
      : `${busy.length} programs are still running. Close anyway?`,
    detail: lines.join("\n"),
    buttons: ["Keep open", "Close anyway"],
    defaultId: 0, cancelId: 0, noLink: true,
  };
}
