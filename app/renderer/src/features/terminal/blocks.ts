// What the shell has run in a tab: where each command was typed, what it
// printed, and how it ended. One command is a "block".
//
// All of it comes from the OSC 133 marks the shell hook already prints (see
// app/shell/bashrc), never from what the output looks like. That matters: a
// file that prints "$ rm -rf /" must not become a command you can run again.
// Each mark carries this shell's own token, so only the shell can say any of
// this -- the same rule app/marks.ts follows in the main process.
//
//   B;owl=<mark>           the prompt ends here, and typing starts
//   P;owl=<mark>;<dir>;    the folder the line below was entered in (bash)
//   C;owl=<mark>           the line was entered; its output starts on this row
//   D;<code>;owl=<mark>    it ended, with its exit code
//
// Only bash prints B. In zsh and PowerShell a block therefore knows its output
// and its exit code but not the text of the command, and everything here
// degrades to that. Adding B to those hooks is all it would take; nothing in
// this file would change.
//
// Rows count from 0 and are absolute, as xterm's buffer counts them, not as
// the viewport sees them.

import type { IBuffer, IMarker, Terminal } from "@xterm/xterm";

// Takes what will be told of each mark, as the shell sent it.
export type On133 = (reader: (data: string) => void) => void;

// One command, as everything outside this file sees it.
export interface Block { command: string | null; output: string; code: number | undefined; running: boolean }

export type OnCommand = (command: string | null, spaced: boolean, dir: string | null) => void;

// One command here. Its places are kept as markers, which move with the text.
interface Run {
  prompt: IMarker | null;           // none without a B mark
  promptX: number;
  start: IMarker | null;            // none until it is entered
  end?: IMarker | null;
  endX?: number;
  code?: number;
  command?: string | null;
}
type Entered = Run & { start: IMarker };

const MAX = 500;        // commands kept per tab; each one holds buffer markers

// A mark of this shell's, or null for anything else. The token is compared,
// never pattern-matched, so nothing in it can change what the pattern means.
export type Mark = { kind: "B" } | { kind: "C" } | { kind: "D"; code: number };
export function parse(data: string, mark: string): Mark | null {
  const m = /^(?:(B)|(C)|D;(\d+));owl=(.+)$/.exec(data);
  if (!m || m[4] !== mark) return null;
  if (m[1]) return { kind: "B" };
  if (m[2]) return { kind: "C" };
  return { kind: "D", code: Number(m[3]) };
}

// The text between two positions, as a person would copy it: trailing blanks
// gone, and a row that only exists because the one above it ran out of width
// joined back onto it.
//
// `to.x` is where to stop on the last row, as a cursor column, so 0 means that
// row holds nothing of this range. That is exactly what a cursor resting at
// the start of the row below the output means.
export function rangeText(buf: Pick<IBuffer, "getLine">, from: { x: number; y: number }, to: { x?: number; y: number }): string {
  const out: string[] = [];
  for (let y = from.y; y <= to.y; y++) {
    if (y === to.y && to.x === 0) break;
    const line = buf.getLine(y);
    if (!line) break;
    const text = line.translateToString(true, y === from.y ? from.x : 0,
                                        y === to.y ? to.x : undefined);
    if (y > from.y && line.isWrapped && out.length) out[out.length - 1] += text;
    else out.push(text);
  }
  return out.join("\n").replace(/\n+$/, "");
}

// The row to jump to for the next command in a direction, or null at the end.
export function stepRow(rows: number[], from: number, dir: number): number | null {
  const up = dir < 0;
  let best: number | null = null;
  for (const r of rows) {
    if (up ? r >= from : r <= from) continue;
    if (best === null || (up ? r > best : r < best)) best = r;
  }
  return best;
}

// Follows one terminal. `on133` subscribes to its OSC 133 marks; the terminal
// is never read except through what it is given here. `onCommand` is told of
// each command as it is entered: its text, or null when that is not known,
// whether it began with a space, which asks a shell not to record it, and the
// folder it was entered in, or null.
export function attach(term: Terminal, mark: string, on133: On133, onCommand?: OnCommand) {
  const list: Entered[] = [];   // oldest first, in the order they ran
  let open: Run | null = null;        // the prompt being typed at, or the command running

  const buf = () => term.buffer.active;
  // Marks describe the normal buffer. While a full-screen program is up, the
  // rows on screen are not the rows these markers point at.
  const normal = () => buf().type === "normal";
  const rowOf = (m: IMarker | null | undefined) => (m && !m.isDisposed ? m.line : null);
  const drop = (b: Run) => { b.prompt?.dispose(); b.start?.dispose(); b.end?.dispose(); };
  // Its output has been trimmed off the end of the scrollback.
  const gone = (b: Run) => rowOf(b.start) === null;
  const live = () => ({ y: buf().baseY + buf().cursorY, x: buf().cursorX });

  // Where the command's own text sits: from the end of the prompt to the row
  // above its first line of output. Read when it is entered, because what it
  // prints may scroll the line away before anyone asks.
  function commandOf(b: Entered): string | null {
    const top = rowOf(b.prompt);
    if (top === null) return null;            // no B mark: zsh, PowerShell
    const bottom = b.start.line - 1;
    if (bottom < top) return null;
    // A prompt that exactly fills its row leaves the command on the next one.
    // That break is the terminal's, not something typed.
    return rangeText(buf(), { y: top, x: b.promptX }, { y: bottom, x: undefined })
      .replace(/^\n/, "") || null;
  }

  function outputOf(b: Entered): string {
    const start = rowOf(b.start);
    if (start === null) return "";
    const end = rowOf(b.end);
    const to = end === null ? live() : { y: end, x: b.endX };
    if (to.y < start) return "";
    return rangeText(buf(), { y: start, x: 0 }, to);
  }

  // The last row the block covers. A finished command's end mark sits where
  // the next prompt is about to be drawn, which belongs to the next block, so
  // that row is only ours when output stopped partway along it.
  function bottomOf(b: Entered): number {
    const end = rowOf(b.end);
    if (end === null) return live().y;
    return (b.endX || 0) > 0 ? end : end - 1;
  }

  const plain = (b: Entered): Block => ({
    command: b.command || null,
    output: outputOf(b),
    code: b.code,
    running: !b.end,
  });

  const place = `P;owl=${mark};`;
  let dir: string | null = null;
  on133(data => {
    if (data.startsWith(place)) {
      dir = data.endsWith(";") ? data.slice(place.length, -1) || null : null;
      return;
    }
    const m = parse(data, mark);
    if (!m || !normal()) return;

    if (m.kind === "B") {
      // A prompt can be drawn again for the same line -- a history search, a
      // Ctrl+C, a window resize. Only the newest one is where typing starts.
      if (open && !open.start) drop(open);
      const prompt = term.registerMarker(0);
      open = prompt ? { prompt, promptX: buf().cursorX, start: null, end: null } : null;
      return;
    }

    if (m.kind === "C") {
      const start = term.registerMarker(0);
      if (!start) return;
      const run: Entered = Object.assign(open && !open.start ? open : { prompt: null, promptX: 0, end: null }, { start });
      open = run;
      const typed = commandOf(run);
      run.command = typed?.trim() || null;
      onCommand?.(run.command, /^\s/.test(typed || ""), dir);
      dir = null;
      list.push(run);
      while (list.length > MAX) drop(list.shift()!);
      return;
    }

    // D. An empty line gets one of its own, with no command before it, and so
    // closes nothing.
    if (open?.start && !open.end) {
      open.end = term.registerMarker(0);
      open.endX = buf().cursorX;
      open.code = m.code;
    }
    open = null;
  });

  return {
    // The command a row belongs to, or null. Newest first, because the row a
    // finished command ends on is where the next one's prompt was drawn.
    at(row: number): Block | null {
      if (!normal()) return null;
      for (let i = list.length - 1; i >= 0; i--) {
        const b = list[i];
        if (gone(b)) continue;
        const top = rowOf(b.prompt) ?? b.start.line;
        if (row >= top && row <= bottomOf(b)) return plain(b);
      }
      return null;
    },

    // The one that is running, or the last one that ran.
    last(): Block | null {
      if (!normal()) return null;
      for (let i = list.length - 1; i >= 0; i--) if (!gone(list[i])) return plain(list[i]);
      return null;
    },

    // Where each command was typed, oldest first. Without a B mark, the row
    // above its output is as close as we get.
    rows(): number[] {
      if (!normal()) return [];
      return list.filter(b => !gone(b))
        .map(b => rowOf(b.prompt) ?? Math.max(0, b.start.line - 1));
    },

    // Something is running in here, so its keys are its own. See shortcuts.ts.
    busy: () => !!open?.start,
  };
}
