// Opening tabs, going to one, and putting one somewhere else.
import * as Terminals from "../../terminal/terminals.ts";
import { shortCwd, keyOf, noSession } from "../../../shared/util.ts";
import { isShellGroup, sameType } from "../groups.ts";
import { state, plain, ask, groupOf, fullName, groupsHere, placeName } from "../../../shared/store/state.ts";
import { persist, persistSoon } from "../../../shared/store/saving.ts";
import { ensureTerm, seen } from "../../terminal/store/session.ts";
import { openWaiting } from "./reopen.ts";
import { addGroup } from "./groups.ts";
import { bringSplit, noteSplit, trade } from "./sides.ts";
import type { Run, Sandbox, TabSandbox } from "../../../../../types/settings.ts";
import type { FilesTab, Group, LocalTab, RemoteTab, SessionTab, Tab } from "../../../../../types/state.ts";

interface NewTab {
  name?: string;
  cwd?: string | null;
  sandbox?: Sandbox | TabSandbox | null;   // the group's own, unless it is said here
  run?: Run;
  renamed?: boolean;
  at?: number;
  select?: boolean;
  quiet?: boolean;                  // for one brought back, not asked for
}

export async function newTab(g: Group, opts: NewTab = {}): Promise<SessionTab | null> {
  if (g.device !== undefined) return newRemoteTab(g.device, g, opts);
  if (!isShellGroup(g)) return null;
  if (g.waiting && !opts.quiet) await openWaiting(g);
  const info = await window.owl.session.create({ cwd: opts.cwd || g.cwd, sandbox: plain("sandbox" in opts ? opts.sandbox : g.sandbox),
                                                 ...(opts.run?.agent ? { agent: { kind: opts.run.agent, group: g.id } } : {}) });
  if (info.error !== undefined) return cannotOpen(g, opts, info.error);
  const t: LocalTab = {
    id: String(info.id), sessionId: info.id,
    name: opts.name || (info.sandbox ? "sandbox" : "shell"),
    cwd: shortCwd(info.cwd), state: info.state, sandbox: info.sandbox, mark: info.mark,
    // Named for what it runs, which a program's own title must not replace.
    ...(opts.run ? { run: opts.run } : {}),
    ...(info.tools ? { tools: true } : {}),
    ...(opts.run || opts.renamed ? { renamed: true } : {}),
  };
  return addTab(g, t, opts.at, opts.select !== false);
}

async function newRemoteTab(device: string, g: Group, opts: NewTab): Promise<RemoteTab | null> {
  const info = await window.owl.remote.open(device, { cwd: opts.cwd || undefined, cols: 80, rows: 24 });
  if (info.error !== undefined) return cannotOpen(g, opts, info.error);
  return addTab(g, { id: `R${device}:${info.sid}`, device, sid: info.sid,
                     name: opts.name || "shell", cwd: shortCwd(info.cwd), state: info.state || "idle" },
                opts.at, opts.select !== false);
}

// Reopening a workspace says nothing: a folder that has gone away would
// otherwise greet you with one dialog per tab.
function cannotOpen(g: Group, opts: NewTab, why: string): null {
  if (!opts.quiet) alert(`Could not open a tab in "${fullName(g)}".\n\n${why || "No response"}`);
  return null;
}

export function addTab<T extends SessionTab>(g: Group, t: T, at = g.tabs.length, choose = true): T {
  g.tabs.splice(at, 0, t);
  const added = g.tabs[at] as T;   // the reactive proxy, not the raw object
  ensureTerm(added);
  if (choose) select(added);
  persist();
  return added;
}

export function select(t: Tab, keys = true): void {
  const moved = state.current !== t;
  state.current = t;
  enter(groupOf(t) || state.currentGroup);
  if (state.currentGroup) state.currentGroup.active = t.id;
  if (seen(t, t.state)) t.state = "idle";
  // Terminals.show on a key with no terminal hides them all, which is what a
  // files tab wants.
  if (moved) persistSoon();       // so you come back to the tab you left
  Terminals.show(keyOf(t), keys);
}

// Puts a group on screen, and the workspace it is in with it. One that is on
// the other side already gets the focus there; any other takes the place of the
// one that has it.
export function enter(g: Group | null): void {
  const s = g && g.device === undefined && state.spaces.find(x => x.id === g.space);
  if (g && g === state.split?.group) trade();
  else state.currentGroup = g;
  if (s) {
    if (s.id !== state.space) { state.space = s.id; bringSplit(s, g); openBesides(); }
    s.group = g.id;
    s.used = Date.now();
  }
  if (g) noteSplit();
}
// The tabs of the group on the other side, if they were left closed at launch.
function openBesides(): void {
  const g = state.split?.group;
  if (g?.device === undefined && g?.waiting) openWaiting(g);
}

export function selectGroup(g: Group | null | undefined, keys = true): void {
  if (!g) {
    state.currentGroup = null;
    state.current = null;
    return;
  }
  enter(g);
  const t = g.tabs.find(x => x.id === g.active) || g.tabs[0] || null;
  if (t) return select(t, keys);
  state.current = null;
  Terminals.show("", keys);           // none, and the keyboard with none
  // Its tabs were left closed at launch. Opening the group is asking for them,
  // unless you have gone somewhere else by the time they are here.
  if (g.device === undefined && g.waiting) openWaiting(g).then(() => {
    if (state.currentGroup === g && !state.current && g.tabs.length) selectGroup(g);
  });
}

export async function moveTab(t: Tab | undefined, g: Group | null, before?: Tab): Promise<void> {
  if (!t || !g || t === before) return;
  const home = groupOf(t);
  if (!home || !sameType(home, g)) return;
  if (g.device === undefined && g.waiting) {
    await openWaiting(g);
    if (!state.groups.includes(g)) return;       // deleted in the meantime
  }
  if (t.kind === "files" && g.device !== undefined) return;   // nothing there to browse
  if ((t.kind === "table" || t.kind === "query" || t.kind === "compare" || t.kind === "role" || t.kind === "docs") && g !== home) return;               // another group is another database
  const from = groupOf(t);
  if (!from) return;
  from.tabs.splice(from.tabs.indexOf(t), 1);
  if (from !== g && from.active === t.id) delete from.active;
  g.tabs.splice(before ? g.tabs.indexOf(before) : g.tabs.length, 0, t);
  const moved = g.tabs.find(x => x.id === t.id);
  if (moved) select(moved);
  persist();
}

// A files tab browses one group's folder and owns no session. The root is
// resolved by the main process from the stored group, so what the renderer
// holds here is only a hint about where to start.
let nextFiles = 0;
export function openFiles(g: Group | null | undefined, rel = "", server: FilesTab["server"] | null = null,
                          opts: { name?: string; select?: boolean } = {}): Tab | null {
  if (!g || !isShellGroup(g)) return null;
  if (g.device !== undefined) return null;            // remote folders are not browsable yet

  // As many as you like: two folders of one project side by side is the
  // ordinary case, not an edge one.
  g.tabs.push({
    id: `F${++nextFiles}`, fid: nextFiles, kind: "files",
    // A server's explorer is named for the server, there being no folder of
    // this computer's that it is showing.
    name: opts.name || (server ? server.name : "Files"), cwd: "", rel, state: "idle",
    ...(server ? { server } : {}),
  });
  const t = g.tabs[g.tabs.length - 1];
  if (opts.select !== false) select(t);
  persist();
  return t;
}

// This computer's files beside a server's, in the same tab. Only a tab that
// is showing a server has an other side to ask for: on a local one the
// question would be "beside which server", which is a different question and
// is not asked by a button with one meaning.
export const canBeside = (t: Tab | null | undefined): t is FilesTab =>
  !!t && t.kind === "files" && !!t.server;

export function toggleBeside(t: Tab | null = state.current): void {
  if (!canBeside(t)) return;
  // Opened at the group's own folder, which is the one place this computer's
  // side can start from: the window names no path of its own.
  t.beside = t.beside ? undefined : { rel: "" };
  persist();
}

export const rename = async (t: Tab): Promise<void> => {
  const v = await ask("Rename tab", t.name);
  if (v) { t.name = v; t.renamed = true; persist(); }
};

export async function moveToGroup(t: Tab | null = state.current): Promise<void> {
  const home = t && groupOf(t);
  if (!home) return;
  // This workspace's first: one in another may be called the same as it reads.
  const all: Group[] = [...groupsHere(), ...state.groups.filter(g => g.device !== undefined || g.space !== state.space)]
    .filter(g => sameType(g, home));
  const v = await ask("Move to group", "", all.map(placeName));
  if (!v) return;
  let g = all.find(x => state.groups.includes(x) && placeName(x).toLowerCase() === v.toLowerCase());
  // Making one of that name would give you two.
  if (!g && groupsHere().some(x => fullName(x).toLowerCase() === v.toLowerCase()))
    return alert(`"${t.name}" cannot be moved into "${v}": that group is for something else.`);
  if (!g) {
    // "Shop / Web" is a new one in Shop, if there is a Shop.
    const [, head, tail] = /^(.+?) \/ (.+)$/.exec(v) || [];
    const home = head && groupsHere().find(x => !x.parent && x.name.toLowerCase() === head.toLowerCase());
    g = home ? addGroup(tail, home) : addGroup(v);
  }
  await moveTab(t, g);
  if (state.groups.includes(g)) enter(g);
}
