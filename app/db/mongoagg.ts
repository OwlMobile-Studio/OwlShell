// The steps of an aggregation: read, checked, written for mongosh, and made ready to
// be sent. It is pure, and asks no server.
import type { Document } from "mongodb";
import type { Bson } from "./bson.ts";
import { Mistyped, noCode, toSend } from "./mongofind.ts";
import { readValue, Unread, writeValue } from "./mongosh.ts";
import type { DocStep } from "../types/db.ts";

export interface Step { op: string; value: Bson; at: number }          // at: which one of those that were typed
const WRITES = new Set(["$out", "$merge"]);
// What these begin with is not the documents of the collection, so nothing goes before them.
const FIRST = new Set(["$geoNear", "$search", "$searchMeta", "$vectorSearch", "$collStats", "$indexStats", "$planCacheStats", "$documents"]);
export const writes = (s: Step | undefined): boolean => !!s && WRITES.has(s.op);

function noWrites(x: Bson): void {
  if (x.t === "array") x.v.forEach(noWrites);
  if (x.t !== "object") return;
  for (const f of x.v) { if (WRITES.has(f.name)) throw new Error(`${f.name} can only be the last step.`); noWrites(f.value); }
}
export function readStep(s: DocStep, at: number): Step {
  const no = (message: string, where: number): never => { throw new Mistyped("step", message, where, at); };
  if (typeof s?.op !== "string" || !/^\$[A-Za-z]+$/.test(s.op)) return no("Choose what this step does.", -1);
  if (typeof s.text !== "string" || s.text.length > 1e6) return no("That is too long.", -1);
  if (s.op === "$changeStream") return no("$changeStream never ends, so it does not work here.", -1);
  if (!s.text.trim()) return no("There is nothing in this step yet.", 0);
  try {
    const value = readValue(s.text);
    noCode({ t: "object", v: [{ name: s.op, value }] });
    noWrites(value);
    toSend(value);
    return { op: s.op, value, at };
  } catch (err) { return no(err instanceof Error ? err.message : String(err), err instanceof Unread ? err.at : -1); }
}
// Those that are switched on.
export function readSteps(all: unknown): Step[] {
  if (!Array.isArray(all) || all.length > 200) throw new Error("Those are not steps.");
  const on = (all as DocStep[]).flatMap((s, i) => (s?.off ? [] : [readStep(s, i)]));
  const early = on.findIndex((s, i) => writes(s) && i < on.length - 1);
  if (early >= 0) throw new Mistyped("step", `${on[early]!.op} has to be the last step.`, -1, on[early]!.at);
  return on;
}
export const pipeOf = (steps: Step[]): Document[] => steps.map(s => ({ [s.op]: toSend(s.value) }));
// Only so many go in. What is thrown out at the beginning does not count, or a sample
// of what is rare would be empty.
export function sampled(steps: Step[], most: number): Document[] {
  let n = 0;
  while (n < steps.length && (steps[n]!.op === "$match" || (n === 0 && FIRST.has(steps[n]!.op)))) n++;
  const all = pipeOf(steps);
  return [...all.slice(0, n), { $limit: most }, ...all.slice(n)];
}
export const stepsText = (collection: string, steps: Step[]): string =>
  `db.getCollection(${JSON.stringify(collection)}).aggregate(${writeValue({ t: "array", v: steps.map(s => ({ t: "object", v: [{ name: s.op, value: s.value }] })) }, true)})`;
// [{ $match: … }, …], as mongosh has it.
export function stepsOf(x: Bson): DocStep[] {
  if (x.t !== "array") throw new Error("aggregate takes a list of steps: [{ $match: { \u2026 } }].");
  return x.v.map((s, i) => {
    const f = s.t === "object" && s.v.length === 1 ? s.v[0]! : null;
    if (!f || !f.name.startsWith("$")) throw new Error(`Step ${i + 1} should be one thing to do, such as { $match: { \u2026 } }.`);
    return { op: f.name, text: writeValue(f.value, true) };
  });
}

// Where the last step writes, and what becomes of what is there.
export interface Target { database: string; collection: string; how: "replace" | "merge"; matched: string; fresh: string }
export function targetOf(s: Step, database: string): Target {
  const no = (): never => { throw new Mistyped("step", `${s.op} has to say which collection.`, -1, s.at); };
  const text = (x: Bson | undefined): string | null => (x?.t === "string" && x.v ? x.v : null);
  const get = (x: Bson, name: string): Bson | undefined => (x.t === "object" ? x.v.find(f => f.name === name)?.value : undefined);
  const into = s.op === "$out" ? s.value : s.value.t === "string" ? s.value : get(s.value, "into") ?? no();
  const collection = text(into) ?? text(get(into, "coll")) ?? no(), db = get(into, "db"), way = (name: string, usual: string): string => { const x = get(s.value, name); return !x ? usual : text(x) ?? "steps"; };
  return { database: db ? text(db) ?? no() : database, collection, how: s.op === "$out" ? "replace" : "merge", matched: way("whenMatched", "merge"), fresh: way("whenNotMatched", "insert") };
}
