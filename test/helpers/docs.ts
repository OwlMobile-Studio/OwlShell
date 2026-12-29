// Documents and edits by chance, the same ones every time.
import type { Bson, Field } from "../../app/db/bson.ts";
import { put } from "../../app/db/docedit.ts";

export type Random = (n: number) => number;
export const random = (seed: number): Random => n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const of = <T>(r: Random, all: T[]): T => all[r(all.length)]!;
const NAMES = ["a", "b", "c", "10", "2", "long name", "é", "B"], ODD = ["a.b", "$x", ""];
export function someValue(r: Random, depth: number): Bson {
  const k = r(depth > 2 ? 9 : 13);
  switch (k) {
    case 0: return { t: "int", v: r(5) };
    case 1: return { t: "double", v: r(5) };
    case 2: return { t: "long", v: String(r(5)) };
    case 3: return { t: "string", v: of(r, ["", "x", "é\n", "5"]) };
    case 4: return { t: "null" };
    case 5: return { t: "bool", v: !r(2) };
    case 6: return { t: "date", v: String(r(1e6)) };
    case 7: return { t: "objectId", v: String(r(1e6)).padStart(24, "a") };
    case 8: return of<Bson>(r, [{ t: "regex", v: "a/b", flags: "i" }, { t: "minKey" }, { t: "binary", sub: 0, v: Uint8Array.from([1, 2]) }, { t: "timestamp", s: 5, i: 1 }, { t: "decimal", v: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 48]) }]);
    case 9: case 10: return { t: "array", v: Array.from({ length: r(4) }, () => someValue(r, depth + 1)) };
    default: return { t: "object", v: someFields(r, depth + 1) };
  }
}
function someFields(r: Random, depth: number): Field[] {
  const names = new Set(Array.from({ length: 1 + r(5) }, () => (r(25) ? of(r, NAMES) : of(r, ODD))));
  return [...names].map(name => ({ name, value: someValue(r, depth) }));
}
export const someDoc = (r: Random, id: number): Field[] => [{ name: "_id", value: { t: "int", v: id } }, ...someFields(r, 0)];
// One to three changes, anywhere but the _id.
export function someEdit(r: Random, d: Field[]): Field[] {
  let out = d;
  for (let i = 1 + r(3); i > 0; i--) {
    const path: string[] = [];
    let x: Bson = { t: "object", v: out };
    for (;;) {
      const names: string[] = x.t === "object" ? x.v.map(f => f.name).filter(n => path.length || n !== "_id") : x.t === "array" ? x.v.map((_, k) => String(k)) : [];
      if (x.t === "object" && !r(6)) { const fresh: string | undefined = [...NAMES, "new"].find(n => !names.includes(n)); if (fresh) { path.push(fresh); x = { t: "null" }; break; } }
      if (!names.length || (path.length && !r(3))) break;
      const step: string = of(r, names), next: Bson | undefined = x.t === "object" ? x.v.find(f => f.name === step)!.value : x.t === "array" ? x.v[Number(step)] : undefined;
      path.push(step); x = next!;
    }
    if (!path.length) continue;
    try { out = put(out, path, r(4) ? someValue(r, 1) : undefined); } catch { /* a new field cannot go */ }
  }
  return out;
}
