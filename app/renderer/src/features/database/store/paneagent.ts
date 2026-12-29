// An agent beside a query. Its terminal is a session like any other, but it
// belongs to the query's tab and is no tab of its own. What the agent may do is
// decided in main; this gives it the SQL of the pane, and puts there what it
// wrote. See app/owldb/index.ts.
import * as Terminals from "../../terminal/terminals.ts";
import { animalName } from "../../terminal/animals.ts";
import { keyOf, shortCwd } from "../../../shared/util.ts";
import { databaseOf } from "./databases.ts";
import { state, ui, allTabs, groupOf } from "../../../shared/store/state.ts";
import { typeSql } from "../../sql/store/queries.ts";
import { ensureTerm, records } from "../../terminal/store/session.ts";
import type { Agent } from "../../../../../types/settings.ts";
import type { PaneAnswer, PaneAsk } from "../../../../../types/ipc.ts";
import { bodyText, readBody, shownSteps, stepsFrom } from "../../mongodb/steps.ts";
import type { AskTab, LocalGroup, LocalTab, Tab } from "../../../../../types/state.ts";

const isAsk = (t: Tab): t is AskTab => t.kind === "query" || t.kind === "docs";
// The ones that can be given tools as they are started.
export const paneAgents = (): Agent[] => state.prefs.agents.filter(a => a.kind !== "gemini");

// The first time in a group it is asked whether that is all right.
export function askAgent(g: LocalGroup, t: AskTab, a: Agent): void {
  if (!databaseOf(g)?.agents) ui.allow = { group: g, tab: t, agent: a };
  else startAgent(g, t, a);
}
export async function allowAgent(may: "write" | "run"): Promise<void> {
  const on = ui.allow;
  ui.allow = null;
  if (!on) return;
  const r = await window.owl.databases.allowAgents(on.group.id, may);
  if (r.error !== undefined) return alert(r.error);
  startAgent(on.group, on.tab, on.agent);
}

const starting = new Set<string>();
async function startAgent(g: LocalGroup, t: AskTab, a: Agent): Promise<void> {
  if (t.agent || starting.has(t.id)) return;
  starting.add(t.id);
  try {
    const r = await window.owl.databases.agent(g.id, t.database, t.id, a.kind, a.command);
    if (r.error !== undefined) return alert(`Could not start ${a.name}.\n\n${r.error}`);
    if (!g.tabs.includes(t)) return window.owl.session.close(r.id);          // closed in the meantime
    const name = animalName(a.name, allTabs.value.flatMap(x => [x.name, isAsk(x) ? x.agent?.name || "" : ""]));
    t.agentRan = [];
    t.agent = { id: String(r.id), sessionId: r.id, name, renamed: true, cwd: shortCwd(r.cwd), state: r.state, mark: r.mark, up: "starting",
                run: { key: `pane\n${t.id}`, name, command: r.line, agent: a.kind, cwd: null, sandbox: null } };
    ensureTerm(t.agent);
    const said = await window.owl.run.start(r.id, r.line, null);
    if (said.error !== undefined) alert(`Could not run "${a.name}".\n\n${said.error}`);
  } finally { starting.delete(t.id); }
}

export function quitAgent(t: AskTab): void {
  if (t.agent && (t.agent.state !== "running" || confirm(`End ${t.agent.name}? What it wrote stays.`))) endAgent(t);
}
// What it was doing ends with it. What it wrote stays.
export function endAgent(t: AskTab): void {
  const a = t.agent;
  if (!a) return;
  window.owl.session.close(a.sessionId);
  agentGone(t);
}
export function agentGone(t: AskTab): void {
  if (!t.agent) return;
  const key = keyOf(t.agent);
  Terminals.dispose(key);
  records.delete(key);
  t.agent = null;
}
export const queryOfAgent = (a: LocalTab): AskTab | null =>
  allTabs.value.find((t): t is AskTab => isAsk(t) && t.agent?.sessionId === a.sessionId) || null;

// ---- what is in the tab, for the agent ----------------------------------------
// A query has its text. A tab of documents has three fields, which count as one.
const textOf = (t: AskTab): string => (t.kind === "query" ? t.sql : JSON.stringify(t.draft));
const emptyIn = (t: AskTab): boolean => (t.kind === "docs" ? !(t.draft.filter.trim() || t.draft.fields.trim() || t.draft.sort.trim()) : t.steps ? !readBody(t.sql).steps.length : !t.sql.trim());
function put(g: LocalGroup, t: AskTab, text: string): void {
  if (t.kind === "query") return typeSql(g, t, text, false);
  Object.assign(t.draft, JSON.parse(text) as typeof t.draft);
  t.side = "docs";
}
// How often you changed those fields: looked at when it is asked, as nothing counts there.
const counted = new WeakMap<AskTab, { text: string; n: number }>();
function versionOf(t: AskTab): number {
  if (t.kind === "query") return t.version;
  const c = counted.get(t) || { text: textOf(t), n: 0 };
  if (c.text !== textOf(t)) { c.text = textOf(t); c.n++; }
  counted.set(t, c);
  return c.n;
}
export const writtenBy = (t: AskTab): string | null => (t.by && (t.kind === "query" || t.by.now === textOf(t)) ? t.by.name : null);
const shownIn = (t: AskTab): string => (t.kind === "docs" ? [`Collection: ${t.collection}`, `Filter: ${t.draft.filter || "{}"}`, `Fields: ${t.draft.fields || "all"}`, `Sort: ${t.draft.sort || "none"}`].join("\n") : t.steps ? shownSteps(readBody(t.sql)) : t.sql);
// What goes in the tab, of what the agent wrote and what main read in it.
function fitting(t: AskTab, what: Extract<PaneAsk, { what: "write" }>): { text: string } | { error: string } {
  const d = what.docs;
  if (t.kind === "query") return { text: t.steps && d ? bodyText({ collection: d.collection, steps: stepsFrom(d) }) : what.sql };
  if (!d || d.steps) return { error: "This pane shows documents by a filter, so it takes a find. The person can press Aggregate for steps, or open a query." };
  if (d.collection !== t.collection) return { error: `This pane is of ${t.collection} only.` };
  if (d.skip || d.limit !== null) return { error: "This pane turns its pages by itself. Leave out skip and limit." };
  return { text: JSON.stringify({ filter: d.filter, fields: d.fields, sort: d.sort }) };
}
function answer(id: string, what: PaneAsk): PaneAnswer {
  const t = allTabs.value.find((x): x is AskTab => isAsk(x) && x.id === id), g = t && groupOf(t);
  if (!t || !g || g.device !== undefined) return { error: "The query is closed." };
  const v = ui.results[t.id], d = ui.docViews[t.id]?.error, failed = d ? `${d.typed?.step === undefined ? "" : `Step ${d.typed.step + 1}: `}${d.error}` : v?.error?.error || (v?.ran?.failed && !v.ran.failed.stopped ? v.ran.failed.error : null);
  const holds = t.kind === "docs" ? { holds: "find" as const } : t.steps ? { holds: "steps" as const } : {};
  if (what.what === "write") {
    // Not over what the agent has not seen. An empty pane needs no looking at.
    if (what.seen !== versionOf(t) && (!emptyIn(t) || what.seen !== null))
      return { error: `The person changed ${t.kind === "query" && !t.steps && !what.docs ? "the SQL" : "it"} since you last saw it, so it was left alone. Call show, then write again.` };
    const fits = fitting(t, what), was = textOf(t);
    if ("error" in fits) return fits;
    put(g, t, fits.text);
    t.by = { name: t.agent?.name || "an agent", was, now: textOf(t) };
    if (t.kind === "docs") counted.set(t, { text: textOf(t), n: versionOf(t) - (was === textOf(t) ? 0 : 1) });
    return { sql: shownIn(t), version: versionOf(t), error: null, ...holds };
  }
  return { sql: shownIn(t), version: versionOf(t), error: failed, ...holds };
}
export function undoAgent(g: LocalGroup, t: AskTab): void {
  if (!t.by) return;
  put(g, t, t.by.was);
  if (t.kind === "query") t.version++;
  t.by = null;
}
export function listenToAgents(): void {
  window.owl.databases.onPaneAsk((n, tab, what) => window.owl.databases.paneAnswer(n, answer(tab, what)));
  window.owl.databases.onAgentRan((tab, what) => {
    const t = allTabs.value.find((x): x is AskTab => isAsk(x) && x.id === tab);
    if (t) t.agentRan = [...t.agentRan || [], what].slice(-50);
  });
}
