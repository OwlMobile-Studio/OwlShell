// Closing tabs, one or several, and the menu that offers it.
import * as Terminals from "../../terminal/terminals.ts";
import { keyOf, isUnsure, noSession } from "../../../shared/util.ts";
import { saveTab, remember } from "../workspace.ts";
import { state, ui, plain, groupOf } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { records } from "../../terminal/store/session.ts";
import { select, rename, moveToGroup } from "./tabs.ts";
import { changesOf, deleteTreeOf, foldersOf, treeOf } from "../../worktrees/store/worktrees.ts";
import { ruleOpen } from "../../mongodb/store/docmade.ts";
import { linkItems, lostWith } from "../../links/store/links.ts";
import { endAgent } from "../../database/store/paneagent.ts";
import { forgetDocs } from "../../mongodb/store/docs.ts";
import { forgetTable } from "../../sql/store/tables.ts";
import { forgetRows } from "../../sql/store/rowcompare.ts";
import { losing, rightsIn, unsavedIn } from "../../sql/store/edits.ts";
import { forgetQuery, unfiled } from "../../sql/store/queries.ts";
import type { Tab } from "../../../../../types/state.ts";

// Whether closing this tab is worth stopping for. A connected server counts:
// the connection goes with the tab, and so does whatever it was holding open.
// closeTabs asks the same question of a whole list -- the two must agree, or
// closing one tab and closing two behave differently for the same tab.
const worthAsking = (t: Tab): boolean =>
  t.kind === "docs" ? !!unsavedIn([t]) || ruleOpen(t.id) || t.agent?.state === "running" : t.kind === "table" ? !!unsavedIn([t]) : t.kind === "role" ? !!rightsIn([t]) : t.kind === "query" ? unfiled(t) || t.state === "running" || t.agent?.state === "running" : t.server ? t.kind === "files" || !t.lost : t.state === "running" && t.kind !== "files";

const askToClose = (t: Tab): string => t.kind === "docs" ? `Close "${t.name}"?${t.agent ? ` ${t.agent.name} is ended.` : ""}${ruleOpen(t.id) ? " The rules you changed are not saved, and are lost." : ""}${unsavedIn([t]) ? `\n\n${losing([t])}` : ""}` : t.kind === "table" || t.kind === "role" ? `Close "${t.name}"?\n\n${losing([t])}` : t.kind === "query" ? `Close "${t.name}"?${unfiled(t) ? (t.steps ? " Its steps are not kept." : " Its SQL is not kept.") : ""}${t.agent ? ` ${t.agent.name} is ended.` : ""}${t.state === "running" ? " What it is running is stopped." : ""}` : t.server
  ? `Disconnect from ${t.server.where || t.name}?\n\n` +
    "Anything running there stops with the connection, unless you left it in tmux or screen."
  : `Something is still running in "${t.name}". Close it?${lostWith(t)}`;

export function closeTab(t: Tab): void {
  if (worthAsking(t) && !confirm(askToClose(t))) return;
  endTab(t);
}

export function endTab(t: Tab): void {
  if (noSession(t)) return removeTab(t);         // nothing is running in it
  if (t.device !== undefined) window.owl.remote.close(t.device, t.sid);
  else window.owl.session.close(t.sessionId);   // removeTab follows on the exit event
}

// Several at once, asked about once rather than tab by tab. `keep` is the tab
// to land on when the one on screen is among those going.
export const MAX_NAMED = 5;
function closeTabs(tabs: Tab[], keep?: Tab): void {
  // A connected server counts, as it does when one is closed on its own and
  // when the app quits. A sandboxed tab that cannot tell whether it is busy is
  // counted below instead.
  const busy = tabs.filter(t => (t.server ? worthAsking(t) : t.state === "running" && !isUnsure(t)));
  const boxes = tabs.filter(isUnsure).length;
  const lines = busy.slice(0, MAX_NAMED).map(t => `\u2022  ${t.name}`);
  if (busy.length > MAX_NAMED) lines.push(`and ${busy.length - MAX_NAMED} more`);
  if (lines.length) lines.unshift("Something is still running in:");
  const queries = tabs.filter(t => t.kind === "query" && unfiled(t)).length;
  if (queries) lines.push(`${lines.length ? "\n" : ""}The SQL of ${queries === 1 ? "1 query" : `${queries} queries`} is not kept.`);
  const rows = losing(tabs);
  if (rows) lines.push(`${lines.length ? "\n" : ""}${rows}`);
  if (boxes) lines.push(`${lines.length ? "\n" : ""}OwlShell cannot tell whether anything is running in ${boxes === 1 ? "1 sandboxed tab" : `${boxes} sandboxed tabs`}.`);
  if (lines.length &&
      !confirm(`Close ${tabs.length === 1 ? "1 tab" : `${tabs.length} tabs`}?\n\n${lines.join("\n")}`)) return;
  if (keep && state.current && tabs.includes(state.current)) select(keep);
  for (const t of tabs) endTab(t);
}

export function tabMenu(t: Tab, x: number, y: number): void {
  const g = groupOf(t);
  if (!g) return;
  // Worked out again on the click: a shell can exit while the menu is open.
  const left = () => g.tabs.slice(0, Math.max(0, g.tabs.indexOf(t)));
  const right = () => (g.tabs.includes(t) ? g.tabs.slice(g.tabs.indexOf(t) + 1) : []);
  const others = () => (g.tabs.includes(t) ? g.tabs.filter(o => o !== t) : []);
  // The shortcuts act on the tab on screen, so they are only shown for that one.
  const key = (k: string) => (t === state.current ? `Ctrl Shift ${k}` : "");
  ui.menu = { x, y, items: [
    { label: "Rename", key: key("R"), disabled: t.kind === "files" || t.kind === "table" || t.kind === "docs" || t.kind === "role", action: () => rename(t) },
    { label: "Move to group\u2026", key: key("G"), disabled: !!state.own || t.kind === "table" || t.kind === "query" || t.kind === "compare" || t.kind === "role" || t.kind === "docs", action: () => moveToGroup(t) },
    { sep: true },
    { label: "Close", key: key("W"), action: () => g.tabs.includes(t) && closeTab(t) },
    ...linkItems(t, x, y),
    ...(treeOf(t) ? [{ label: "Changes and merge\u2026", icon: "branch", action: () => { void changesOf(t); } }] : []),
    ...(treeOf(t)?.part ? [{ label: "Folders\u2026", icon: "folder", action: () => { void foldersOf(t); } }] : []),
    ...(treeOf(t) ? [{ label: "Delete worktree\u2026", icon: "branch", action: () => { void deleteTreeOf(t); } }] : []),
    { sep: true },
    { label: "Close all", action: () => closeTabs([...g.tabs]) },
    { label: "Close all to the left", disabled: !left().length, action: () => closeTabs(left(), t) },
    { label: "Close all to the right", disabled: !right().length, action: () => closeTabs(right(), t) },
    { label: "Close all but this", disabled: !others().length, action: () => closeTabs(others(), t) },
  ] };
}

export function removeTab(t: Tab, closed = true): void {
  const g = groupOf(t);
  if (!g) return;
  if (t.kind === "table") forgetTable(g, t);
  else if (t.kind === "docs") { endAgent(t); forgetDocs(g, t); }
  else if (t.kind === "query") forgetQuery(g, t);
  else if (t.kind === "compare") { delete ui.compares[t.id]; forgetRows(t.id); }
  else if (t.kind === "role") { delete ui.roleViews[t.id]; delete ui.roleEdits[t.id]; delete ui.docWho[t.id]; }
  else if (closed && g.device === undefined) g.recent = remember(g.recent, plain(saveTab(t, plain)), Date.now());
  const at = g.tabs.indexOf(t);
  g.tabs.splice(at, 1);
  Terminals.dispose(keyOf(t));
  records.delete(keyOf(t));
  const next = g.tabs[Math.min(at, g.tabs.length - 1)] || null;
  if (g.active === t.id) { if (next) g.active = next.id; else delete g.active; }
  if (t !== state.current) return persist();       // it may be on the other side
  if (next) select(next); else state.current = null;
  persist();
}
