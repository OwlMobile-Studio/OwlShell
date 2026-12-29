// Which fields the documents of a sample have. Pure: it is given the documents.
import type { Bson, Field } from "./bson.ts";
import { writeValue } from "./mongosh.ts";
import type { DocField } from "../types/db.ts";

const MOST = 2000, DEEP = 8, VALUES = 3, LONG = 40;
interface Found { path: string[]; n: number; of: () => number; types: Map<string, number>; values: Set<string>; kids: Map<string, Found>; objects: number }

// A field of an object in a list is found as one of the list, as MongoDB does it:
// items.price, whichever item. `of`: how many there are that could have had it.
export function fieldsOf(docs: Field[][]): { fields: DocField[]; more: boolean } {
  let left = MOST, more = false;
  const root = { kids: new Map<string, Found>(), objects: docs.length, path: [] as string[] };
  const object = (into: Pick<Found, "kids" | "path" | "objects">, all: Field[]): void => {
    for (const f of all) {
      let x = into.kids.get(f.name);
      if (!x) {
        if (!left || into.path.length >= DEEP) { more = true; continue; }
        left--;
        into.kids.set(f.name, x = { path: [...into.path, f.name], n: 0, of: () => into.objects, types: new Map(), values: new Set(), kids: new Map(), objects: 0 });
      }
      x.n++;
      x.types.set(f.value.t, (x.types.get(f.value.t) || 0) + 1);
      value(x, f.value);
    }
  };
  const value = (x: Found, v: Bson): void => {
    if (v.t === "object") { x.objects++; object(x, v.v); return; }
    if (v.t === "array") { for (const i of v.v) if (i.t === "object" || i.t !== "array") value(x, i); return; }
    if (v.t === "null" || v.t === "undefined" || x.values.size >= VALUES) return;
    if ((v.t === "string" && v.v.length > LONG) || (v.t === "binary" && v.v.length > 16)) return;
    const text = writeValue(v);
    if (text.length <= LONG + 16) x.values.add(text);
  };
  for (const d of docs) object(root, d);
  const out: DocField[] = [];
  const tell = (kids: Map<string, Found>): void => {
    for (const x of kids.values()) {
      out.push({ path: x.path, n: x.n, of: x.of(), types: [...x.types].map(([t, n]) => ({ t, n })).sort((a, b) => b.n - a.n), values: [...x.values] });
      tell(x.kids);
    }
  };
  tell(root.kids);
  return { fields: out, more };
}
