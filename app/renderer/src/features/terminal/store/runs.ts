// Tabs opened to run one thing: a project's command, or an agent.
import { animalName } from "../animals.ts";
import { state, ui, plain, allTabs, groupOf } from "../../../shared/store/state.ts";
import { isLocalTab } from "../../../shared/util.ts";
import { isShellGroup } from "../../groups/groups.ts";
import { savePrefs } from "../../../shared/store/saving.ts";
import { newTab, select } from "../../groups/store/tabs.ts";
import { openInTree } from "../../worktrees/store/worktrees.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { canRerun } from "./last.ts";
import { canResume } from "./talk.ts";
import { recentServers, openServer, openServers } from "../../servers/store/servers.ts";
import type { Agent, Run, Worktree } from "../../../../../types/settings.ts";
import type { RunTarget } from "../../../../../types/ipc.ts";
import type { Group, LocalGroup, LocalTab, SessionTab, Tab } from "../../../../../types/state.ts";

// ---- running a project's commands ---------------------------------------
export function openRun(): void {
  const g = state.currentGroup;
  const t = state.current;
  if (!g || g.device !== undefined || !isShellGroup(g) || t?.server) return;
  ui.run = { group: g,
             from: t?.kind === "files" ? { rel: t.rel } : { session: isLocalTab(t) ? t.sessionId : undefined } };
}

const MAX_RECENT = 50;
export const recentKey = (target: Pick<RunTarget, "cwd" | "command">): string => `${target.cwd}\n${target.command}`;

// One tab per command: running it again goes back to the tab it has. How it is
// isolated is part of what it is, so a tab dragged in from a group with other
// rules is never taken for this one.
export async function runTarget(g: LocalGroup, target: Pick<RunTarget, "name" | "command" | "cwd">): Promise<void> {
  const recent = recentKey(target);
  savePrefs({ recentRuns: [recent, ...state.prefs.recentRuns.filter(k => k !== recent)].slice(0, MAX_RECENT) });

  const sandbox = plain(g.sandbox) || null;
  const key = `${recent}\n${JSON.stringify(sandbox)}`;
  const open = g.tabs.filter(isLocalTab).find(t => t.run?.key === key);
  if (open) { select(open); return rerun(open); }
  await startRun(g, { key, sandbox, name: target.name, command: target.command, cwd: target.cwd });
}

// `resume`: go on with the conversation it had, and not with a new one. `first`: a
// command to run before it, this once. `aside`: asked for by an agent, so what is
// on screen stays there and nothing is asked of you.
export async function startRun(g: LocalGroup, { talk, ...run }: Run, at?: number, resume = false, first?: string, aside = false): Promise<SessionTab | null> {
  const old = resume ? talk : undefined;
  const t = await newTab(g, { name: run.name, cwd: old?.dir ?? run.cwd, sandbox: run.sandbox, run: old ? { ...run, talk: old } : run, at, ...(aside ? { select: false, quiet: true } : {}) });
  if (!isLocalTab(t)) return t;
  if (run.agent) t.up = "starting";
  const said = old ? await window.owl.run.resume(t.sessionId, run.command, plain(old))
                 : await window.owl.run.start(t.sessionId, run.command, run.cwd, first);
  if (!aside) report(t, said);
  return t;
}

const report = (t: Tab, r: { error?: string }) => {
  if (r.error !== undefined) alert(`Could not run "${t.name}".\n\n${r.error}`);
};

export async function rerun(t: LocalTab): Promise<void> {
  const { run } = t;
  if (!run) return;
  if (t.killed) return openKilled(t);
  if (run.agent) t.up = "starting";
  const r = await window.owl.run.start(t.sessionId, run.command, run.cwd);
  if (r.error !== undefined || !r.replace) return report(t, r);

  // A new shell in the same place. Isolated the way it was first started, not
  // the way its present group is: it may have been dragged since.
  const g = groupOf(t);
  if (!g || g.device !== undefined) return;
  const at = g.tabs.indexOf(t);
  const again = { ...plain(run), name: t.name };
  window.owl.session.close(t.sessionId);
  removeTab(t, false);          // replaced, not closed
  await new Promise(done => setTimeout(done, 300));   // let go of its port
  await startRun(g, again, Math.min(at, g.tabs.length));
}

// A new shell where a killed one was. An agent goes on with its conversation if
// that is still there. The old tab goes only once there is a new one.
export async function openKilled(t: LocalTab): Promise<void> {
  const g = groupOf(t);
  if (!t.killed || !g || g.device !== undefined) return;
  t.killed = false;                     // at once, so a second click does nothing
  let made: SessionTab | null = null;
  try {
    const at = g.tabs.indexOf(t);
    if (t.run) made = await startRun(g, { ...plain(t.run), name: t.name }, at, !!t.run.agent && await canResume(t.run));
    else {
      made = await newTab(g, { cwd: t.cwd, sandbox: null, at, ...(t.renamed ? { name: t.name, renamed: true } : {}) });
      if (made && isLocalTab(made) && canRerun(made) && t.last) made.offer = made.last = plain(t.last);
    }
  } finally { if (!made) t.killed = true; }
  if (!made) return;
  window.owl.session.close(t.sessionId);
  if (g.tabs.includes(t)) removeTab(t, false);          // replaced, not closed
}

// ---- agents ------------------------------------------------------------
// The menu next to +, with agents and servers. Agents are offered only where a
// tab can tell when one stops: not in a container, whose shell cannot say, and
// not on another machine, whose commands and aliases this one does not know.
// A server would be reached from outside the container, so not there either.
export const moreHere = (g: Group | null | undefined): g is LocalGroup & { sandbox?: undefined } =>
  !!g && g.device === undefined && isShellGroup(g) && !g.sandbox;

// Several tabs of one agent is normal, so unlike a project command each start
// gets a tab of its own, called after an animal so a notification's title says
// which one finished. Renaming is still yours. It is typed into a shell, so an
// alias works and exiting leaves a prompt.
const opening = new Set<string>();   // names given to tabs whose shell is still starting
export const agentName = (a: Agent): string => animalName(a.name, [...allTabs.value.map(t => t.name), ...opening]);
// `own`: in a worktree that was made for it, with the name that has.
export async function openAgent(g: LocalGroup, a: Agent, own?: { name: string; tree: Worktree; cwd: string; first?: string }): Promise<SessionTab | null> {
  const name = own?.name ?? agentName(a);
  const run: Run = { key: `agent\n${a.command}\n${Date.now()}`, agent: a.kind, sandbox: null,
                name, command: a.command, cwd: own?.cwd ?? null, ...(own ? { tree: own.tree } : {}) };
  opening.add(name);
  try { return await startRun(g, run, undefined, false, own?.first); } finally { opening.delete(name); }
}

const MAX_SERVERS = 5;
export async function newTabMenu(g: LocalGroup, x: number, y: number): Promise<void> {
  // Not in a window whose tabs are gone when it closes: nothing would know of it.
  const here = state.prefs.agents.length && !state.own ? await window.owl.worktree.here(g.id).catch(() => null) : null;
  const repo = here && "repo" in here ? here.repo : null, made = here && "repo" in here ? here.count : 0;
  const own = !!repo && !!state.prefs.worktrees[repo]?.on;
  const agents = (open: (a: Agent) => unknown, key?: string) => state.prefs.agents.map(a => ({ label: a.name, icon: `agent-${a.kind}`, key, action: () => open(a) }));
  const { servers } = state;
  ui.menu = { x, y, items: [
    { label: "Shell", icon: "plus", action: () => newTab(g) },
    ...(state.prefs.agents.length ? [{ sep: true as const }] : []),
    ...(own ? agents(a => openInTree(g, a), "new worktree") : agents(a => openAgent(g, a))),
    ...(own ? [{ label: "In the project's folder\u2026", icon: "folder", action: () => { ui.menu = { x, y, items: agents(a => openAgent(g, a)) }; } }]
      : repo ? [{ label: "In its own worktree\u2026", icon: "branch", action: () => { ui.worktree = { group: g }; } }] : []),
    ...(made ? [{ label: `Worktrees (${made})\u2026`, icon: "branch", action: () => { ui.worktrees = g; } }] : []),
    { sep: true },
    ...recentServers().slice(0, MAX_SERVERS).map(s => ({ label: s.name, icon: "server", action: () => openServer(g, s) })),
    { label: servers.length ? "All servers\u2026" : "Add a server\u2026", icon: "server", key: "Ctrl Shift S",
      action: () => openServers(g) },
    ...(state.own ? [] : [{ sep: true as const }, { label: "Edit agents…", icon: "gear", action: () => { ui.settingsAt = "agents"; ui.settings = true; } }]),
  ] };
}

export async function detectAgents(): Promise<Agent[]> {
  const found = await window.owl.agents.detect().catch(() => null);
  return Array.isArray(found) ? found : [];
}

// Written to the terminal rather than sent as a signal: that reaches the
// program in front, in a container and on Windows too.
export const stopRun = (t: LocalTab) => window.owl.session.write(t.sessionId, "\x03");
