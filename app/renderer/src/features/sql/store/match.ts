// Making the tables of one schema like those of another, from a comparison. You
// choose what is done and which tables are copied first, and see all of its SQL.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { sqlOf } from "../../database/store/databases.ts";
import { unsavedIn } from "./edits.ts";
import { removeTab } from "../../groups/store/closing.ts";
import { compareOf, groupAt, isLive, runCompare, tabsAt } from "./compare.ts";
import { loadObjects, reload } from "./tables.ts";
import { loadStructure } from "./structure.ts";
import { copiedAtFirst, todosOf, type Todo } from "../dbcompare.ts";
import type { MatchPlan, SchemaAt } from "../../../../../types/db.ts";
import type { CompareTab, LocalGroup } from "../../../../../types/state.ts";

export interface Matching {
  group: LocalGroup;                // whose tab the comparison is
  tab: CompareTab;
  into: "there" | "here";           // the side that is changed
  todos: Todo[];                    // those that can be done, in the order of the plan's steps
  cannot: Todo[];
  plan: MatchPlan | null;
  on: boolean[];                    // by step
  copy: string[];                   // tables that are backed up first
  busy: boolean;
  saved: { path: string; bytes: number } | null;      // the SQL, in a file
  saving: boolean;
  over: boolean;                    // some of it ran, or nobody can tell, so it is not run again
  bad: { error: string; detail?: string } | null;
}
const sides = (g: LocalGroup, t: CompareTab): { here: SchemaAt; there: SchemaAt } => ({ here: { group: g.id, database: t.database, schema: t.schema }, there: t.there });
export const targetOf = (m: Pick<Matching, "group" | "tab" | "into">): SchemaAt => sides(m.group, m.tab)[m.into];

// Why the one cannot be made like the other, or nothing when it can.
export function whyNoMatch(g: LocalGroup, t: CompareTab): string {
  const at = sides(g, t), links = [at.here, at.there].map(s => sqlOf(groupAt(s))?.link), v = compareOf(t);
  if (!v || v.busy || !isLive(at.here) || !isLive(at.there)) return "Compare them first.";
  if (links[0]?.open && links[1]?.open && links[0].product !== links[1].product) return `Between ${links[0].product} and ${links[1].product} they can only be compared, as their types differ.`;
  if (t.one && t.one.here !== t.one.there) return "Only tables of the same name can be made alike.";
  return "";
}
// It can still be looked at then, and saved to a file.
export const lockedSide = (g: LocalGroup, t: CompareTab, into: "there" | "here"): boolean => !!sqlOf(groupAt(sides(g, t)[into]))?.readOnly;
export async function openMatch(g: LocalGroup, t: CompareTab, into: "there" | "here" = "there"): Promise<void> {
  if (whyNoMatch(g, t) || ui.matching?.busy) return;
  const v = compareOf(t)!, at = sides(g, t), n = into === "there" ? 0 : 1;
  const all = todosOf(v.items.filter(i => i.made && (!t.on || (i.here ?? i.there) === t.on)).map(i => ({ name: (i.here ?? i.there)!, from: i.made![n], to: i.made![1 - n] })), (n ? at.there : at.here).schema);
  const m: Matching = reactive({ group: g, tab: t, into, todos: all.filter(x => x.change), cannot: all.filter(x => !x.change), plan: null, on: [], copy: [], busy: false, saved: null, saving: false, over: false, bad: null });
  ui.matching = m;
  if (!m.todos.length) { m.plan = { id: 0, steps: [], backups: [] }; return; }
  const to = targetOf(m), r = await window.owl.databases.match(to.group, to.database, t.id, to.schema, plain(m.todos.map(x => x.change!)));
  if (ui.matching !== m || "locked" in r) return;
  if (r.error !== undefined) { m.bad = r; return; }
  // What takes values with it is never chosen for you.
  m.on = m.todos.map((x, i) => !r.steps[i].no && !!r.steps[i].sql.length && x.what !== "remove" && x.what !== "drop");
  m.copy = copiedAtFirst(r.backups);
  m.plan = r;
}
// Only a table that something is done to is worth a copy.
export const touched = (m: Matching): string[] => [...new Set(m.todos.filter((x, i) => m.on[i] && x.what !== "create").map(x => x.table))];
export const copies = (m: Matching): MatchPlan["backups"] => { const t = touched(m); return (m.plan?.backups || []).filter(b => t.includes(b.table) && m.copy.includes(b.table)); };

export async function runMatch(): Promise<void> {
  const m = ui.matching;
  if (!m?.plan || m.busy || m.saving || m.over || lockedSide(m.group, m.tab, m.into)) return;
  const at = targetOf(m), g = groupAt(at), steps = m.on.flatMap((on, i) => (on ? [i] : [])), tables = touched(m), saved = copies(m);
  if (!g || !steps.length) return;
  if (unsavedIn(tabsAt(at, tables))) { m.bad = { error: "You have changed rows of these tables and not saved them. Save or revert those first." }; return; }
  Object.assign(m, { busy: true, bad: null, saved: null });
  const r = await window.owl.databases.rematch(at.group, at.database, m.tab.id, m.plan.id, steps, saved.map(b => b.table));
  m.busy = false;
  if (r.error !== undefined) { m.bad = r; return; }
  if ("done" in r) {
    if (ui.matching === m) ui.matching = null;
    m.tab.said = `${steps.length === 1 ? "1 change" : `${steps.length} changes`} applied to ${g.name}.${saved.length ? ` Backed up as ${saved.map(b => b.as).join(", ")}.` : ""}`;
    for (const t of tabsAt(at, m.todos.filter((x, i) => m.on[i] && x.what === "drop").map(x => x.table))) removeTab(t);
  } else if ("failed" in r) {
    m.bad = r.failed;
    if (!r.failed.partly) return;
    m.over = true;
  } else {
    m.over = true;
    m.bad = { error: "The connection was cut while it ran, so OwlShell cannot tell how much of it was done. Look before you try again.", detail: r.unsure };
  }
  if (!isLive(at)) return;
  loadObjects(g, at.database, at.schema);
  for (const t of tabsAt(at, tables)) {
    Object.assign(t, { filters: [], any: false, sort: null, page: 0 });       // of columns that may be gone
    delete ui.widths[t.id];
    if (t.structure) loadStructure(g, t);
    reload(g, t);
  }
  if (m.group.tabs.includes(m.tab)) runCompare(m.group, m.tab);
}
// What is chosen, as it is on screen.
export const sqlOfMatch = (m: Matching): string[] => [...copies(m).flatMap(b => b.sql), ...(m.plan?.steps || []).flatMap((s, i) => (m.on[i] ? s.sql : []))];
export async function saveMatch(): Promise<void> {
  const m = ui.matching;
  if (!m?.plan || m.busy || m.saving) return;
  const at = targetOf(m);
  Object.assign(m, { saving: true, bad: null, saved: null });
  const r = await window.owl.databases.saveMatch(at.group, at.database, m.tab.on || m.tab.one?.[m.into] || (at.schema === "public" ? at.database : at.schema), plain(sqlOfMatch(m)));
  m.saving = false;
  if ("locked" in r || "canceled" in r) return;
  if ("done" in r) m.saved = r.done; else m.bad = "failed" in r ? r.failed : r;
}
export function closeMatch(): void {
  const m = ui.matching;
  if (!m || m.busy) return;
  ui.matching = null;
  const at = targetOf(m);
  if (isLive(at)) window.owl.databases.forgetTab(at.group, at.database, m.tab.id);
}
export function stopMatch(): void {
  const m = ui.matching;
  if (m?.busy) { const at = targetOf(m); window.owl.databases.cancel(at.group, at.database, `shape ${m.tab.id}`); }
}
