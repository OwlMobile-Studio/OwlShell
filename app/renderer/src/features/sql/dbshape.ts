// Changing how a table is made: what the form and the tab need to work out.
import type { Filter, NewColumn, Shape, TableQuery, TableShape } from "../../../../types/db.ts";

// What there is to do before its SQL can be asked for, or nothing.
export function missing(to: Shape): string {
  if (to.what === "drop" || to.what === "truncate") return "";
  if (to.what === "index" && to.columns && !to.columns.length) return "Choose at least one column.";
  if (to.what === "table") return missingIn(to);
  const filled = to.name.trim() && (to.what === "column" ? to.type.trim() : to.what === "view" ? to.query.trim() : to.what === "sequence" ? to.step.trim() && to.next !== "" : true);
  return filled ? "" : "Fill in the fields above.";
}
export const ready = (to: Shape): boolean => !missing(to);

// What is lost with all the rows of a table. `rows` is null until they are counted.
export function lost(drop: boolean, rows: number | null): string {
  const n = rows === null ? "" : `${rows.toLocaleString("en")} row${rows === 1 ? "" : "s"}`;
  const undone = "This cannot be undone.", what = drop ? "The table and" : "";
  if (rows === 0) return drop ? `The table is deleted, and has no rows. ${undone} Its indexes go too.` : "This table has no rows. The table, its columns and its indexes stay.";
  const all = rows === 1 ? `${drop ? "its" : "The only"} row` : `${drop ? "all its" : "All"} ${n || "rows"}`;
  return `${what ? `${what} ` : ""}${all} ${drop || rows !== 1 ? "are" : "is"} deleted. ${undone} ${drop ? "Its indexes go too." : "The table, its columns and its indexes stay."}`;
}

// ---- a new table -----------------------------------------------------------
export const newColumn = (type: string, over: Partial<NewColumn> = {}): NewColumn => ({ name: "", type, key: false, auto: false, nullable: true, default: "", refers: null, ...over });
// A line without a name is not a column yet, unless something else says it is.
const isBlank = (c: NewColumn): boolean => !c.name.trim() && !c.key && !c.default.trim() && !c.refers;
export const filled = (to: TableShape): TableShape => ({ ...to, name: to.name.trim(), columns: to.columns.filter(c => !isBlank(c)).map(c => ({ ...c, name: c.name.trim() })) });
function missingIn(to: TableShape): string {
  if (!to.name.trim()) return "Give the table a name.";
  const bare = to.columns.findIndex(c => !c.name.trim() && !isBlank(c)), cs = filled(to).columns;
  if (bare >= 0) return `Column ${bare + 1} needs a name.`;
  if (!cs.length) return "Add at least one column.";
  const twice = cs.find((c, i) => cs.findIndex(x => x.name === c.name) < i), untyped = cs.find(c => !c.type.trim());
  return twice ? `Two columns are called ${twice.name}.` : untyped ? `${untyped.name} needs a type.` : cs.filter(c => c.auto).length > 1 ? "Only one column can number itself." : "";
}
// Only a whole number that is the key, and does not come from another table.
export const canAuto = (c: NewColumn): boolean => c.key && !c.refers && /^(tiny|small|medium|big)?int(eger)?\b/i.test(c.type.trim());
// One box changes what the others may be.
export function settled(c: NewColumn): NewColumn {
  const auto = c.auto && canAuto(c);
  return { ...c, auto, nullable: c.nullable && !c.key, default: auto ? "" : c.default };
}

// No engine takes more than about 63 bytes.
export function indexName(table: string, columns: string[]): string {
  if (!columns.length) return "";
  let name = `${table}_${columns.join("_")}`;
  while (new TextEncoder().encode(name).length > 58) name = [...name].slice(0, -1).join("");
  return `${name}_idx`;
}

interface Shows { filters: Filter[]; any: boolean; sort: TableQuery["sort"]; page: number }
// What a tab filters and sorts by, once a column has another name or is gone.
export function afterColumn(t: Shows, to: Shape): Shows {
  const was = to.what === "drop" ? (to.kind === "column" ? to.name : null) : to.what === "column" ? to.was : null, now = to.what === "drop" ? null : to.name;
  const { filters, any, sort, page } = t;
  if (was === null || was === now) return { filters, any, sort, page };
  const left = filters.flatMap(f => (f.column !== was ? [f] : now === null ? [] : [{ ...f, column: now }]));
  return { filters: left, any: any && left.length > 1, page: left.length === filters.length ? page : 0,
           sort: sort?.column !== was ? sort : now === null ? null : { ...sort, column: now } };
}
