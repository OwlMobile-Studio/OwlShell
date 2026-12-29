// One xterm.js instance per session, kept alive across tab switches.
// Switching tabs must never dispose a terminal: that would lose scrollback.
//
// This module stays deliberately outside Vue's reactivity. An xterm Terminal
// wrapped in a reactive Proxy misbehaves, and its internals are not state the
// UI should ever re-render from.
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { SearchAddon } from "@xterm/addon-search";
import * as Suggest from "./suggest.ts";
import * as Blocks from "./blocks.ts";
import * as Find from "./find.ts";
import { linkAt, linksOnRow } from "./links.ts";
import type { Block, OnCommand } from "./blocks.ts";
import type { Mode } from "../../shared/colors.ts";

interface Pane {
  term: Terminal;
  fit: FitAddon;
  el: HTMLElement;
  stop?: () => void;
  blocks: ReturnType<typeof Blocks.attach> | null;
  search: SearchAddon;
  findCase?: boolean;               // how it was last searched
  home: HTMLElement;                // where it is while nothing shows it
  lent?: boolean;                   // beside something else, see place()
}
// What a shell that says where its prompt ends makes possible.
export interface Hints { mark: string; load: () => Promise<Suggest.Sources | null>; onCommand: OnCommand }
export interface LinkHandler {
  openUrl: (url: string) => void;
  hover: (key: string, token: string) => Promise<boolean>;
  open: (key: string, token: string) => void;
}
type FindHandler = (key: string, found: { index: number; count: number }) => void;
type StatusHandler = (key: string, data: string) => void;
// Which tab is meant: its key, or none for the one on screen.
type Id = string | null | undefined;

const pool = new Map<string, Pane>();   // by the tab's key
const paneOf = (id?: Id) => { const key = id ?? visible; return key === null ? undefined : pool.get(key); };
// A chosen font goes in front of these, so one that is later uninstalled, or
// lacks a character, still leaves a readable terminal.
const FONTS = '"Ubuntu Sans Mono","Ubuntu Mono","DejaVu Sans Mono",Consolas,monospace';
let fontFamily = FONTS;
let fontSize = 14;
let linkHandler: LinkHandler | null = null;
const MAC = window.owl?.platform === "darwin";
let cursorBlink = true;
let scrollback = 10000;
let visible: string | null = null;

// xterm paints its own canvas, so the CSS palette does not reach it: the
// terminal needs its own pair. Light is not dark inverted -- the ANSI
// colours are darkened so they stay readable on paper.
const THEMES: Record<Mode, ITheme> = {
  dark: {
    background: "#171613", foreground: "#ece6d8", cursor: "#f2a93b",
    selectionBackground: "#3b362c",
    black: "#171613", red: "#e58469", green: "#93ba76", yellow: "#f2a93b",
    blue: "#8fb4d0", magenta: "#c3a0cf", cyan: "#86b8b4", white: "#ece6d8",
    brightBlack: "#6d6658", brightRed: "#f09b84", brightGreen: "#a8cc8c",
    brightYellow: "#ffbd58", brightBlue: "#a7c8de", brightMagenta: "#d4b8dd",
    brightCyan: "#9fcbc7", brightWhite: "#ffffff",
  },
  light: {
    background: "#fbf8f1", foreground: "#2b2720", cursor: "#b9731a",
    selectionBackground: "#e6ddc8",
    black: "#2b2720", red: "#b4482b", green: "#4e7a35", yellow: "#9a6a12",
    blue: "#2f5d80", magenta: "#7c4a8a", cyan: "#2c6b66", white: "#6f6756",
    brightBlack: "#9a917e", brightRed: "#9c3a21", brightGreen: "#3f6529",
    brightYellow: "#845909", brightBlue: "#244c6b", brightMagenta: "#663a74",
    brightCyan: "#235753", brightWhite: "#2b2720",
  },
};
let mode: Mode = "dark";
let accent: string | null = null;

const themeNow = () => ({ ...THEMES[mode], ...(accent ? { cursor: accent } : {}) });

// Changing theme must not dispose a terminal: that would lose scrollback.
export function setTheme(next: Mode, accentColor?: string | null): Mode {
  mode = THEMES[next] ? next : "dark";
  accent = accentColor || null;
  const theme = themeNow();
  for (const t of pool.values()) {
    t.term.options.theme = theme;
    // Cheap insurance, not a fix for anything observed: the WebGL renderer
    // caches glyphs in a colour-keyed atlas. A real window repaints correctly
    // on its own (verified across four switches); only an OFFSCREEN window
    // goes blank, and that path is used by tests, not by the app.
    try { t.term.clearTextureAtlas?.(); } catch {}
    try { t.term.refresh(0, t.term.rows - 1); } catch {}
  }
  return mode;
}

export function create(id: string, host: HTMLElement, onInput: (id: string, data: string) => void,
                       onResize: (id: string, cols: number, rows: number) => void,
                       onTitle?: (id: string, title: string) => void, hints?: Hints | null): Terminal {
  const had = pool.get(id);
  if (had) return had.term;
  const el = document.createElement("div");
  el.className = "pane";
  el.hidden = true;
  host.append(el);

  const term = new Terminal({
    fontFamily, fontSize, cursorBlink, scrollback,
    allowProposedApi: true,
    theme: themeNow(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Searching this tab's scrollback. One per terminal, because the matches
  // and which of them is active belong to the buffer, not to the bar.
  const search = new SearchAddon();
  term.loadAddon(search);
  // The addon's own names stop here: everything above speaks index and count.
  search.onDidChangeResults(r => findHandler?.(id, { index: r.resultIndex, count: r.resultCount }));
  term.open(el);
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch { /* canvas fallback is fine, just slower */ }

  // Web addresses and filenames in output are openable: the shell is already
  // the file browser. Which names are real files cannot be decided by regex,
  // so each is confirmed with the machine that owns the session.
  const links = linkHandler;
  if (links) {
    let over: unknown = null;                    // the link under the pointer
    term.registerLinkProvider({
      provideLinks(line, done) {        // `line` and the ranges count from 1
        const found = linksOnRow(term.buffer.active, line - 1).map(l => ({
          range: { start: { x: l.start.x + 1, y: l.start.y + 1 }, end: { x: l.end.x + 1, y: l.end.y + 1 } },
          text: l.text,
          // Ctrl+click, as in Ubuntu's terminal: a plain click is too easily
          // an accident. Shift+click selects.
          activate: (e: MouseEvent) => {
            if (!(MAC ? e.metaKey : e.ctrlKey)) return;
            if (l.kind === "url") links.openUrl(l.text);
            else links.open(id, l.text);
          },
          hover: async () => {
            over = l;
            // Only a name that turns out to be a file is said to open.
            if (l.kind === "file" && !await links.hover(id, l.text)) return;
            if (over === l) el.title = `${MAC ? "Cmd" : "Ctrl"}+click to ${l.kind === "url" ? "open" : "view"}`;
          },
          leave: () => { over = null; el.title = ""; },
        }));
        done(found.length ? found : undefined);
      },
    });
  }
  // OSC 0 / OSC 2: the program running in the shell naming its own tab.
  // vim, ssh, tmux and Ubuntu's default bashrc all do this.
  if (onTitle) term.onTitleChange(title => onTitle(id, title));
  // OSC 7501: a program saying whether it is working or waiting on you.
  term.parser.registerOscHandler(7501, data => { statusHandler?.(id, data); return true; });
  term.onData(d => onInput(id, d));
  term.onResize(({ cols, rows }) => onResize(id, cols, rows));
  // OSC 133: the shell saying where its prompt ends, what was entered and how
  // it ended. Two readers want those marks, and xterm stops at the first
  // handler that claims one, so there is a single handler and they subscribe.
  let stop: Pane["stop"], blocks: Pane["blocks"] = null;
  if (hints) {
    const readers: ((data: string) => void)[] = [];
    term.parser.registerOscHandler(133, data => {
      for (const f of readers) f(data);
      return true;
    });
    const on133: Blocks.On133 = f => { readers.push(f); };
    stop = Suggest.attach(term, hints.mark, hints.load, d => onInput(id, d), on133);
    blocks = Blocks.attach(term, hints.mark, on133, hints.onCommand);
  }
  pool.set(id, { term, fit, el, stop, blocks, search, home: host });
  return term;
}

// Where the side of the window that has the focus shows its terminal.
let front: () => HTMLElement | null = () => null;
export const setFront = (f: typeof front) => { front = f; };

// Shows a terminal in there, and no other: none at all for a tab without one.
export function put(id: string | null, into: HTMLElement): void {
  for (const [key, p] of pool) if (!p.lent && p.el.parentElement === into) p.el.hidden = key !== id;
  const t = id === null ? undefined : pool.get(id);
  if (!t || t.lent) return;
  if (t.el.parentElement !== into) into.append(t.el);
  t.el.hidden = false;
  refit(id);
}
// The place is going, and what is in it is not.
export function release(from: HTMLElement): void {
  for (const p of pool.values()) if (!p.lent && p.el.parentElement === from) { p.el.hidden = true; p.home.append(p.el); }
}

// The tab with the focus, and the keyboard with it unless something else in
// there has it.
export function show(id: string, keys = true): void {
  const into = front();
  if (into) put(id, into);
  visible = id;
  if (!keys) return;
  const t = pool.get(id), now = document.activeElement;
  if (t) t.term.focus();
  // Or what is typed next goes to the terminal on the other side.
  else if (now instanceof HTMLElement && focused() !== null && !into?.closest(".half")?.contains(now)) now.blur();
}

// Beside something else, whatever is on screen in the panes: it stays there, and
// keeps its scrollback, until it is put away again.
export function place(id: string, into: HTMLElement): void {
  const t = pool.get(id);
  if (!t) return;
  t.lent = true;
  into.append(t.el);
  t.el.hidden = false;
  refit(id);
}
export function unplace(id: string): void {
  const t = pool.get(id);
  if (!t?.lent) return;
  t.el.hidden = true;
  t.home.append(t.el);
  t.lent = false;
}
// The one with the keyboard, if any.
export const focused = (): string | null => [...pool].find(([, t]) => t.el.contains(document.activeElement))?.[0] ?? null;

// All that are on screen, or one of them.
export function refit(id?: Id): void {
  for (const [key, t] of pool) if (!t.el.hidden && (!id || key === id)) try { t.fit.fit(); } catch { /* zero-size during layout */ }
}

// Which, if any, mouse protocol the running program has turned on. A program
// that claims the mouse should receive the right-click, not us.
export const mouseMode = (id?: Id) => paneOf(id)?.term.modes.mouseTrackingMode || "none";

export const selectAll = (id?: Id) => paneOf(id)?.term.selectAll();
export const clear = (id?: Id) => paneOf(id)?.term.clear();

// The cell under the pointer, in the buffer's own row numbers. xterm has no
// public cell-at-point API, so it is derived from the screen box. If that ever
// stops lining up, callers simply find nothing there and leave their menu item
// out, which is why none of them has to trust it.
function cellAt(t: Pane, clientX: number, clientY: number): { col: number; row: number } | null {
  const screen = t.el.querySelector(".xterm-screen");
  if (!screen) return null;
  const r = screen.getBoundingClientRect();
  if (!r.width || !r.height) return null;

  const col = Math.floor((clientX - r.left) / (r.width / t.term.cols));
  const row = Math.floor((clientY - r.top) / (r.height / t.term.rows));
  if (col < 0 || row < 0 || col >= t.term.cols || row >= t.term.rows) return null;
  return { col, row: t.term.buffer.active.viewportY + row };
}

// The filename under the pointer, for "View" in the context menu.
export function tokenAt(id: Id, clientX: number, clientY: number): string | null {
  const t = paneOf(id);
  if (!t) return null;
  const cell = cellAt(t, clientX, clientY);
  if (!cell) return null;
  const link = linkAt(t.term.buffer.active, cell.col, cell.row);
  return link?.kind === "file" ? link.text : null;
}

// ---------------------------------------------------------------- commands
// What the shell has run here, from its own marks. See blocks.ts. A tab with
// no shell hook -- a server, a sandbox, a shell we have no hook for -- has
// none of this, and every one of these answers nothing.

// The command under the pointer, or null.
export function blockAt(id: Id, clientX: number, clientY: number): Block | null {
  const t = paneOf(id);
  if (!t?.blocks) return null;
  const cell = cellAt(t, clientX, clientY);
  return cell ? t.blocks.at(cell.row) : null;
}

// The command running here, or the last one that ran.
export const lastBlock = (id?: Id): Block | null => paneOf(id)?.blocks?.last() || null;

// Whether Ctrl+Up and Ctrl+Down are OwlShell's to take in this tab. While a
// program is running they are its own, and inside a full-screen one there is
// no scrollback to jump through anyway.
export function canJump(id?: Id): boolean {
  const t = paneOf(id);
  return !!t?.blocks && t.term.buffer.active.type === "normal" && !t.blocks.busy();
}

// Scrolls the command before or after the one at the top of the screen to the
// top. False when there is none that way, so nothing moves at either end.
export function jumpPrompt(id: Id, dir: number): boolean {
  const t = paneOf(id);
  if (!t?.blocks) return false;
  const row = Blocks.stepRow(t.blocks.rows(), t.term.buffer.active.viewportY, dir);
  if (row === null) return false;
  t.term.scrollToLine(row);
  return true;
}

// ---------------------------------------------------------------- find
// Every tab can be searched, including a server's and a sandbox's: this reads
// the buffer and needs nothing from the shell.

// Scrolls to a match and highlights the rest. `incremental` keeps the match
// you are on while the query is still growing, which is what makes typing in
// the field feel like searching rather than jumping.
interface FindOptions { back?: boolean; caseSensitive?: boolean; incremental?: boolean }
export function find(id: Id, query: string, { back = false, caseSensitive = false, incremental = false }: FindOptions = {}): boolean {
  const t = paneOf(id);
  if (!t) return false;
  if (!query) { t.search.clearDecorations(); t.findCase = undefined; return false; }
  // The addon keeps the matches it highlighted for a term and does not count
  // them again when only the options change, so a changed option has to throw
  // them away first. Without this, turning on Match case moves to the next
  // match of the old, wider set and goes on reporting that set's count.
  // Checked against @xterm/addon-search 0.16.0.
  if (t.findCase !== undefined && t.findCase !== caseSensitive) t.search.clearDecorations();
  t.findCase = caseSensitive;
  const opts = { caseSensitive, incremental,
                 decorations: Find.decorations(mode, accent || THEMES[mode].cursor!) };
  return back ? t.search.findPrevious(query, opts) : t.search.findNext(query, opts);
}

// Takes the highlights away, for closing the bar or leaving a tab. The match
// you stopped on stays selected, whatever the addon's typings say about this
// clearing the selection too -- checked, and welcome: closing the bar leaves
// the line you were looking for ready to copy.
export const findClear = (id?: Id) => paneOf(id)?.search.clearDecorations();
// Only the active match, so the selection shows through while the field is
// not the thing with the keyboard.
export const findBlur = (id?: Id) => paneOf(id)?.search.clearActiveDecoration();
export const setFindHandler = (h: FindHandler) => { findHandler = h; };
let findHandler: FindHandler | null = null;

// Text from the clipboard, as a terminal sends it: Enter between the lines
// rather than a line feed, which is Ctrl+J and makes nano join them up, and
// marked as a paste for a program that asked to be told. An escape in the text
// could end that mark early and have the rest taken as typed, so none goes in.
export const paste = (id: string, text: string) => pool.get(id)?.term.paste(text.replace(/\x1b/g, ""));

// Whether what runs there asked to be told a paste from typing.
export const takesPaste = (id: string): boolean => !!pool.get(id)?.term.modes.bracketedPasteMode;

export const write = (id: string, data: string) => pool.get(id)?.term.write(data);
export const sizeOf = (id: string): [cols: number, rows: number] => { const t = pool.get(id)?.term; return t ? [t.cols, t.rows] : [80, 24]; };
export const has = (id: string) => pool.has(id);
export const selection = (id?: Id) => paneOf(id)?.term.getSelection() || "";

export function dispose(id: string): void {
  const t = pool.get(id);
  if (!t) return;
  t.stop?.();
  t.term.dispose();
  t.el.remove();
  pool.delete(id);
  if (visible === id) visible = null;
}

export function setFontSize(px: number): number {
  fontSize = Math.max(8, Math.min(32, px));
  for (const t of pool.values()) t.term.options.fontSize = fontSize;
  refit();
  return fontSize;
}
export const getFontSize = () => fontSize;

// An empty name means the default.
export function setFontFamily(name: string | null | undefined): void {
  const clean = String(name || "").replace(/["\\]/g, "").trim();
  fontFamily = clean ? `"${clean}",${FONTS}` : FONTS;
  for (const t of pool.values()) t.term.options.fontFamily = fontFamily;
  refit();
}

export const setLinkHandler = (h: LinkHandler) => { linkHandler = h; };
let statusHandler: StatusHandler | null = null;
export const setStatusHandler = (h: StatusHandler) => { statusHandler = h; };

// Applies to terminals opened from now on; xterm cannot resize scrollback
// under a live buffer, so existing tabs keep what they have.
export function setBehaviour({ cursorBlink: cb, scrollback: sb }: { cursorBlink?: boolean; scrollback?: number } = {}): void {
  if (typeof cb === "boolean") {
    cursorBlink = cb;
    for (const t of pool.values()) t.term.options.cursorBlink = cb;
  }
  if (sb !== undefined && Number.isFinite(sb)) scrollback = Math.max(200, Math.min(200000, sb));
}
