// What in a terminal's output can be clicked: web addresses and filenames.
// Rows here count from 0, as xterm's buffer does. Its link API counts from 1.

const URL_LIKE = /\bhttps?:\/\/[^\s<>"'`{}|\\^\u2500-\u257f]+/gi;

// Deliberately narrow: a file-ish name, not every word. Anything that is not
// actually a file is simply never confirmed and never lights up, so the cost
// of a pattern that is slightly too generous is a stat that comes back no.
//
// Three shapes of name, each able to carry a folder in front of it:
//
//   name.ext     store.ts, a.tar.gz, src/main.py
//   .name        .gitignore, .env, docs/.npmrc -- no extension to go by, but
//                a leading dot is about as file-ish as a token gets
//   Known        Makefile, README, app/LICENSE -- extensionless names worth
//                listing by hand, because matching any bare word would turn
//                every other word of prose into a candidate
//
// A folder in front is whole segments only, each ending in a slash: that is
// what keeps the pattern from backtracking across a long line.
const DIRS = String.raw`(?:[~\w.-]+/)*`;

// Enough to cover what sits in the top of a project. Case is as these are
// actually written; a lowercase makefile is real, a lowercase readme is not
// worth the false matches on the word.
const KNOWN = [
  "Makefile", "makefile", "GNUmakefile", "CMakeLists", "Dockerfile", "Containerfile",
  "Rakefile", "Gemfile", "Procfile", "Vagrantfile", "Jenkinsfile", "Brewfile",
  "README", "LICENSE", "LICENCE", "COPYING", "CHANGELOG", "AUTHORS", "CONTRIBUTING",
  "CODEOWNERS", "NOTICE", "VERSION", "TODO",
].join("|");

// Each of the two new shapes starts at a token boundary of its own, so that
// "foo.gitignore" does not quietly yield ".gitignore", and ends at one, so
// that "node_modules/.bin/vite" is not claimed as the folder it starts with.
const EDGE = String.raw`(?<![\w.~/-])`;
const END = String.raw`(?!/)`;

// The boundary goes round the whole alternation. Alternation binds loosest of
// all, so a `\b` written after the last branch would only ever apply to that
// branch -- which let the first one stop five characters into an extension.
const PATHISH = new RegExp(`(?:${[
  String.raw`[~./\w-]*[\w-]+\.[A-Za-z0-9]{1,5}`,
  `${EDGE}${DIRS}\\.[A-Za-z][\\w-]*${END}`,
  `${EDGE}${DIRS}(?:${KNOWN})${END}`,
].join("|")})\\b`, "g");

// What of xterm's buffer is read here, so that a test can stand in for it.
interface Cell { getWidth(): number; getChars(): string }
export interface BufferLine { length: number; isWrapped: boolean; getCell(x: number): Cell | undefined }
export interface Buffer { getLine(y: number): BufferLine | undefined }

interface Place { x: number; y: number }
export interface Link { kind: "url" | "file"; text: string; start: Place; end: Place }

// How far a wrapped line is followed each way.
const MAX_ROWS = 20;

// The full stop after an address belongs to the sentence, and so does a
// bracket that was opened before it.
function trimUrl(url: string): string {
  for (;;) {
    const last = url.at(-1) || "";
    const open = last === ")" ? "(" : last === "]" ? "[" : null;
    if (open ? url.split(last).length > url.split(open).length : /[.,;:!?*]/.test(last)) url = url.slice(0, -1);
    else return url;
  }
}

export function urlsIn(text: string): { index: number; text: string }[] {
  const out = [];
  for (const m of text.matchAll(URL_LIKE)) {
    const url = trimUrl(m[0]);
    if (URL.canParse(url)) out.push({ index: m.index, text: url });
  }
  return out;
}

// A row's text, and the column each piece of it came from: a wide character
// is one letter but two cells.
interface Piece extends Place { w: number }
function readRow(line: BufferLine, y: number): { text: string; at: Piece[] } {
  let text = "";
  const at: Piece[] = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || " ";
    for (let i = 0; i < chars.length; i++) at.push({ x, y, w: cell.getWidth() });
    text += chars;
  }
  return { text, at };
}

// The links touching row `y`, as { kind, text, start, end }, both ends included.
export function linksOnRow(buffer: Buffer, y: number): Link[] {
  const line = buffer.getLine(y);
  if (!line) return [];
  const own = readRow(line, y);

  let top = y, bottom = y;
  while (top > 0 && y - top < MAX_ROWS && buffer.getLine(top)?.isWrapped) top--;
  while (bottom - y < MAX_ROWS && buffer.getLine(bottom + 1)?.isWrapped) bottom++;
  let text = "", at: Piece[] = [];
  for (let r = top; r <= bottom; r++) {
    const row = r === y ? own : readRow(buffer.getLine(r)!, r);
    text += row.text;
    at = at.concat(row.at);
  }

  const place = (kind: Link["kind"], m: { index: number; text: string }, cells: Piece[]): Link => {
    const a = cells[m.index], b = cells[m.index + m.text.length - 1];
    return { kind, text: m.text, start: { x: a.x, y: a.y }, end: { x: b.x + b.w - 1, y: b.y } };
  };
  const urls = urlsIn(text).map(m => place("url", m, at)).filter(l => l.start.y <= y && l.end.y >= y);

  // Names are looked for one row at a time: on a long joined line this
  // pattern backtracks badly. Part of an address is not a filename.
  const files = [...own.text.matchAll(PATHISH)]
    .map(m => place("file", { index: m.index, text: m[0] }, own.at))
    .filter(f => !urls.some(u => !before(f.end, u.start) && !before(u.end, f.start)));
  return [...urls, ...files];
}

const before = (a: Place, b: Place) => a.y < b.y || (a.y === b.y && a.x < b.x);

export const linkAt = (buffer: Buffer, x: number, y: number): Link | null =>
  linksOnRow(buffer, y).find(l => !before({ x, y }, l.start) && !before(l.end, { x, y })) || null;
