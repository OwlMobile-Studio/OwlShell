// Making the collections of one side of a comparison like those of the other. You choose
// what is done, and see all of its commands. The counterpart of match.ts.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf } from "../../database/store/databases.ts";
import { compareOf, groupAt, isLive, runCompare } from "../../sql/store/compare.ts";
import { loadMade } from "./docmade.ts";
import type { DocMatchPlan, SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, DocTab, LocalGroup } from "../../../../../types/state.ts";

export interface DocMatching {
  group: LocalGroup;                // whose tab the comparison is
  tab: CompareTab;
  into: "there" | "here";           // the side that is changed
  plan: DocMatchPlan | null;
  on: boolean[];                    // by step
  running: { nth: number; of: number; stopping: boolean } | null;
  over: boolean;                    // some of it ran, or nobody can tell, so it is not run again
  bad: { error: string; detail?: string } | null;
}
const JOB = "docmatch";
const sides = (g: LocalGroup, t: CompareTab): { here: SchemaAt; there: SchemaAt } => ({ here: { group: g.id, database: t.database, schema: t.schema }, there: t.there });
export const docTarget = (m: Pick<DocMatching, "group" | "tab" | "into">): SchemaAt => sides(m.group, m.tab)[m.into];
const bare = (at: SchemaAt): { group: string; database: string } => ({ group: at.group, database: at.database });

// Why the one cannot be made like the other, or nothing when it can.
export function whyNoDocMatch(g: LocalGroup, t: CompareTab, into: "there" | "here"): string {
  const at = sides(g, t), v = compareOf(t);
  if (!v || v.busy || !isLive(at.here) || !isLive(at.there)) return "Compare them first.";
  return databaseOf(groupAt(at[into]))?.readOnly ? "That group is read-only." : "";
}
let turn = 0;
export async function openDocMatch(g: LocalGroup, t: CompareTab, into: "there" | "here" = "there"): Promise<void> {
  if (whyNoDocMatch(g, t, into) || ui.docMatching?.running) return;
  const at = sides(g, t), mine = ++turn, m = reactive({ group: g, tab: t, into, plan: null, on: [], running: null, over: false, bad: null } as DocMatching) as DocMatching;
  const pairs = compareOf(t)!.items.filter(i => i.here !== null && i.there !== null && i.parts?.some(p => !p.same) && (!t.on || i.here === t.on)).map(i => (into === "there" ? { from: i.here!, to: i.there! } : { from: i.there!, to: i.here! }));
  ui.docMatching = m;
  if (!pairs.length) { m.plan = { id: 0, steps: [], cannot: [] }; return; }
  const r = await window.owl.databases.docMatchPlan(JOB, bare(into === "there" ? at.here : at.there), bare(at[into]), pairs);
  if (mine !== turn || ui.docMatching !== m || "locked" in r) return;
  if (r.error !== undefined) { m.bad = r; return; }
  m.on = r.steps.map(s => s.on);
  m.plan = r;
}
export async function runDocMatch(): Promise<void> {
  const m = ui.docMatching;
  if (!m?.plan || m.running || m.over) return;
  const at = docTarget(m), g = groupAt(at), { steps } = m.plan, chosen = m.on.flatMap((on, i) => (on ? [i] : []));
  if (!g || !chosen.length) return;
  Object.assign(m, { running: { nth: 0, of: chosen.length, stopping: false }, bad: null });
  const r = await window.owl.databases.docMatch(JOB, m.plan.id, plain(chosen));
  m.running = null;
  if ("locked" in r) { m.over = true; m.bad = { error: "OwlShell was locked, which ended it. Some of the steps may be done." }; return; }
  const changes = (n: number): string => (n === 1 ? "1 change" : `${n} changes`);
  if ("error" in r && r.error !== undefined) { m.over = true; m.bad = r; }
  else if (r.unsure !== undefined) { m.over = true; m.bad = { error: `The connection was cut. ${changes(r.done)} ${r.done === 1 ? "is" : "are"} done, and OwlShell cannot tell about the one after that. Look before you try again.`, detail: r.unsure }; }
  else if (r.failed) {
    const s = r.at === undefined ? null : steps[r.at];
    m.over = true;
    m.bad = { ...r.failed, error: `${s ? `${s.collection}${s.name ? `, ${s.name}` : ""}: ` : ""}${/[.!?]$/.test(r.failed.error) ? r.failed.error : `${r.failed.error}.`}${r.back === "again" ? " The index that was there is back." : r.back === "gone" ? " The index that was there is gone, and could not be put back." : ""} ${r.done ? `${changes(r.done)} before it ${r.done === 1 ? "is" : "are"} done, and ${r.done === 1 ? "stays" : "stay"}.` : "Nothing else was changed."}` };
  } else {
    if (ui.docMatching === m) ui.docMatching = null;
    m.tab.said = `${changes(r.done)} applied to ${g.name}.`;
  }
  if (!isLive(at)) return;
  const names = chosen.map(i => steps[i]!.collection);
  for (const t of g.tabs.filter((x): x is DocTab => x.kind === "docs" && x.database === at.database && names.includes(x.collection))) if (ui.docMade[t.id]) loadMade(g, t);
  if (m.group.tabs.includes(m.tab)) runCompare(m.group, m.tab);
}
export function docMatchCame(job: string, nth: number, of: number): void { const r = ui.docMatching?.running; if (job === JOB && r) Object.assign(r, { nth, of }); }
export function stopDocMatch(): void { const m = ui.docMatching; if (m?.running) { m.running.stopping = true; window.owl.databases.docMatchStop(JOB, bare(docTarget(m))); } }
export function closeDocMatch(): void { const m = ui.docMatching; if (m && !m.running) { ui.docMatching = null; turn++; window.owl.databases.docMatchStop(JOB, bare(docTarget(m))); } }
