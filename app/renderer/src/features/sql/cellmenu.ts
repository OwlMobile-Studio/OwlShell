// The menu of a cell in the rows of a table or a result: what is shared by both.
import { sqlOf, rowTexts, viewOf, ui } from "../../store.ts";
import { showToast } from "../../shared/store/toasts.ts";
import { rowAsInsert, rowAsJson } from "./dbvalues.ts";
import type { MenuItem } from "../../shared/store/state.ts";
import type { LocalGroup, QueryTab, TableTab } from "../../../../types/state.ts";

// Without the parts that are not there, and no line at an end or twice.
export function menuOf(parts: (MenuItem[] | "sep" | false | undefined)[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const p of parts) {
    if (p === "sep") { if (out.length && !out.at(-1)!.sep) out.push({ sep: true }); }
    else if (p) out.push(...p);
  }
  if (out.at(-1)?.sep) out.pop();
  return out;
}
export async function copyRow(g: LocalGroup, t: TableTab | QueryTab, row: number, as: "json" | "insert"): Promise<void> {
  const columns = (ui.results[t.id] || (t.kind === "table" ? viewOf(t) : null))?.page?.columns, r = columns && await rowTexts(g, t, row), engine = sqlOf(g)?.engine;
  if (!columns || !r || !engine) return;
  const text = as === "insert" && t.kind === "table" ? rowAsInsert(engine, t, columns, r.row) : rowAsJson(columns, r.row);
  try { await navigator.clipboard.writeText(text); } catch { return alert("That could not be copied."); }
  if (r.without.length) showToast({ key: "copyrow", title: "Copied, but not all of it", body: `Left out, as it is binary or too long: ${r.without.join(", ")}` });
}
