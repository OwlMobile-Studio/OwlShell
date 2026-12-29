// Documents on screen: what is said of a value, and what a click asks for.
import type { DocNode, DocPage, DocPlan } from "../../../../types/db.ts";

export const keyText = (name: string): string => (name !== "__proto__" && /^[A-Za-z_$][\w$]*$/.test(name) ? name : name === "__proto__" ? '["__proto__"]' : JSON.stringify(name));
const n = (x: number): string => x.toLocaleString();
// On one line. A text is in quotes, so that "5" is not taken for 5.
export function brief(v: DocNode): string {
  if (v.kids) return v.t === "array" ? (v.size === 1 ? "[ 1 item ]" : `[ ${n(v.size || 0)} items ]`) : v.size === 1 ? "{ 1 field }" : `{ ${n(v.size || 0)} fields }`;
  return `${v.t === "string" ? JSON.stringify(v.text) : v.text}${v.cut ? "\u2026" : ""}`;
}
export const hasMore = (v: DocNode): boolean => !!v.kids && v.kids.length < (v.size || 0);
export const opens = (v: DocNode): boolean => (v.kids ? !!v.size : v.t === "string" && (!!v.cut || v.text.length > 120 || v.text.includes("\n")));

// Up, then down, then as it came.
export function orderBy(sort: string, name: string): string {
  const up = `{ ${keyText(name)}: 1 }`, down = `{ ${keyText(name)}: -1 }`;
  return sort === up ? down : sort === down ? "" : up;
}
export const orderOf = (sort: string, name: string): "ascending" | "descending" | undefined => (sort === `{ ${keyText(name)}: 1 }` ? "ascending" : sort === `{ ${keyText(name)}: -1 }` ? "descending" : undefined);
// The server takes a dot in a name for a step into it, and a $ for a command.
export const canAsk = (path: string[]): boolean => path.length > 0 && path.every(p => !!p && !p.includes(".") && !p.startsWith("$"));
export const canFind = (path: string[], v: DocNode): boolean => canAsk(path) && !v.kids && !v.cut && !["undefined", "scoped", "pointer", "regex"].includes(v.t);
// { name: null } would find those without the field too.
export function also(filter: string, path: string[], v: DocNode): string {
  const one = `{ ${keyText(path.join("."))}: ${v.t === "null" ? '{ $type: "null" }' : v.t === "string" ? JSON.stringify(v.text) : v.text} }`, was = filter.trim();
  return !was || /^\{\s*\}$/.test(was) ? one : `{ $and: [${was}, ${one}] }`;
}

// The names in the documents of a page, _id first and the others as they come.
export function columnsOf(page: DocPage): string[] {
  const all = new Set<string>();
  for (const d of page.docs) for (const k of d.kids || []) all.add(k.name);
  return all.delete("_id") ? ["_id", ...all] : [...all];
}
export const at = (d: DocNode, name: string): number => d.kids?.findIndex(k => k.name === name) ?? -1;

export function planText(p: DocPlan | null): string {
  if (!p) return "";
  const sorts = p.sorts ? " Sorted without an index." : "";
  return p.index ? `Uses the index ${p.index}.${sorts}` : p.all ? `No index: reads everything.${sorts}` : "";
}

// ---- changing a value. The others are changed as text, with the whole document.
export const TYPES = ["string", "int", "long", "double", "decimal", "bool", "date", "objectId", "null"];
const NAMED: Record<string, string> = { string: "text", int: "int", long: "long", double: "double", decimal: "decimal", bool: "true/false", date: "date", objectId: "ObjectId", null: "null" };
export const typeName = (t: string): string => NAMED[t] || t;
export const canType = (v: DocNode): boolean => !v.kids && v.mark !== "gone" && TYPES.includes(v.t);
// Without the name of the type around it, which stands beside it then.
export const rawText = (v: DocNode): string => (v.t === "null" ? "" : v.t === "string" ? v.text : /^\w+\("?([^"]*)"?\)$/.exec(v.text)?.[1] ?? v.text);
// What a document has in hand for the lines it is drawn with.
export interface Hand {
  editing: string | null;           // the path of the value that is changed now, as JSON
  bad: string;
  clash: string[][];
  edit(names: string[], node: DocNode, path: number[]): void;
  set(names: string[], type: string, text: string): void;      // of its own field, whatever is edited by then
  cancel(names: string[]): void;
  drop(names: string[]): void;
  back(names: string[]): void;
}
export const clashes = (all: string[][], names: string[]): boolean => all.some(p => p.length > 0 && (p.length < names.length ? p : names).every((s, i) => (p.length < names.length ? names : p)[i] === s));
