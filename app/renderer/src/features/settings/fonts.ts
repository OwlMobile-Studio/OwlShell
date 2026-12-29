// The fonts installed here that a terminal can use: those where every letter
// is as wide as the next. Fonts do not reliably say so, so they are measured.
declare global {
  interface Window { queryLocalFonts(): Promise<{ family: string }[]> }   // Chromium's, not in TypeScript's list
}

const SYMBOLS = /dings|symbol|emoji/i;

let found: string[] | null = null;
export async function monospaceFonts(): Promise<string[]> {
  if (found) return found;
  let families: string[];
  try { families = [...new Set((await window.queryLocalFonts()).map(f => f.family))]; }
  catch { return []; }                     // the default still works
  const pen = document.createElement("canvas").getContext("2d")!;
  const width = (name: string, text: string) => { pen.font = `40px "${name}"`; return pen.measureText(text).width; };
  found = families
    .filter(n => !/["\\]/.test(n) && !SYMBOLS.test(n) && width(n, "iiii") === width(n, "MMMM"))
    .sort((a, b) => a.localeCompare(b));
  return found;
}
