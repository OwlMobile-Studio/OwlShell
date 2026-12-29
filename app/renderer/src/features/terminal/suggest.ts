// The rest of a command, shown dimmed after the cursor while typing at a
// shell prompt. Right arrow takes it. Nothing is ever run from here.
//
// What has been typed is read off the screen, not guessed from keys: the shell
// marks where its prompt ends (see app/shell/bashrc), and it is the only one
// who knows what Tab, history or an edit did to the line. Whenever the screen
// does not look exactly like a line being typed at its end, nothing is shown.
import { match } from "./match.ts";
import type { IMarker, Terminal } from "@xterm/xterm";
import type { On133 } from "./blocks.ts";

const ASK_MS = 5000;        // how often a tab asks for commands and history anew
const SETTLE_MS = 30;       // a key just sent may not be on screen yet
const MAX_RECENT = 500;

let enabled = true;
const redraws = new Set<() => void>();
export function setEnabled(v: boolean): void { enabled = v; for (const f of redraws) f(); }

// Run in any tab since the app started. bash writes its history file only
// when a shell ends, so without this the newest commands would be missing.
let recent: string[] = [];
function remember(cmd: string | undefined) {
  if (!cmd || /^\s/.test(cmd)) return;     // a leading space means "do not record"
  recent = [cmd, ...recent.filter(c => c !== cmd)].slice(0, MAX_RECENT);
}

// What a tab has to suggest from.
export interface Sources { commands: string[]; history: string[] }

// `on133` subscribes to the shell's OSC 133 marks: terminals.ts owns the one
// handler, since the blocks in blocks.ts read the same marks.
export function attach(term: Terminal, mark: string, load: () => Promise<Sources | null>,
                       send: (text: string) => void, on133: On133): () => void {
  let at: { marker: IMarker; x: number; prompt: string } | null = null;   // where typing starts
  let known: Sources | null = null, askedAt = 0, asking = false;
  let line = 0;             // counts commands, to drop an answer about the last one
  let rest = "", lastInput = 0;

  const ghost = document.createElement("div");
  ghost.className = "ghost";
  ghost.hidden = true;
  term.element!.querySelector(".xterm-screen")!.append(ghost);

  const hide = () => { rest = ""; ghost.hidden = true; };
  const forget = () => { at?.marker.dispose(); at = null; hide(); };

  // From the prompt's end to a position, or null if that is not one line.
  function read(row: number, col: number): string | null {
    const buf = term.buffer.active;
    if (!at || at.marker.isDisposed || buf.type !== "normal") return null;
    const top = at.marker.line;
    // Something drew over the prompt: a history search, for one.
    if (row < top || buf.getLine(top)?.translateToString(false, 0, at.x) !== at.prompt) return null;
    let text = "";
    for (let y = top; y <= row; y++) {
      const line = buf.getLine(y);
      if (!line || (y > top && !line.isWrapped)) return null;
      text += line.translateToString(false, y === top ? at.x : 0, y === row ? col : undefined);
    }
    return text;
  }

  async function refresh() {
    if (asking || Date.now() - askedAt < ASK_MS) return;
    asking = true;
    const during = line;
    let got: Sources | null = null;
    try { got = await load(); } catch { /* keep what there was */ }
    asking = false;
    if (during === line) { known = got || known; askedAt = Date.now(); }
    update();
  }

  function update() {
    hide();
    if (!enabled || !at) return;
    const buf = term.buffer.active;
    const row = buf.baseY + buf.cursorY, col = buf.cursorX;
    if (buf.viewportY !== buf.baseY || col >= term.cols) return;
    const typed = read(row, col);
    if (!typed?.trim()) return;
    // Only at the end of the line. This also gives way to a shell that shows
    // suggestions of its own.
    if (buf.getLine(row)!.translateToString(true, col) || buf.getLine(row + 1)?.isWrapped) return;
    refresh();
    const hit = match(typed, { commands: known?.commands || [],
                               history: [...recent, ...(known?.history || [])] });
    if (hit) draw(hit.slice(typed.length), col, buf.cursorY);
  }

  function draw(text: string, col: number, row: number) {
    const box = ghost.parentElement!.getBoundingClientRect();
    if (!box.width) return;
    const w = box.width / term.cols, h = box.height / term.rows;
    const room = term.cols - col;
    rest = text;
    ghost.textContent = text.length > room ? text.slice(0, room - 1) + "…" : text;
    const { fontFamily, fontSize, theme } = term.options;
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${fontSize}px ${fontFamily}`;
    Object.assign(ghost.style, {
      left: `${col * w}px`, top: `${row * h}px`, height: `${h}px`, lineHeight: `${h}px`,
      fontFamily, fontSize: `${fontSize}px`, color: theme!.brightBlack,
      letterSpacing: `${w - pen.measureText("m").width}px`,   // onto the grid
    });
    ghost.hidden = false;
  }

  on133(data => {
    if (data === `B;owl=${mark}`) {
      at?.marker.dispose();
      const buf = term.buffer.active;
      const marker = term.registerMarker(0);
      at = marker && { marker, x: buf.cursorX,
        prompt: buf.getLine(buf.baseY + buf.cursorY)!.translateToString(false, 0, buf.cursorX) };
    } else if (data === `C;owl=${mark}`) {
      // Entered: the cursor is on the line below the command.
      const buf = term.buffer.active;
      remember(read(buf.baseY + buf.cursorY - 1, term.cols)?.trimEnd());
      forget();
      line++; known = null; askedAt = 0;   // it may have changed the folder, or what is in it
    }
  });

  term.onData(() => { lastInput = Date.now(); });
  term.onWriteParsed(update);
  term.onScroll(update);
  // Wrapping moves the text. The shell draws its prompt again, mark included.
  term.onResize(forget);

  term.attachCustomKeyEventHandler(e => {
    if (e.type !== "keydown" || e.key !== "ArrowRight" || !rest) return true;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return true;
    if (Date.now() - lastInput < SETTLE_MS) return true;
    e.preventDefault();
    const text = rest;
    hide();
    lastInput = Date.now();
    send(text);
    return false;
  });

  redraws.add(update);
  return () => { redraws.delete(update); };
}
