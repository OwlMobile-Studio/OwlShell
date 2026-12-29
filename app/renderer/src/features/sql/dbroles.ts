// A right in few words: whether they have it, and through what.
import type { RightFrom, RightsOn } from "../../../../types/db.ts";

const RANK = { own: 0, owner: 1, role: 2, everyone: 3 };
const words = (f: RightFrom): string => {
  const who = f.by === "own" ? "given directly" : f.by === "owner" ? "as the owner" : f.by === "everyone" ? "given to everyone" : `through ${f.name}`;
  return `${who}${f.over ? `, on ${f.over}` : ""}${f.columns ? `, only on ${f.columns.join(", ")}` : ""}${f.later ? ", after SET ROLE" : ""}${f.more ? ", and may give it to others" : ""}`;
};
export interface Shown { has: "yes" | "part" | "no"; text: string; why: string }
export function shownRight(on: RightsOn, right: string): Shown {
  // What counts at once comes first, and of that what was given directly.
  const from = [...on.from[right] || []].sort((a, b) => Number(!!a.later) - Number(!!b.later) || Number(!!a.columns) - Number(!!b.columns) || RANK[a.by] - RANK[b.by] || Number(!!a.over) - Number(!!b.over));
  const why = from.map(words).join("\n"), [f] = from;
  if (on.can.includes(right)) {
    if (!f || f.later || f.columns) return { has: "yes", text: "\u2713", why: "A superuser can do everything" };
    const by = f.by === "role" ? `via ${f.name}` : f.by === "owner" ? "owner" : f.by === "everyone" ? "everyone" : "";
    return { has: "yes", text: by || f.over || "\u2713", why };
  }
  if (!f) return { has: "no", text: "", why: "Not given" };
  return { has: "part", text: f.later ? `after SET ROLE ${f.name}` : "some columns", why };
}
export const keyOf = (o: Pick<RightsOn, "kind" | "schema" | "name">, right: string): string => JSON.stringify([o.kind, o.schema, o.name, right]);
// As it will be once a change is saved.
export function changed(o: RightsOn, right: string, give: boolean): RightsOn {
  const rest = (o.from[right] || []).filter(f => !(f.by === "own" && !f.over && !f.columns)), from = give ? [{ by: "own" as const }, ...rest] : rest;
  const has = from.some(f => !f.later && !f.columns);
  return { ...o, from: { ...o.from, [right]: from }, can: has ? [...new Set([...o.can, right])] : o.can.filter(r => r !== right) };
}
export type Preset = "none" | "read" | "write" | "all";
export const presetOf = (p: Preset, all: string[]): string[] => (p === "none" ? [] : p === "read" ? ["SELECT"] : p === "write" ? ["SELECT", "INSERT", "UPDATE", "DELETE"] : all);
