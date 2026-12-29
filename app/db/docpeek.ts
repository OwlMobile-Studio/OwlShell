// What an agent may ask of MongoDB, and how a document is told to it. There is no
// transaction that only reads here, so what may run is a list, and all else is refused.
import type { Bson, Field } from "./bson.ts";
import type { Step } from "./mongoagg.ts";
import { writeValue } from "./mongosh.ts";

export const PEEK = { docBytes: 2.5 * 1024, text: 300, items: 50, ms: 15_000 };       // docBytes: of all of them together, so one can have more
const READS = new Set(("$match $group $sort $project $addFields $set $unset $lookup $unwind $limit $skip $count $replaceRoot $replaceWith $sortByCount $sample $bucket $bucketAuto "
  + "$facet $unionWith $graphLookup $geoNear $setWindowFields $densify $fill $redact $documents $search $searchMeta $vectorSearch").split(" "));
const get = (x: Bson, name: string): Bson | undefined => (x.t === "object" ? x.v.find(f => f.name === name)?.value : undefined);

// Users and their passwords are in collections of this kind.
export function mayRead(collection: string): void {
  if (collection.startsWith("system.")) throw new Error(`${collection} is the server's own, and not for an agent.`);
}
function from(x: Bson | undefined): void {
  if (!x) return;
  if (x.t !== "string") throw new Error("Only collections of this database can be read.");
  mayRead(x.v);
}
export function onlyReads(steps: Pick<Step, "op" | "value">[]): void {
  for (const { op, value } of steps) {
    if (!READS.has(op)) throw new Error(`${op} is not for an agent here. It can only read documents.`);
    if (op === "$lookup" || op === "$graphLookup") from(get(value, "from"));
    if (op === "$unionWith") { if (value.t === "string") from(value); else { from(get(value, "coll")); if (get(value, "db")) from({ t: "null" }); } }
    if (op === "$lookup" || op === "$unionWith") inside(get(value, "pipeline"));
    if (op === "$facet" && value.t === "object") for (const f of value.v) inside(f.value);
  }
}
function inside(x: Bson | undefined): void {
  if (x?.t === "array") onlyReads(x.v.flatMap(s => (s.t === "object" ? s.v.map(f => ({ op: f.name, value: f.value })) : [])));
}

// On one line, and long values cut.
const short = (x: Bson): Bson => {
  if (x.t === "string" && x.v.length > PEEK.text) return { t: "string", v: `${x.v.slice(0, PEEK.text)}\u2026` };
  if (x.t === "binary" && writeValue(x).length > PEEK.text) return { t: "string", v: "(binary, not shown)" };
  if (x.t === "array") return { t: "array", v: [...x.v.slice(0, PEEK.items).map(short), ...(x.v.length > PEEK.items ? [{ t: "string" as const, v: `\u2026 and ${x.v.length - PEEK.items} more` }] : [])] };
  return x.t === "object" ? { t: "object", v: x.v.map(f => ({ name: f.name, value: short(f.value) })) } : x;
};
export function told(d: Field[], most: number): string {
  const s = writeValue(short({ t: "object", v: d })).replace(/\s*\n\s*/g, " ");
  return s.length > most ? `${s.slice(0, most)}\u2026 (cut)` : s;
}
