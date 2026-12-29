// OSC 7501, the Program Status Protocol: a program in a tab saying whether it
// is working, waiting on you, or done. Claude Code, Codex and
// OpenCode 2 send it.
// https://www.superlogical.com/rex/docs/build/program-status
//
// Everything here is text from whatever runs in the tab, so a file being
// printed can send it too. Only short values from a fixed alphabet are kept,
// and the message and title a report may carry are never read.

import type { AgentKind } from "../../../../types/settings.ts";
import type { ProgramStatus } from "../../../../types/state.ts";

type State = ProgramStatus["state"];
type Kind = NonNullable<ProgramStatus["kind"]>;

export const STATES: State[] = ["idle", "working", "blocked", "done", "error"];
const KINDS = new Set<string | undefined>(["permission", "question", "auth"]);
const MAX = 4096;
const KEY = /^[a-z]{1,16}$/;
const VALUE = /^[A-Za-z0-9_.,+/=-]*$/;
const SEGMENT = /^[A-Za-z0-9_.+-]{1,32}$/;

// Which agent a report names, for the mark on its tab.
const APPS: Record<string, AgentKind> = { "claude-code": "claude", claude: "claude", codex: "codex", gemini: "gemini", "gemini-cli": "gemini", opencode: "opencode" };
export const agentOf = (app: string | null | undefined): AgentKind | null => (app && APPS[app]) || null;

// The query a program sends to ask whether this terminal listens. Claude Code
// reports nothing until it is answered.
export const PROBE_REPLY = "\x1b]7501;?\x1b\\";

// One report: { probe } or { state, id, app, kind }, or null if it breaks the
// rules and is to be ignored.
export interface Report { state: State | "clear"; id: string; app: string | null; kind: Kind | null; probe?: undefined }
export function parse(data: unknown): Report | { probe: true } | null {
  if (typeof data !== "string" || data.length > MAX) return null;
  if (data === "?" || data.startsWith("?:")) return { probe: true };
  const f: Record<string, string> = {};
  for (const pair of data.split(":")) {
    const eq = pair.indexOf("=");
    if (eq < 1) continue;
    const k = pair.slice(0, eq), v = pair.slice(eq + 1);
    if (KEY.test(k) && VALUE.test(v)) f[k] = v;
  }
  const state = [...STATES, "clear" as const].find(s => s === f.state);
  if (!state) return null;
  const id = f.id && f.id.length <= 128 && f.id.split("/").length <= 8 && f.id.split("/").every(s => SEGMENT.test(s))
    ? f.id : "";
  return {
    state, id,
    app: f.app && SEGMENT.test(f.app) ? f.app : null,
    kind: state === "blocked" && KINDS.has(f.kind) ? f.kind as Kind : null,
  };
}

// What one program has reported, by task id. "" is the program as a whole.
export class Records {
  map = new Map<string, ProgramStatus>();
  cap: number;
  // The task that began last. OpenCode calls each by the ID of its conversation.
  task: string | null = null;
  constructor(cap = 64) { this.cap = cap; }

  apply(r: Report): void {
    if (r.state === "clear") {
      if (!r.id) this.map.clear();
      else for (const k of [...this.map.keys()]) if (k === r.id || k.startsWith(r.id + "/")) this.map.delete(k);
      return;
    }
    if (r.id && (r.state === "working" || r.state === "blocked") && !this.map.has(r.id)) this.task = r.id;
    this.map.delete(r.id);                 // newest last, so the oldest goes first
    this.map.set(r.id, { state: r.state, app: r.app, kind: r.kind });
    if (this.map.size > this.cap) this.map.delete(this.map.keys().next().value!);
  }

  // The program has gone back to the shell: what it was doing is over. A
  // result stays, so a finished agent still says so.
  exited(): void {
    for (const [k, v] of this.map) if (v.state !== "done" && v.state !== "error") this.map.delete(k);
  }

  // A key pressed in the tab: you have seen the result. If the program is
  // still there it is idle now; if it has gone, so has the record.
  touched(running: boolean): void {
    for (const [k, v] of this.map) {
      if (v.state !== "done" && v.state !== "error") continue;
      if (running) v.state = "idle"; else this.map.delete(k);
    }
  }

  // One state for the tab: whatever most needs you.
  summary(): ProgramStatus | null {
    const order: State[] = ["blocked", "error", "working", "done", "idle"];
    let best: ProgramStatus | null = null;
    for (const v of this.map.values()) if (!best || order.indexOf(v.state) < order.indexOf(best.state)) best = v;
    if (!best) return null;
    const app = [...this.map.values()].map(v => v.app).find(Boolean) || null;
    return { state: best.state, kind: best.kind, app, ...(this.task ? { task: this.task } : {}) };
  }
}
