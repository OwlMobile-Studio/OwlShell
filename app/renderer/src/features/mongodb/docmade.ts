// What a change to a collection means, in words.
import type { DocMadeIndex, DocPlanned } from "../../../../types/db.ts";

export const many = (n: number, what = "document"): string => `${n.toLocaleString("en")} ${what}${n === 1 ? "" : "s"}`;
// Whether there is something to read before it runs.
export const wordy = (p: DocPlanned): boolean => p.goes === null || !!p.goes || p.doubles === null || !!p.doubles?.count;
export const blocked = (p: DocPlanned | null): boolean => !!p?.doubles?.count;

const UNITS: [number, string][] = [[86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]];
export const UNIT = Object.fromEntries(UNITS.map(([n, name]) => [name, n]));
export function ageOf(seconds: number): string {
  if (!seconds) return "at that time";
  const [n, name] = UNITS.find(([n]) => seconds % n === 0)!;
  return `after ${many(seconds / n, name)}`;
}
export const secondsOf = (every: string | number, unit: string): number | null => { const s = String(every).trim(); return s ? Math.round(Number(s) * (UNIT[unit] || 1)) : null; };
export const traits = (i: DocMadeIndex): string[] => [i.unique ? "unique" : "", i.sparse ? "only where the field is there" : "", i.expires === null ? "" : `documents go ${ageOf(i.expires)}`, i.hidden ? "hidden: queries do not use it" : ""].filter(Boolean);
export const bytesOf = (n: number): string => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB` : `${(n / 1024 ** 3).toLocaleString("en", { maximumFractionDigits: 1 })} GB`);
export const ACTIONS: Record<string, string> = { error: "Refuse it", warn: "Only log it", errorAndLog: "Refuse and log it" };

// An example from what was seen in the documents: the fields that all have, by their type.
export function exampleRule(seen: { path: string[]; types: string[] }[]): string {
  const top = seen.filter(f => f.path.length === 1 && f.path[0] !== "_id" && f.types.length === 1 && !["null", "undefined"].includes(f.types[0]!)).slice(0, 5), all = top.length ? top.map(f => [f.path[0]!, f.types[0]!]) : [["name", "string"]];
  const key = (s: string): string => (/^[A-Za-z_$][\w$]*$/.test(s) ? s : JSON.stringify(s));
  return `{\n  required: [${JSON.stringify(all[0]![0])}],\n  properties: {\n${all.map(([n, t]) => `    ${key(n!)}: { bsonType: ${JSON.stringify(t)} }`).join(",\n")}\n  }\n}`;
}
