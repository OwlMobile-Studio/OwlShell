// What the scratchpad sends to a terminal, and what it sent before. Kept apart
// from the page, for the tests.

// The selection, or everything when nothing is selected. Without the ends of
// lines after it: they are Enter to a shell, and only Run presses that.
export const toSend = (selected: string, all: string): string => (selected.trim() ? selected : all).replace(/[\r\n]+$/, "");

// A program that knows a paste from typing takes the lines as one. To another,
// each end of a line is Enter, and runs what is before it.
export const runsEach = (text: string, takesPaste: boolean): boolean => !takesPaste && /[\r\n]/.test(text);

// ---- what was sent, the newest first ---------------------------------------
export const MAX_SENT = 100;
export const remember = (list: string[], text: string): string[] =>
  (text.trim() ? [text, ...list.filter(t => t !== text)].slice(0, MAX_SENT) : list);

// Where you are in it: `at` counts from the newest, and is -1 for what you had
// typed, which is `draft`. `shown` is what was put there, to know an edit by.
export interface Look { at: number; draft: string; shown: string }

// One further back, or one nearer. Null when there is none that way. One that
// is there already is passed over: it would look like a key that did nothing.
export function look(list: string[], was: Look | null, text: string, way: "back" | "on"): Look | null {
  const from = was && was.shown === text ? was : { at: -1, draft: text, shown: text };
  const by = way === "back" ? 1 : -1;
  let at = from.at + by;
  while (at >= 0 && at < list.length && list[at] === text) at += by;
  if (at < -1 || at >= list.length) return null;
  return { at, draft: from.draft, shown: at < 0 ? from.draft : list[at] };
}

// Up and Down move between the lines first. Only from the first line, or the
// last, is there nowhere left to go.
export const atEdge = (text: string, caret: number, way: "back" | "on"): boolean =>
  !(way === "back" ? text.slice(0, caret) : text.slice(caret)).includes("\n");

// Run empties the pad, so the next command starts on a clean one: what ran is
// in the history, and Ctrl+Z brings the text back. A selection is only part of
// what is there, so running one leaves the rest alone, and Insert leaves it
// all: that text is there to be finished at the prompt.
export const emptiedBy = (run: boolean, selected: string): boolean => run && !selected.trim();
