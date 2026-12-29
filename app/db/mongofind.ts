// What you typed, made into what the driver is given. Main makes every command
// itself: the window only sends the text of a filter, fields and a sort.
import { BSONRegExp, BSONSymbol, Binary, Code, Decimal128, Double, Int32, Long, MaxKey, MinKey, ObjectId, Timestamp } from "mongodb";
import type { Bson, Field } from "./bson.ts";
import { readValue, Unread, writeValue } from "./mongosh.ts";
import { SIZES } from "./rules.ts";
import type { DocNode, DocPlan, DocQuery } from "../types/db.ts";

export type Sent = Map<string, unknown>;
export interface Find { filter: Field[]; fields: Field[]; sort: Field[]; page: number; size: number; skip: number; limit: number | null; way: 1 | -1 | 0 }     // way: of _id, where nothing else is sorted by
// A mistake in what you typed, and in which of the three.
export class Mistyped extends Error {
  part: "filter" | "fields" | "sort" | "sql" | "step" | "keys" | "partial" | "rules";
  at: number;
  step: number | undefined;
  constructor(part: Mistyped["part"], message: string, at: number, step?: number) { super(message); this.part = part; this.at = at; this.step = step; }
}
// They run JavaScript on the server.
const CODE = new Set(["$where", "$function", "$accumulator"]);

// Never a plain object: that would put names like "10" first.
export function toSend(x: Bson): unknown {
  switch (x.t) {
    case "object": return mapOf(x.v);
    case "array": return x.v.map(toSend);
    case "double": return new Double(x.v);
    case "int": return new Int32(x.v);
    case "long": return Long.fromString(x.v);
    case "decimal": return new Decimal128(x.v);
    case "string": case "bool": return x.v;
    case "null": return null;
    case "objectId": return new ObjectId(x.v);
    case "binary": return new Binary(x.v, x.sub);
    case "date": { const d = new Date(Number(x.v)); if (Number.isNaN(d.getTime())) throw new Error("That date is too far away."); return d; }
    case "regex": return new BSONRegExp(x.v, x.flags);
    case "timestamp": return new Timestamp({ t: x.s, i: x.i });
    case "minKey": return new MinKey();
    case "maxKey": return new MaxKey();
    case "symbol": return new BSONSymbol(x.v);
    case "code": return new Code(x.v);
    case "scoped": case "pointer": case "undefined": throw new Error(`A value like ${writeValue(x)} cannot be asked for.`);
  }
}
export const mapOf = (all: Field[]): Sent => new Map(all.map(f => [f.name, toSend(f.value)]));

export function noCode(x: Bson): void {
  if (x.t === "array") x.v.forEach(noCode);
  if (x.t !== "object") return;
  for (const f of x.v) {
    if (CODE.has(f.name)) throw new Error(`${f.name} runs code on the server, so OwlShell does not send it. $expr can do most of what it does.`);
    noCode(f.value);
  }
}
export function part(name: Mistyped["part"], text: unknown): Field[] {
  if (typeof text !== "string" || text.length > 1e6) throw new Mistyped(name, "That is too long.", 0);
  if (!text.trim()) return [];
  try {
    const x = readValue(text);
    if (x.t !== "object") throw new Unread("This begins with { and ends with }.", 0);
    noCode(x);
    toSend(x);                       // says now what cannot be sent
    return x.v;
  } catch (err) { throw new Mistyped(name, err instanceof Error ? err.message : String(err), err instanceof Unread ? err.at : 0); }
}
// `ordered`: whether _id says which of two comes first. Not in a view, which can
// have one twice, nor in a time series, where sorting by it reads everything.
export function readQuery(q: DocQuery, ordered: boolean): Find {
  if (!SIZES.some(n => n === q.size)) throw new Error("That is not a size a page can have.");
  if (!Number.isSafeInteger(q.page) || q.page < 0) throw new Error("That is not a page.");
  const skip = q.skip ?? 0, limit = q.limit ?? null;
  if (!Number.isSafeInteger(skip) || skip < 0 || (limit !== null && (!Number.isSafeInteger(limit) || limit < 1))) throw new Error("That is not how many to show.");
  const filter = part("filter", q.filter), fields = part("fields", q.fields), sort = part("sort", q.sort);
  for (const f of sort) if (!(f.value.t === "object" || ((f.value.t === "int" || f.value.t === "double") && Math.abs(f.value.v) === 1))) throw new Mistyped("sort", `Write 1 or -1 after ${f.name}.`, 0);
  const own = sort[0], one = own?.value.t === "int" || own?.value.t === "double" ? own.value.v : 0;
  // With another value under its name, the last one of a page does not say where the next begins.
  const id = fields.find(f => f.name === "_id")?.value, kept = !id || id.t === "int" || id.t === "bool";
  const way = !ordered || !kept ? 0 : !sort.length ? 1 : own!.name === "_id" ? (one === -1 ? -1 : one === 1 ? 1 : 0) : 0;
  if (ordered && !sort.some(f => f.name === "_id")) sort.push({ name: "_id", value: { t: "int", v: 1 } });
  return { filter, fields, sort, page: q.page, size: q.size, skip, limit, way };
}
// The ones after that one. Not { _id: { $gt: … } }: that finds only an _id of the same type.
export const beyond = (f: Find, last: Bson): Sent => {
  const more = new Map([["$expr", new Map([[f.way < 0 ? "$lt" : "$gt", ["$_id", new Map([["$literal", toSend(last)]])]]])]]);
  return f.filter.length ? new Map([["$and", [mapOf(f.filter), more]]]) : more;
};
// How many this page can have, with so many before it.
export const roomOf = (f: Find, before: number): number => Math.max(0, f.limit === null ? f.size : Math.min(f.size, f.limit - before));
export function asMongosh(collection: string, f: Find): string {
  const w = (all: Field[]): string => writeValue({ t: "object", v: all }), skip = f.skip + f.page * f.size;
  return `db.getCollection(${JSON.stringify(collection)}).find(${f.filter.length || f.fields.length ? w(f.filter) : ""}${f.fields.length ? `, ${w(f.fields)}` : ""})`
    + `${f.sort.length ? `.sort(${w(f.sort)})` : ""}${skip ? `.skip(${skip})` : ""}.limit(${roomOf(f, f.page * f.size)})`;
}

// How the server goes about it. A filter without an index still goes along the one
// of _id, from its one end to its other: only bounds say that an index helps.
export function planOf(explained: unknown, f: Find): DocPlan {
  const found = { index: null as string | null, whole: false, sorts: false };
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>, stage = String(o.stage || "");
    if (stage === "SORT" || o.$sort) found.sorts = true;
    if (/^(COLLSCAN|CLUSTERED_IXSCAN)$/.test(stage)) found.whole = !(stage === "CLUSTERED_IXSCAN" && (o.minRecord !== undefined || o.maxRecord !== undefined));
    if (/^(IDHACK|EXPRESS_\w+)$/.test(stage)) found.index = String(o.indexName || "_id_");
    if (typeof o.indexName === "string" && o.indexBounds && typeof o.indexBounds === "object") {
      const free = Object.values(o.indexBounds).flat().every(b => /^\[(MinKey, MaxKey|MaxKey, MinKey)\]$/.test(String(b)));
      if (free) found.whole = true; else found.index = o.indexName;
    }
    if (/^(TEXT|TEXT_MATCH|GEO_NEAR_\w+)$/.test(stage) && typeof o.indexName === "string") found.index = o.indexName;
    for (const [n, v] of Object.entries(o)) if (n !== "rejectedPlans" && n !== "indexBounds") walk(v);
  };
  const plans = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(plans);
    if (!x || typeof x !== "object") return;
    for (const [n, v] of Object.entries(x)) if (n === "winningPlan" || n === "$sort") walk(n === "$sort" ? { $sort: v } : v); else if (n !== "command" && n !== "rejectedPlans") plans(v);
  };
  plans(explained);
  // Without a filter it stops once the page is full, unless all have to be sorted first.
  return { index: found.index, all: !found.index && (f.filter.length > 0 || found.sorts), sorts: found.sorts };
}

// ---- what the window gets of a document ----------------------------------------
export const LONG = 500, ITEMS = 50, NODES = 1500;
// As much as fits. The rest is asked for when it is opened.
export function shownOf(x: Bson & { mark?: DocNode["mark"]; old?: Bson }, room = { left: NODES }, long = LONG, items = ITEMS, from = 0): DocNode {
  const n = nodeOf(x, room, long, items, from);
  return x.mark ? { ...n, mark: x.mark, ...(x.old ? { was: cutAt(writeValue(x.old), 200) } : {}) } : n;
}
function nodeOf(x: Bson, room: { left: number }, long: number, items: number, from: number): DocNode {
  room.left--;
  if (x.t === "object" || x.t === "array") {
    const names = x.t === "object" ? x.v.map(f => f.name) : x.v.map((_, i) => x.names?.[i] ?? String(i)), values = x.t === "object" ? x.v.map(f => f.value) : x.v, kids: DocNode["kids"] = [];
    for (let i = from; i < values.length && i < from + (x.t === "array" ? items : Math.max(items, 200)) && room.left > 0; i++) kids.push({ name: names[i]!, value: shownOf(values[i]!, room, long, items) });
    return { t: x.t, text: "", size: values.length, kids };
  }
  if (x.t === "binary" && x.v.length > 64) return { t: x.t, text: writeValue({ ...x, v: x.v.subarray(0, 48) }), size: x.v.length, cut: true };
  const text = x.t === "string" ? x.v : writeValue(x);
  return text.length > long ? { t: x.t, text: cutAt(text, long), size: text.length, cut: true } : { t: x.t, text };
}
// Not between the two halves of a character.
const cutAt = (s: string, n: number): string => s.slice(0, /[\ud800-\udbff]/.test(s[n - 1]!) ? n - 1 : n);
export function valueAt(doc: Field[], path: unknown): Bson {
  let x: Bson | undefined = { t: "object", v: doc };
  for (const i of Array.isArray(path) ? path as unknown[] : []) x = typeof i !== "number" ? undefined : x?.t === "object" ? x.v[i]?.value : x?.t === "array" ? x.v[i] : undefined;
  if (!x) throw new Error("That value is not on screen any more.");
  return x;
}
