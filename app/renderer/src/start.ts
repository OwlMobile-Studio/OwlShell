// What main says, and how the window starts.
import { copyCame } from "./features/sql/store/copy.ts";
import { rowsCame } from "./features/sql/store/rowcompare.ts";
import { rowApplyCame } from "./features/sql/store/rowapply.ts";
import { exportCame } from "./features/sql/store/export.ts";
import { docMatchCame } from "./features/mongodb/store/docmatch.ts";
import { docCopyCame } from "./features/mongodb/store/doccopy.ts";
import { docExportCame, docImportCame } from "./features/mongodb/store/docfiles.ts";
import { importCame } from "./features/sql/store/import.ts";
import { nativeCame } from "./features/database/store/native.ts";
import { scriptCame } from "./features/sql/store/script.ts";
import * as Terminals from "./features/terminal/terminals.ts";
import { setEnabled as setSuggest } from "./features/terminal/suggest.ts";
import { applyTheme } from "./features/settings/theme.ts";
import { shortCwd, keyOf, isLocalTab } from "./shared/util.ts";
import { watchLinks } from "./features/links/store/links.ts";
import { agentGone, listenToAgents, queryOfAgent } from "./features/database/store/paneagent.ts";
import { isHidden, nearestVisible } from "./features/groups/groups.ts";
import { readEdge } from "./shared/edges.ts";
import { onlyGroup, readSpaces } from "./features/groups/spaces.ts";
import { connectDatabase, databaseOf } from "./features/database/store/databases.ts";
import { state, ui, byKey, groupsHere } from "./shared/store/state.ts";
import { persist, persistSoon, savePrefs, hold, release } from "./shared/store/saving.ts";
import { records, setTabState } from "./features/terminal/store/session.ts";
import { readChoices } from "./features/worktrees/folders.ts";
import { watchTalks } from "./features/terminal/store/talk.ts";
import { watchUsage } from "./features/settings/store/usage.ts";
import { bringSplit, sides, watchSides } from "./features/groups/store/sides.ts";
import { newTab, select, enter } from "./features/groups/store/tabs.ts";
import { removeTab } from "./features/groups/store/closing.ts";
import { detectAgents } from "./features/terminal/store/runs.ts";
import { syncLinks } from "./features/sql/store/tables.ts";
import { watchUnsaved } from "./features/sql/store/edits.ts";
import { showToast } from "./shared/store/toasts.ts";
import { sizeOf } from "../../db/rules.ts";
import { reopen } from "./features/groups/store/reopen.ts";
import { dropTransfer, clampFileWidth } from "./features/files/store/files.ts";
import { syncDevices } from "./features/servers/store/devices.ts";
import { showsText } from "./features/servers/text.ts";
import { lockChanged, whenUnlocked, nowStarted } from "./features/settings/store/lock.ts";
import type { Agent, SavedGroup } from "../../types/settings.ts";
import type { LocalGroup } from "../../types/state.ts";

// ---- main-process events ----------------------------------------------
export function listen(): void {
  listenToAgents();
  watchLinks();
  watchUnsaved();
  watchSides();
  window.owl.lock.onChanged(lockChanged);

  window.owl.onData((id, data) => {
    Terminals.write(`L${id}`, data);
    const t = byKey.value.get(`L${id}`);
    if (t?.kind === undefined && t?.server && t.connecting && showsText(data)) t.connecting = false;
  });
  window.owl.onState((id, s, code) => setTabState(`L${id}`, s, code));
  window.owl.onKnown(id => {
    const t = byKey.value.get(`L${id}`);
    if (isLocalTab(t)) t.known = true;
  });
  window.owl.onCwd((id, cwd) => {
    const t = byKey.value.get(`L${id}`);
    if (!t || t.cwd === shortCwd(cwd)) return;
    t.cwd = shortCwd(cwd);
    persistSoon();            // so a tab reopens where you left it, not where it started
  });
  window.owl.onExit((id, info) => {
    const t = byKey.value.get(`L${id}`);
    if (!t) return;
    const beside = isLocalTab(t) && queryOfAgent(t);
    if (beside) return agentGone(beside);
    if (info.killed && isLocalTab(t)) {   // stays as well
      t.killed = true;
      setTabState(keyOf(t), "failed");
      records.delete(keyOf(t));
      t.status = null;
      return;
    }
    if (!info.lost || t.kind !== undefined || !t.server) return removeTab(t);
    t.lost = true;                      // stays, with what it printed
    t.connecting = false;
    records.delete(keyOf(t));
    t.status = null;
  });
  window.owl.servers.onChanged(list => { state.servers = list; });
  window.owl.databases.onCopying(copyCame);
  window.owl.databases.onRowComparing(rowsCame);
  window.owl.databases.onRowApplying(rowApplyCame);
  window.owl.databases.onExporting(exportCame);
  window.owl.databases.onImporting(importCame);
  window.owl.databases.onDocExporting(docExportCame);
  window.owl.databases.onDocMatching(docMatchCame);
  window.owl.databases.onDocCopying(docCopyCame);
  window.owl.databases.onDocImporting(docImportCame);
  window.owl.databases.onScripting(scriptCame);
  window.owl.databases.onNative(nativeCame);
  window.owl.databases.onChanged(list => { state.databases = list; syncLinks(); });

  // Files moving to or from a server. Held here, not in the explorer: that
  // pane is keyed by tab and remounts every time you switch away, which would
  // both lose the list and add a second listener each time.
  window.owl.sftp.onTransfer(t => {
    const at = ui.transfers.findIndex(x => x.job === t.job);
    if (at < 0) ui.transfers.push({ ...t });
    else Object.assign(ui.transfers[at], t);
    if (t.state === "done" || (t.state === "stopped" && !t.error)) {
      // One that worked says so for a moment and goes. One that failed, or a
      // folder that stopped part way, waits to be read and dismissed.
      setTimeout(() => dropTransfer(t.job), 2500);
    }
    // What has landed is not in the listing yet. An upload that stopped or
    // failed leaves what had gone, so it is read again after those too.
    if (t.way === "up" && t.state !== "going") ui.uploaded = Date.now();
    if (t.way === "down" && t.state === "done") ui.downloaded = Date.now();
  });

  window.owl.onRemoteData((pin, sid, text) => Terminals.write(`R${pin}:${sid}`, text));
  window.owl.onRemoteState((pin, sid, s) => setTabState(`R${pin}:${sid}`, s));
  window.owl.onRemoteClosed((pin, sid) => {
    const t = byKey.value.get(`R${pin}:${sid}`);
    if (t) removeTab(t);
  });
  window.owl.onRemoteChanged(snapshot => { state.net = snapshot; syncDevices(); });
  window.owl.onToast(toast => {
    // Its tab is already the one in front, for when you come back.
    if (sides.value.some(s => s.tab && keyOf(s.tab) === toast.key)) return;
    showToast(toast);
  });
  window.owl.onNotifyClick(key => { const t = byKey.value.get(key); if (t) select((isLocalTab(t) && queryOfAgent(t)) || t); });
}

// ---- startup -----------------------------------------------------------

// One the menu can start. The list can have been edited by hand.
const isAgent = (a: unknown): a is Agent => !!a && typeof a === "object" &&
  ["name", "command", "kind"].every(k => typeof (a as Record<string, unknown>)[k] === "string");

export async function start(): Promise<void> {
  await whenUnlocked();
  const settings = await window.owl.settings.get();
  if ("locked" in settings) return start();     // again, in the meantime
  Terminals.setFontFamily(settings.fontFamily);
  Terminals.setFontSize(settings.fontSize || 14);
  state.sandboxAvailable = !!settings.sandboxAvailable;
  state.limitsRoom = settings.limitsRoom;
  state.servers = Array.isArray(settings.servers) ? settings.servers : [];
  state.databases = Array.isArray(settings.databases) ? settings.databases : [];
  if (settings.canSave) state.canSave = settings.canSave;
  if (settings.canSaveSsh) state.canSaveSsh = settings.canSaveSsh;
  state.userName = settings.userName || "";
  Object.assign(state.prefs, {
    theme: settings.theme || "system",
    accent: settings.accent || "#f2a93b",
    cursorBlink: settings.cursorBlink !== false,
    scrollback: settings.scrollback || 10000,
    showHidden: !!settings.showHidden,
    diffSplit: settings.diffSplit !== false,
    suggest: settings.suggest !== false,
    reopen: settings.reopen !== false,
    rerun: settings.rerun !== false,
    fontFamily: settings.fontFamily || "",
    recentRuns: settings.recentRuns || [],
    worktrees: readChoices(settings.worktrees),
    agents: Array.isArray(settings.agents) ? settings.agents.filter(isAgent) : [],
    notify: settings.notify !== false,
    limits: settings.limits,
    usage: settings.usage !== false,
    sidebar: settings.sidebar !== false,
    fileWidth: clampFileWidth(settings.fileWidth || 420),
    fileTree: !!settings.fileTree,
    mdPreview: settings.mdPreview !== false,
    docGrid: settings.docGrid === true,
    tableRows: sizeOf(settings.tableRows),
    sqlPane: settings.sqlPane !== false,
    dbListWidth: readEdge(settings.dbListWidth),
    agentWidth: readEdge(settings.agentWidth),
    agentHeight: readEdge(settings.agentHeight),
    scratchHeight: readEdge(settings.scratchHeight),
  });
  // The first start fills the list; after that it is the user's.
  if (!Array.isArray(settings.agents)) detectAgents().then(agents => savePrefs({ agents }));
  setSuggest(state.prefs.suggest);
  if (!state.own) watchTalks();                 // no tab of its comes back
  if (!state.own) watchUsage();                 // its bars are in the sidebar
  Terminals.setBehaviour({ cursorBlink: state.prefs.cursorBlink, scrollback: state.prefs.scrollback });
  applyTheme(state.prefs);

  const all = readSpaces(settings, () => crypto.randomUUID());
  const { spaces, groups: saved, current } = state.own ? onlyGroup(all, state.own) : all;
  state.spaces = spaces;
  state.space = current;
  // Only the workspace on screen opens its tabs now. A hidden group's, and those
  // of the other workspaces, open when you open the group.
  const later = (g: SavedGroup & { space: string }) => g.space !== current || isHidden(saved, g);
  // A device can have linked while the lock was still on. Its groups stay.
  const linked = state.groups.filter(g => g.device !== undefined);
  state.groups = saved.map((g): LocalGroup => ({ id: g.id, name: g.name, space: g.space, tabs: [],
                 ...(g.type ? { type: g.type } : {}),
                 ...(g.cwd ? { cwd: g.cwd } : {}),
                 ...(g.color ? { color: g.color } : {}),
                 ...(g.sandbox ? { sandbox: g.sandbox } : {}),
                 ...(g.parent ? { parent: g.parent } : {}),
                 ...(g.folded ? { folded: true } : {}),
                 ...(g.hidden ? { hidden: true } : {}),
                 ...(g.noList ? { noList: true } : {}),
                 ...(g.agentTabs === true ? { agentTabs: true } : {}),
                 ...(later(g) && state.prefs.reopen && g.tabs?.length
                   ? { waiting: { tabs: g.tabs, active: g.active ?? -1 } } : {}),
                 recent: g.recent || [] }));
  const last = groupsHere().find(g => g.id === spaces.find(s => s.id === current)?.group) || groupsHere()[0];
  // None, if every group left is hidden or it has none.
  const first = last && !isHidden(state.groups, last) ? last : nearestVisible(groupsHere(), last);
  const here = spaces.find(s => s.id === current);
  if (here && first) bringSplit(here, first);
  enter(first);
  state.groups.push(...linked);
  const net = await window.owl.remote.describe();
  if (!("locked" in net)) state.net = net;

  // The tabs from last time, each one opened where it was with a process of
  // its own. Nothing of what they printed comes back: see docs/workspace.md.
  let brought = 0;
  if (state.prefs.reopen) {
    hold();
    try {
      for (const [i, g] of state.groups.filter(x => x.device === undefined).entries())
        if (!later(saved[i])) brought += await reopen(g, saved[i]);
    } finally { release(); }
  }
  const back = state.currentGroup?.tabs.find(t => t.id === state.currentGroup?.active);
  if (back) select(back);
  else if (state.currentGroup?.tabs.length) select(state.currentGroup.tabs[0]);
  // A first run, or nothing left worth reopening: a shell, as it always was.
  else if (!brought && state.currentGroup) await newTab(state.currentGroup);
  nowStarted();
  persist();
  // Opening a window for it was asking for it.
  const mine = state.own && state.groups.find(g => g.device === undefined && g.id === state.own);
  if (mine && mine.device === undefined && databaseOf(mine)) connectDatabase(mine);
}
