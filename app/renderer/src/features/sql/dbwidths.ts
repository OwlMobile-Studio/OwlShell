// How wide the columns of a grid are, once they have been dragged. It is
// layout and nothing else: a width is kept by the name of its column, so two
// columns of one name in a result are dragged together.
export type Widths = Record<string, number>;

// Narrow enough to hide a column all but the sort arrow, wide enough that a
// long value can be read without opening it.
export const MIN_WIDTH = 48;
export const MAX_WIDTH = 1200;

export const clampWidth = (px: number): number => Math.round(Math.max(MIN_WIDTH, Math.min(px, MAX_WIDTH)));

// A grid can lay out by these numbers only when it has one for every column
// on screen: without one a column would take the room left over instead.
export const allSized = (columns: readonly { name: string }[], widths: Widths | null): boolean =>
  !!widths && columns.length > 0 && columns.every(c => typeof widths[c.name] === "number");

export const withWidth = (widths: Widths, name: string, px: number): Widths => ({ ...widths, [name]: clampWidth(px) });

// The row numbers are as wide as the last number on the page needs, in the
// grid's 13px monospace, and never narrower than they are today.
export const rowNumWidth = (lastRow: number): number => Math.max(48, 22 + 8 * String(Math.max(1, Math.floor(lastRow))).length);

// Text longer than this may not fit in 320px.
const LONG = 32;
// The widest a cell may be before any column is dragged, as CSS. It is 320px, or
// more when there is room: columns with longer text share what the others leave
// of the box. The font is mono, so `ch` is one character, and what is counted for
// the others is never too little, or the table would scroll for nothing.
export function cellRoom(columns: { name: string; type: string }[], lengths: number[][], first: number): string {
  let chars = 0, px = first, long = 0;
  columns.forEach((c, i) => {
    const cell = lengths.reduce((n, r) => Math.max(n, r[i] || 0), 0);
    if (cell > LONG) { long++; return; }
    chars += Math.max(cell, c.name.length + c.type.length);
    px += 70;                                  // around the text, with the icons beside a name
  });
  return long ? `max(320px, calc((100cqw - ${chars}ch - ${px}px) / ${long}))` : "320px";
}
