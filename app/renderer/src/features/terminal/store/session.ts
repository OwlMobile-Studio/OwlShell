// Between a tab and what runs in it: its terminal, what is typed, and what the
// program there says about itself.
import * as Terminals from "../terminals.ts";
import * as Status from "../status.ts";
import { cleanTitle, keyOf, isLocalTab, noSession } from "../../../shared/util.ts";
import { state, byKey, groupOf, placeName } from "../../../shared/store/state.ts";
import { onScreen } from "../../groups/store/sides.ts";
import { entered } from "./last.ts";
import { readTalk } from "./talk.ts";
import { keysCame, statusCame } from "../../links/store/links.ts";
import { queryOfAgent } from "../../database/store/paneagent.ts";
import type { AgentKind } from "../../../../../types/settings.ts";
import type { Refused, SessionState, Stat } from "../../../../../types/ipc.ts";
import type { SessionTab, Tab } from "../../../../../types/state.ts";

// Filenames in output are openable. Which ones are real cannot be decided by
// regex, so each candidate is confirmed with the machine that owns the session
// before it lights up.
const statCache = new Map<string, Promise<Stat>>();   // by key|path, so hover is cheap
// While locked main says nothing about a file, and there is nobody to ask.
const known = (r: Stat | Refused): Stat => ("exists" in r ? r : { exists: false });

export function askStat(tab: SessionTab, p: string): Promise<Stat> {
  // A server session has no working folder to speak of -- what it calls its
  // cwd is the address you connected to -- so a bare name cannot be placed.
  // Reading it from the home folder would now and then open a different file
  // with the same name, which is worse than not offering the link at all.
  if (tab.server && !/^[/~]/.test(p)) return Promise.resolve({ exists: false });

  const key = `${keyOf(tab)}|${p}`;
  const had = statCache.get(key);
  if (had) return had;
  const q = (tab.server
    ? window.owl.sftp.stat(tab.server.id, p)
    : tab.device !== undefined
      ? window.owl.remote.stat(tab.device, tab.sid, p)
      : window.owl.files.stat(tab.sessionId, p)).then(known);
  statCache.set(key, q);
  // Output changes what exists, so a negative answer must not be remembered.
  q.then(r => { if (!r.exists) setTimeout(() => statCache.delete(key), 1500); })
   .catch(() => statCache.delete(key));
  return q;
}

// ---- terminal plumbing -------------------------------------------------
let panesHost: HTMLElement | null = null;
const pending: SessionTab[] = [];

// Where each side shows its terminals, by its place in the page.
const hosts: (HTMLElement | null)[] = [null, null];
export const setHost = (slot: 0 | 1, el: HTMLElement | null): void => { hosts[slot] = el; };
Terminals.setFront(() => hosts[state.slot]);

// Where a terminal is made, and is kept while no side shows it.
export function setPanesHost(el: HTMLElement): void {
  panesHost = el;
  for (const t of pending.splice(0)) ensureTerm(t);
  if (state.current) Terminals.show(keyOf(state.current));
}

export function ensureTerm(tab: SessionTab): void {
  if (!panesHost) { pending.push(tab); return; }
  Terminals.create(keyOf(tab), panesHost, onInput, onResize, onTitle,
    isLocalTab(tab) && tab.mark ? {
      mark: tab.mark,
      load: async () => { const r = await window.owl.suggest(tab.sessionId); return "commands" in r ? r : null; },
      onCommand: (...what) => entered(tab, ...what),
    } : null);
}

const onInput = (key: string, data: string) => {
  const t = sessionTab(key);
  if (!t) return;
  writeTo(t, data);
  keysCame(t, data);
  const r = records.get(key);
  if (r && t.status && (t.status.state === "done" || t.status.state === "error")) { r.touched(t.state === "running"); t.status = r.summary(); }
};

// ---- what a program in a tab says it is doing (OSC 7501) -----------------
// Kept per terminal, outside the reactive tab, which only gets the summary.
export const records = new Map<string, Status.Records>();

// Only one of these has a terminal, and so anything to say.
function sessionTab(key: string): SessionTab | null {
  const t = byKey.value.get(key);
  return t && !noSession(t) ? t : null;
}

Terminals.setStatusHandler((key, data) => {
  const t = sessionTab(key);
  const rep = Status.parse(data);
  if (!t || !rep) return;
  // Answering is what makes Claude Code start reporting.
  if (rep.probe) return writeTo(t, Status.PROBE_REPLY);
  let r = records.get(key);
  if (!r) records.set(key, r = new Status.Records());
  const was = t.status?.state, task = t.status?.task;
  r.apply(rep);
  t.status = r.summary();
  if (t.status?.state !== was || t.status?.task !== task) void readTalk(t, was === "working");
  const goesOn = statusCame(t, was);
  if (!goesOn && was === "working" && (t.status?.state === "done" || t.status?.state === "idle")) finished(t);
});

// A turn ended. Said only for a tab you are not looking at, and not for what
// a remote session replays when it is attached again: that is old news.
const REPLAY_MS = 3000;
export const AGENT_NAMES: Record<AgentKind, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini", opencode: "OpenCode" };
const finished = (t: SessionTab) => tell(t, "Task complete!");
// One that works for another, or that others work for, cannot go on without you.
export const needsYou = (t: SessionTab, what: string) => tell(t, what, true);
function tell(t: SessionTab, says: string, waits = false) {
  if (!state.prefs.notify) return;
  // One beside a query is looked at with it, and called after it.
  const beside = isLocalTab(t) ? queryOfAgent(t) : null;
  if (onScreen(beside || t) && document.hasFocus() && !state.lock.locked) return;
  if (t.device !== undefined && Date.now() - (t.attached || 0) < REPLAY_MS) return;
  const kind = Status.agentOf(t.status?.app);
  const agent = kind && AGENT_NAMES[kind];
  const g = groupOf(beside || t);
  // Group1.Claude.Rabbit 🐰: Task complete! The group and the tab are what tell
  // several agents apart, and you can rename either to say what it is for.
  // The agent goes underneath, unless the tab is already called after it.
  window.owl.notify({ key: keyOf(t), title: `${[placeName(g), beside?.name, t.name].filter(Boolean).join(".")}: ${says}`,
                      body: agent && !t.name.startsWith(agent) ? agent : "", ...(waits ? { waits: true } : {}) });
}

export const onResize = (key: string, cols: number, rows: number) => {
  const t = sessionTab(key);
  if (!t) return;
  if (t.device !== undefined) window.owl.remote.resize(t.device, t.sid, cols, rows);
  else window.owl.session.resize(t.sessionId, cols, rows);
};

const onTitle = (key: string, raw: string) => {
  const t = byKey.value.get(key);
  // A name you typed is yours. A program must not take it back.
  if (!t || t.renamed) return;
  const name = cleanTitle(raw);
  if (name && name !== t.name) t.name = name;
};

// Ctrl+V in a remote tab used to write to current.sessionId, which a remote
// tab does not have, so nothing happened at all.
export function writeTo(t: SessionTab, data: string): void {
  if (t.device !== undefined) window.owl.remote.write(t.device, t.sid, data);
  else window.owl.session.write(t.sessionId, data);
}

// Looking at a tab clears what it had to say, except the result of a tab that
// exists to run one command. Main does the same for local shells; a remote one
// has no way to know what is on screen here.
export const seen = (t: Tab, s: SessionState): boolean => s === "done" || (s === "failed" && !(isLocalTab(t) && t.run));

export function setTabState(key: string, s: SessionState, code?: number): void {
  const t = sessionTab(key);
  if (!t) return;
  const was = t.state;
  t.state = s === "failed" && onScreen(t) && seen(t, s) ? "idle" : s;
  // Back at the prompt: whatever the program was in the middle of is over.
  const r = records.get(key);
  if (r && was === "running" && s !== "running") { r.exited(); t.status = r.summary(); }
  t.exit = code;
  // An agent tab shows the agent until it has been seen to stop. Before its
  // first "running" the tab is still idle, and that is not stopping.
  if (isLocalTab(t) && t.run?.agent) {
    if (s === "running") t.up = "running";
    else if (t.up === "running" || s === "failed" || s === "done") t.up = null;
  }
}
