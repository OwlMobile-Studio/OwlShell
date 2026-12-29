// Tabs that come back: from the last run, from a hidden group, and from the
// cards of an empty one. See docs/workspace.md.
import { toRaw } from "vue";
import { address, isLocalTab } from "../../../shared/util.ts";
import { fitsGroup, isSavedTab, needsStart, readLast } from "../workspace.ts";
import { isDatabaseGroup, isShellGroup } from "../groups.ts";
import { firstOf } from "../../database/store/databases.ts";
import { openCollection } from "../../mongodb/store/docs.ts";
import { openTable } from "../../sql/store/tables.ts";
import { openQuery } from "../../sql/store/queries.ts";
import { state, plain, allTabs, groupOf } from "../../../shared/store/state.ts";
import { persist, hold, release } from "../../../shared/store/saving.ts";
import { AGENT_NAMES } from "../../terminal/store/session.ts";
import { canRerun } from "../../terminal/store/last.ts";
import { newTab, openFiles, select } from "./tabs.ts";
import { animalName } from "../../terminal/animals.ts";
import { canResume, tabInTalk } from "../../terminal/store/talk.ts";
import { endTab } from "./closing.ts";
import { startRun } from "../../terminal/store/runs.ts";
import { openServer } from "../../servers/store/servers.ts";
import type { AgentKind, ClosedTab, SavedTab, Startable } from "../../../../../types/settings.ts";
import type { Group, LocalGroup, Tab } from "../../../../../types/state.ts";

// ---- tabs brought back from the last run --------------------------------
// A tab that only describes something to start: an agent, a project command
// or a server. It owns no session and writes to none, which is the whole of
// why OwlShell can reopen your tabs without running anything you did not ask
// it to. One click, in SleepPane.vue, turns it into the real thing.
//
// `run` is deliberately not copied onto the tab: the strip's play button and
// the run bar both key off that, and neither has a session to act on here.
let nextSleep = 0;
function sleeper(g: LocalGroup, sleep: Startable, at = g.tabs.length): Tab {
  g.tabs.splice(at, 0, {
    id: `Z${++nextSleep}`, kind: "asleep", sleep, state: "idle",
    name: sleep.name, renamed: true, cwd: "",
  });
  return g.tabs[at];
}

// What a sleeping tab would be: for the strip's icon and the pane's wording.
export const sleepAgent = (t: Tab): AgentKind | null =>
  (t.kind === "asleep" && t.sleep.kind === "agent" && t.sleep.run.agent) || null;
export function sleepWhat(t: { sleep?: SavedTab }): string {
  const s = t.sleep;
  if (!s) return "";
  if (s.kind === "server") {
    const server = state.servers.find(x => x.id === s.server);
    return server ? address(server) : "a server that is no longer in your list";
  }
  return s.kind === "agent" || s.kind === "run" ? s.run.command : "";
}

// Starts it for real, in the place the sleeping tab was holding. The sleeper
// is only dropped once there is something to drop it for, so a server that
// refuses or a command that will not start leaves the tab where it was.
export async function wake(t: Tab, resume = false): Promise<void> {
  const g = groupOf(t);
  if (!g || g.device !== undefined || t.kind !== "asleep" || t.waking) return;
  const s = t.sleep;
  // Two tabs in one conversation do not see each other's work.
  const has = resume && s.kind === "agent" ? tabInTalk(s.run.talk) : null;
  if (has) return select(has);
  const at = g.tabs.indexOf(t);
  t.waking = true;
  let made: Tab | null = null;
  try {
    if (s.kind === "server") {
      const server = state.servers.find(x => x.id === s.server);
      if (!server) {
        alert(`"${s.name}" cannot be opened: that server is no longer in your list.`);
        return;
      }
      made = await openServer(g, server, at);
    } else {
      made = await startRun(g, { ...s.run }, at, resume);
    }
  } finally { t.waking = false; }
  if (!made) return;
  const i = g.tabs.indexOf(t);
  if (i >= 0) g.tabs.splice(i, 1);
  persist();
}

// ---- tabs closed in a group ----------------------------------------------
// The cards on an empty group's page. Unlike a tab brought back at startup
// these do start what they describe: pressing one is asking for it.
export const recentTabs = (g: Group | null | undefined): ClosedTab[] => (!g || g.device !== undefined ? []
  : (g.recent || []).filter(s =>
      fitsGroup(s, g) && (s.kind !== "server" || state.servers.some(x => x.id === s.server))));

let reopening = false;
// An agent goes on with its conversation, unless `anew` or it is not there any more.
export async function openRecent(g: LocalGroup, s: ClosedTab, anew = false): Promise<void> {
  if (reopening) return;            // a second click while the first is starting
  reopening = true;
  try {
    // Isolated by the group's own rules, which hold more than a tab records.
    const sandbox = plain(g.sandbox) || null;
    let made: Tab | null = null;
    if (s.kind === "files") made = openFiles(g, s.rel || "", null, { name: s.name });
    else if (s.kind === "server") {
      const server = state.servers.find(x => x.id === s.server);
      if (server) made = await openServer(g, server);
    } else if (s.kind === "agent" && s.run.agent) {
      const has = anew ? null : tabInTalk(s.run.talk);
      if (has) return select(has);
      const resume = !anew && await canResume(s.run);
      const names = allTabs.value.map(t => t.name);
      const name = names.includes(s.name) ? animalName(AGENT_NAMES[s.run.agent] || s.run.agent, names) : s.name;
      made = await startRun(g, { ...plain(s.run), name, key: `agent\n${s.run.command}\n${Date.now()}` }, undefined, resume);
    } else if (s.kind === "table" || s.kind === "docs" || s.kind === "query") return;       // no card is made of one
    else if (s.kind !== "shell") made = await startRun(g, { ...plain(s.run), name: s.name, sandbox });
    else made = await newTab(g, { cwd: s.cwd || undefined, name: s.name || undefined, renamed: !!s.name, sandbox });
    if (!made) return;              // it said why, and the card is still there
    g.recent = (g.recent || []).filter(x => x !== s);
    persist();
  } finally { reopening = false; }
}

// One group's tabs, in the order they were in. Opened one at a time: the order
// is the point, and twelve shells starting at once is no faster than twelve
// starting in a row.
export async function reopen(g: LocalGroup, saved: { tabs?: unknown[]; active?: number } | undefined): Promise<number> {
  let was: Tab | null = null;
  for (const [i, s] of (saved?.tabs || []).entries()) {
    const n = g.tabs.length;
    if (isSavedTab(s) && s.kind === "table" && isDatabaseGroup(g)) openTable(g, s.database ?? firstOf(g), s.schema, s.table, { name: s.name, select: false });
    else if (isSavedTab(s) && s.kind === "docs" && isDatabaseGroup(g)) openCollection(g, s.database, s.collection, { name: s.name, select: false });
    else if (isSavedTab(s) && s.kind === "query" && isDatabaseGroup(g)) openQuery(g, { name: s.name, database: s.database ?? firstOf(g), key: s.key, ...(s.steps === true ? { steps: true as const } : {}), select: false });
    else if (!isSavedTab(s) || !isShellGroup(g) || s.kind === "table" || s.kind === "docs" || s.kind === "query") { /* left alone */ }
    else if (needsStart(s)) sleeper(g, s);
    else if (s.kind === "files") openFiles(g, s.rel || "", null, { name: s.name, select: false });
    else {
      const t = await newTab(g, { cwd: s.cwd || undefined, name: s.name || undefined,
                                  renamed: !!s.name, sandbox: s.sandbox || null,
                                  quiet: true, select: false });
      if (!state.groups.includes(g)) {      // deleted while this one was starting
        if (t) endTab(t);
        return 0;
      }
      if (isLocalTab(t) && canRerun(t)) t.offer = t.last = readLast(s.last);
    }
    if (i === saved?.active) was = g.tabs[n];
  }
  // Not if you have already picked one of them yourself.
  if (was && !(state.current && g.tabs.includes(state.current))) g.active = was.id;
  return g.tabs.length;
}

// A hidden group's tabs, the first time they are asked for. Everyone who asks
// while they are opening waits for the same ones. What was saved stays on the
// group until all of them are open, so a crash part way loses none.
const waits = new Map<LocalGroup, Promise<void>>();
export function openWaiting(g: LocalGroup): Promise<void> {
  const key = toRaw(g);
  const now = waits.get(key);
  if (now) return now;
  const wait = (async () => {
    hold();
    try { await reopen(g, plain(g.waiting)); }
    finally { release(); delete g.waiting; waits.delete(key); }
    persist();
  })();
  waits.set(key, wait);
  return wait;
}
