// Keys come from tabsh/README.md, which was already designed.
import * as Terminals from "../terminal/terminals.ts";
import { state, ui, byKey, select, closeTab, rename, newTab, openQuery, moveToGroup, writeTo,
         openRun, openServers, toggleSidebar, openFind, lockNow, firstVisible, goToSide, sideOf, toggleSplit, togglePad, switchSpace, openSpaces } from "../../store.ts";
import { quote, noSession, keyOf } from "../../shared/util.ts";
import { isDatabaseGroup } from "./groups.ts";

const step = (n: number) => {
  const list = state.currentGroup?.tabs || [];
  if (list.length < 2) return;
  const at = state.current ? list.indexOf(state.current) : -1;
  select(list[(at + n + list.length) % list.length]);
};
const zoom = (d: number) =>
  window.owl.settings.set({ fontSize: Terminals.setFontSize(Terminals.getFontSize() + d) });

// The terminal with the keyboard, which can be an agent's beside a query.
const typingIn = () => byKey.value.get(Terminals.focused() ?? "") || state.current;

export async function copy() {
  // The address in the server bar is the page's own text, not the terminal's.
  const page = getSelection();
  if (page && !page.isCollapsed && page.anchorNode?.parentElement?.closest(".serverbar .where"))
    return document.execCommand("copy");
  const t = typingIn();
  if (!t || noSession(t)) return;
  const sel = Terminals.selection(keyOf(t));
  if (sel) await navigator.clipboard.writeText(sel);
}

// The whole of what the last command printed. Out of a screenful of an agent's
// output this is the thing worth having, and selecting it by hand is the part
// nobody enjoys. The shell says where it starts and ends; see blocks.ts.
export async function copyOutput() {
  const t = state.current;
  if (!t || noSession(t)) return;
  const b = Terminals.lastBlock();
  if (b?.output) await navigator.clipboard.writeText(b.output);
}

export async function paste() {
  const t = typingIn();
  if (!t || noSession(t)) return;         // nothing to type into

  // An image cannot be typed into a shell. Put it where that shell can open it
  // and paste the path instead -- which is what a CLI wants anyway.
  const clip = await clipboardImage();
  if (clip) {
    const res = await window.owl.files.pasteImage(
      t.device !== undefined ? { device: t.device, sid: t.sid } : { id: t.sessionId },
      clip.bytes, clip.ext);
    if (res.error !== undefined) return alert(`Could not paste that image.\n\n${res.error}`);
    if (res.path) return writeTo(t, quote(res.path));
  }

  const text = await navigator.clipboard.readText().catch(() => "");
  if (text) Terminals.paste(keyOf(t), text);
}

// Reading the clipboard belongs here, not in main: this is ordinary Chromium
// and behaves the same on Linux and Windows.
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
async function clipboardImage(): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (!navigator.clipboard?.read) return null;
  let items: ClipboardItem[];
  try { items = await navigator.clipboard.read(); }
  catch { return null; }            // no permission, or nothing to read
  for (const item of items) {
    const type = item.types.find(x => x.startsWith("image/"));
    if (!type) continue;
    try {
      const blob = await item.getType(type);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength) return { bytes, ext: EXT[type] || "png" };
    } catch { /* try the next item */ }
  }
  return null;
}

// What a key does here, or null for one that is not ours.
export function shortcut(e: KeyboardEvent): (() => unknown) | null {
  const ctrl = e.ctrlKey && !e.altKey;
  const shift = e.shiftKey;
  const k = e.key.toLowerCase();
  if (ctrl && shift && k === "t") return () => { const g = state.currentGroup || firstVisible(); if (g) { if (g.device === undefined && isDatabaseGroup(g)) { openQuery(g); } else newTab(g); } };
  if (ctrl && shift && k === "w") return () => state.current && closeTab(state.current);
  if (ctrl && shift && k === "p") return () => { ui.search = true; };
  if (ctrl && !shift && k === "k") return () => { ui.search = true; };
  if (ctrl && shift && k === "r") return () => state.current && rename(state.current);
  // They are about the other groups, and a window for one has none.
  if (ctrl && shift && state.own && ["g", "a", "b", "d"].includes(k)) return () => {};
  if (ctrl && shift && k === "g") return moveToGroup;
  if (ctrl && shift && k === "e") return openRun;
  if (ctrl && shift && k === "s") return () => openServers();
  if (ctrl && shift && k === "a") return () => openSpaces();
  if (ctrl && shift && k === "c") return copy;
  if (ctrl && shift && k === "v") return paste;
  if (ctrl && shift && k === "b") return toggleSidebar;
  if (ctrl && shift && k === "o") return copyOutput;
  if (ctrl && shift && k === "d") return toggleSplit;
  if (ctrl && shift && k === "j") return togglePad;
  // Only with two sides: they select text in some programs.
  if (ctrl && shift && (k === "arrowleft" || k === "arrowright") && state.split) {
    const to = k === "arrowleft" ? "left" : "right";
    return () => { if (state.currentGroup && sideOf(state.currentGroup) !== to) goToSide(); };
  }
  if (ctrl && shift && k === "l" && state.lock.on) return lockNow;
  // Only over an explorer: at a shell prompt Ctrl+L clears the screen.
  if (ctrl && !shift && k === "l" && state.current?.kind === "files") return () => { ui.address++; };
  // Not plain Ctrl+F: that is forward-char at a shell prompt, and the terminal
  // keeps the keys it already had. Ctrl+Shift+F is what a terminal uses here.
  if (ctrl && shift && k === "f") return openFind;
  // Jumping from one command to the one before it. Only while the shell itself
  // is at the prompt: a running program keeps every key it would otherwise
  // lose, which is what makes this safe to take from the terminal at all.
  if (ctrl && !shift && (k === "arrowup" || k === "arrowdown")) {
    if (!Terminals.canJump()) return null;
    return () => Terminals.jumpPrompt(null, k === "arrowup" ? -1 : 1);
  }
  if (ctrl && e.key === "PageDown") return () => step(1);
  if (ctrl && e.key === "PageUp") return () => step(-1);
  if (ctrl && (k === "=" || k === "+")) return () => zoom(1);
  if (ctrl && k === "-") return () => zoom(-1);
  if (ctrl && k === "0") return () => window.owl.settings.set({ fontSize: Terminals.setFontSize(14) });
  // By where the key is: with Shift it types something else on most keyboards.
  // After the zoom, which is Shift and a number key on some.
  const nth = ctrl && shift && /^Digit([1-9])$/.exec(e.code);
  const space = nth && state.spaces[+nth[1] - 1];
  if (space) return () => switchSpace(space);
  if (e.altKey && !ctrl && /^[1-9]$/.test(e.key)) {
    const i = +e.key - 1;
    return () => { const t = state.currentGroup?.tabs[i]; if (t) select(t); };
  }
  return null;
}
