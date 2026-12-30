// The scratchpad: one text for the whole window, whatever group or tab is on
// screen. It can hold a password, so it and what was sent from it are in memory
// and nowhere else.
import { reactive } from "vue";
import * as Terminals from "../terminals.ts";
import { remember, runsEach } from "../scratch.ts";
import { isLocalTab, keyOf, noSession } from "../../../shared/util.ts";
import { state } from "../../../shared/store/state.ts";
import { writeTo } from "./session.ts";
import type { SessionTab, Tab } from "../../../../../types/state.ts";

export const pad = reactive<{ text: string; open: boolean; sent: string[] }>({ text: "", open: false, sent: [] });

export const toTerminal = (): void => { if (state.current && !noSession(state.current)) Terminals.show(keyOf(state.current)); };

export function togglePad(): void {
  pad.open = !pad.open;
  if (!pad.open) toTerminal();
}

// Why nothing can be sent to a tab, or null when it can.
export function whyNoSend(t: Tab | null): string | null {
  if (!t || noSession(t)) return "No terminal here";
  if (t.server && t.lost) return "Disconnected";
  if (isLocalTab(t) && t.killed) return "Its shell was killed";
  if (t.device !== undefined && !state.net?.devices.find(d => d.pin === t.device)?.online) return "Offline";
  return null;
}

// Puts it at the prompt, and presses Enter only if it is to run. True when the
// text went, so that the pane knows whether to empty itself.
export function sendTo(t: SessionTab, text: string, run: boolean): boolean {
  if (!text.trim() || whyNoSend(t)) return false;
  const key = keyOf(t);
  if (runsEach(text, Terminals.takesPaste(key)) &&
      !confirm(`Send ${text.split("\n").length} lines to "${t.name}"?\n\nWhat runs there does not tell a paste from typing, so each line but the last runs at once.`)) return false;
  Terminals.paste(key, text);
  if (run) writeTo(t, "\r");
  pad.sent = remember(pad.sent, text);
  return true;
}
