// Documents of MongoDB, read from their bytes and written back the same. The
// driver's own objects lose the order of names like "10", and which number was a
// double, so they are not used for this. See docs/mongodb.md.

// A field in its place. `raw`: its name as bytes, where that is not proper text.
export interface Field { name: string; value: Bson; raw?: Uint8Array }
export type Bson =
  | { t: "double"; v: number; bits?: string }             // bits: of a NaN that is not the usual one
  | { t: "string" | "symbol" | "code"; v: string; raw?: Uint8Array }
  | { t: "object"; v: Field[] }
  | { t: "array"; v: Bson[]; names?: string[] }           // names: where they are not 0, 1, 2
  | { t: "binary"; sub: number; v: Uint8Array }
  | { t: "objectId"; v: string }                          // hex
  | { t: "bool"; v: boolean }
  | { t: "date" | "long"; v: string }                     // a date in milliseconds. Neither fits a number of JavaScript
  | { t: "null" | "undefined" | "minKey" | "maxKey" }
  | { t: "regex"; v: string; flags: string }
  | { t: "pointer"; ns: string; id: string }              // a type that is no longer made, but still found
  | { t: "scoped"; v: string; scope: Field[] }            // code with the values it was given
  | { t: "int"; v: number }
  | { t: "timestamp"; s: number; i: number }
  | { t: "decimal"; v: Uint8Array };                      // its 16 bytes

export const DEEPEST = 200;            // the server stops before that
const TYPES = { 1: "double", 2: "string", 3: "object", 4: "array", 5: "binary", 6: "undefined", 7: "objectId", 8: "bool", 9: "date", 10: "null", 11: "regex", 12: "pointer", 13: "code", 14: "symbol", 15: "scoped", 16: "int", 17: "timestamp", 18: "long", 19: "decimal", 127: "maxKey", 255: "minKey" } as const;
const CODES = Object.fromEntries(Object.entries(TYPES).map(([n, t]) => [t, Number(n)])) as Record<Bson["t"], number>;
const NAN = "000000000000f87f";
const broken = (what: string): Error => new Error(`This document cannot be read: ${what}.`);

export function readDoc(bytes: Uint8Array): Field[] {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const take = (n: number, end: number): number => { const from = at; if (n < 0 || from + n > end) throw broken("it ends too early"); at += n; return from; };
  const int = (end: number): number => b.readInt32LE(take(4, end));
  // Text that is not proper UTF-8 is shown as well as it can be, and kept as it was.
  const decode = (from: number, to: number): { v: string; raw?: Uint8Array } => {
    const v = b.toString("utf8", from, to), part = b.subarray(from, to);
    return Buffer.from(v).equals(part) ? { v } : { v, raw: Uint8Array.from(part) };
  };
  const cstring = (end: number): { v: string; raw?: Uint8Array } => {
    const from = at, to = b.indexOf(0, from);
    if (to < 0 || to >= end) throw broken("a name does not end");
    at = to + 1;
    return decode(from, to);
  };
  const string = (end: number): { v: string; raw?: Uint8Array } => {
    const n = int(end), from = take(n, end);
    if (n < 1 || b[from + n - 1] !== 0) throw broken("a text does not end");
    return decode(from, from + n - 1);
  };
  // Where there is no place to keep the bytes, wrong text is not taken.
  const proper = (s: { v: string; raw?: Uint8Array }): string => { if (s.raw) throw broken("a text in it is not UTF-8"); return s.v; };

  const fields = (limit: number, depth: number): Field[] => {
    if (depth > DEEPEST) throw broken("it is nested too deep");
    const from = at, end = from + int(limit);
    if (end > limit || end < at + 1) throw broken("its length is wrong");
    const out: Field[] = [];
    while (at < end - 1) {
      const type = b[at++]!, { v: name, raw } = cstring(end - 1);
      out.push({ name, value: value(type, end - 1, depth), ...(raw ? { raw } : {}) });
    }
    if (at !== end - 1 || b[at++] !== 0) throw broken("its end is missing");
    return out;
  };
  const value = (type: number, end: number, depth: number): Bson => {
    const t = (TYPES as Record<number, Bson["t"] | undefined>)[type];
    switch (t) {
      case "double": {
        const from = take(8, end), v = b.readDoubleLE(from), bits = Number.isNaN(v) ? b.toString("hex", from, from + 8) : NAN;
        return { t, v, ...(bits === NAN ? {} : { bits }) };
      }
      case "string": case "symbol": case "code": return { t, ...string(end) };
      case "object": return { t, v: fields(end, depth + 1) };
      case "array": {
        const all = fields(end, depth + 1), odd = all.some((f, i) => f.name !== String(i));
        for (const f of all) if (f.raw) throw broken("a list in it has a name that is not UTF-8");
        return { t, v: all.map(f => f.value), ...(odd ? { names: all.map(f => f.name) } : {}) };
      }
      case "binary": {
        let n = int(end);
        const sub = b[take(1, end)]!;
        if (sub === 2) { const inner = int(end); if (inner !== n - 4) throw broken("the length of its bytes is wrong"); n = inner; }
        const from = take(n, end);
        return { t, sub, v: Uint8Array.from(b.subarray(from, from + n)) };
      }
      case "objectId": { const from = take(12, end); return { t, v: b.toString("hex", from, from + 12) }; }
      case "bool": { const n = b[take(1, end)]!; if (n > 1) throw broken("a true or false is neither"); return { t, v: n === 1 }; }
      case "date": case "long": return { t, v: String(b.readBigInt64LE(take(8, end))) };
      case "null": case "undefined": case "minKey": case "maxKey": return { t };
      case "regex": { const v = proper(cstring(end)); return { t, v, flags: proper(cstring(end)) }; }
      case "pointer": { const ns = proper(string(end)), from = take(12, end); return { t, ns, id: b.toString("hex", from, from + 12) }; }
      case "scoped": {
        const from = at, stop = from + int(end);
        if (stop > end) throw broken("its length is wrong");
        const v = proper(string(stop)), scope = fields(stop, depth + 1);
        if (at !== stop) throw broken("its length is wrong");
        return { t, v, scope };
      }
      case "int": return { t, v: int(end) };
      case "timestamp": { const from = take(8, end); return { t, i: b.readUInt32LE(from), s: b.readUInt32LE(from + 4) }; }
      case "decimal": { const from = take(16, end); return { t, v: Uint8Array.from(b.subarray(from, from + 16)) }; }
      default: throw broken(`it has a type that OwlShell does not know (${type})`);
    }
  };
  const doc = fields(b.length, 0);
  if (at !== b.length) throw broken("there is something after its end");
  return doc;
}

export function writeDoc(doc: Field[]): Uint8Array {
  const i32 = (n: number): Buffer => { const x = Buffer.alloc(4); x.writeInt32LE(n); return x; };
  const i64 = (v: string): Buffer => { const x = Buffer.alloc(8); x.writeBigInt64LE(BigInt(v)); return x; };
  const id = (hex: string): Buffer => { if (!/^[0-9a-f]{24}$/i.test(hex)) throw new Error("An ObjectId has 24 digits, 0 to 9 and a to f."); return Buffer.from(hex, "hex"); };
  const cstring = (v: string, raw?: Uint8Array): Buffer => { const x = Buffer.from(raw ?? Buffer.from(v)); if (x.includes(0)) throw new Error("A name cannot have a zero character in it."); return Buffer.concat([x, Buffer.alloc(1)]); };
  const string = (v: string, raw?: Uint8Array): Buffer => { const x = Buffer.from(raw ?? Buffer.from(v)); return Buffer.concat([i32(x.length + 1), x, Buffer.alloc(1)]); };
  const fields = (all: Field[], depth: number): Buffer => {
    if (depth > DEEPEST) throw new Error("That is nested too deep.");
    const parts = all.flatMap(f => [Buffer.from([CODES[f.value.t]]), cstring(f.name, f.raw), value(f.value, depth)]);
    return Buffer.concat([i32(parts.reduce((n, p) => n + p.length, 5)), ...parts, Buffer.alloc(1)]);
  };
  const value = (x: Bson, depth: number): Buffer => {
    switch (x.t) {
      case "double": { if (x.bits) return Buffer.from(x.bits, "hex"); const d = Buffer.alloc(8); d.writeDoubleLE(x.v); return d; }
      case "string": case "symbol": case "code": return string(x.v, x.raw);
      case "object": return fields(x.v, depth + 1);
      case "array": return fields(x.v.map((value, i) => ({ name: x.names?.[i] ?? String(i), value })), depth + 1);
      case "binary": return Buffer.concat([i32(x.v.length + (x.sub === 2 ? 4 : 0)), Buffer.from([x.sub]), ...(x.sub === 2 ? [i32(x.v.length)] : []), x.v]);
      case "objectId": return id(x.v);
      case "bool": return Buffer.from([x.v ? 1 : 0]);
      case "date": case "long": return i64(x.v);
      case "null": case "undefined": case "minKey": case "maxKey": return Buffer.alloc(0);
      case "regex": return Buffer.concat([cstring(x.v), cstring(x.flags)]);
      case "pointer": return Buffer.concat([string(x.ns), id(x.id)]);
      case "scoped": { const all = Buffer.concat([string(x.v), fields(x.scope, depth + 1)]); return Buffer.concat([i32(all.length + 4), all]); }
      case "int": return i32(x.v);
      case "timestamp": { const d = Buffer.alloc(8); d.writeUInt32LE(x.i); d.writeUInt32LE(x.s, 4); return d; }
      case "decimal": return Buffer.from(x.v);
    }
  };
  return fields(doc, 0);
}
