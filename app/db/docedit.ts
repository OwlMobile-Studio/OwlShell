// Changing a document: what an edit makes of it, what has to be sent for that, and
// whether somebody else was there. All of it is about bytes and pure. What asks the
// server is in docsave.ts.
import { createHash, randomBytes } from "node:crypto";
import { BSON, type Document } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "./bson.ts";
import { mapOf } from "./mongofind.ts";
import { readValue } from "./mongosh.ts";
import type { DocOp } from "../types/db.ts";

// By name, and in a list by place. Never as one text, since a name can have a dot.
export type Path = string[];
type Mark = "new" | "ch" | "gone" | "in";
export type Marked = Bson & { mark?: Mark; old?: Bson };
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;
const bytesOf = (v: Bson | undefined): Uint8Array => writeDoc(v ? [{ name: "v", value: v }] : []);
export const equal = (a: Bson | undefined, b: Bson | undefined): boolean => a === b || same(bytesOf(a), bytesOf(b));

export const pack = (d: Field[]): string => Buffer.from(writeDoc(d)).toString("base64");
export const unpack = (s: unknown): Field[] => { if (typeof s !== "string") throw new Error("That is not a document."); return readDoc(Buffer.from(s, "base64")); };
export const idOf = (d: Field[]): Bson => { const f = d.find(x => x.name === "_id"); if (!f) throw new Error("This document has no _id, so it cannot be changed."); return f.value; };

// What a document is told by, in the window.
export const keyOf = (d: Field[]): string => createHash("sha256").update(writeDoc([{ name: "_id", value: idOf(d) }])).digest("base64");

// MongoDB can hold a name twice, and nobody could say which one is meant.
export function twice(x: Bson): string | null {
  if (x.t === "array") { for (const v of x.v) { const n = twice(v); if (n !== null) return n; } return null; }
  if (x.t !== "object") return null;
  const seen = new Set<string>();
  for (const f of x.v) { if (seen.has(f.name)) return f.name; seen.add(f.name); const n = twice(f.value); if (n !== null) return n; }
  return null;
}

// ---- walking in it ---------------------------------------------------------------
const place = (x: Bson & { t: "array" }, step: string): number => (/^(0|[1-9]\d*)$/.test(step) && Number(step) < x.v.length ? Number(step) : -1);
export function at(d: Field[], path: Path): Bson | undefined {
  let x: Bson | undefined = { t: "object", v: d };
  for (const s of path) x = x?.t === "object" ? x.v.find(f => f.name === s)?.value : x?.t === "array" && !x.names ? x.v[place(x, s)] : undefined;
  return x;
}
// A copy with that value there, or without one. A field that is new goes to the end.
export function put(d: Field[], path: Path, value: Bson | undefined, before?: string[]): Field[] {
  const go = (x: Bson, i: number): Bson => {
    const step = path[i]!, last = i === path.length - 1;
    if (x.t === "object") {
      const n = x.v.findIndex(f => f.name === step);
      if (n < 0) {
        if (!last || !value) throw new Error("That field is not there any more.");
        // Where it was, if it comes back.
        const after = before?.slice(0, before.indexOf(step)).findLast(b => (x.v as Field[]).some(f => f.name === b)), to = !before?.includes(step) ? x.v.length : after === undefined ? 0 : x.v.findIndex(f => f.name === after) + 1;
        return { t: "object", v: [...x.v.slice(0, to), { name: step, value }, ...x.v.slice(to)] };
      }
      if (last && !value) return { t: "object", v: x.v.filter((_, k) => k !== n) };
      return { t: "object", v: x.v.map((f, k) => (k === n ? { ...f, value: last ? value! : go(f.value, i + 1) } : f)) };
    }
    if (x.t === "array") {
      if (x.names) throw new Error("The items of this list have names instead of places, so it is not changed here.");
      const n = place(x, step), end = last && !!value && step === String(x.v.length);
      if (n < 0 && !end) throw new Error("That item is not there any more.");
      const v = end ? [...x.v, value!] : last && !value ? x.v.filter((_, k) => k !== n) : x.v.map((y, k) => (k === n ? (last ? value! : go(y, i + 1)) : y));
      return { t: "array", v };
    }
    throw new Error("That field is not there any more.");
  };
  const r = go({ t: "object", v: d }, 0);
  return r.t === "object" ? r.v : d;
}

// ---- what you typed ----------------------------------------------------------------
const WORD: Record<string, string> = { long: "NumberLong", double: "Double", decimal: "NumberDecimal", date: "ISODate", objectId: "ObjectId", int: "NumberInt" };
export function valueOf(type: unknown, text: unknown): Bson {
  if (typeof type !== "string" || typeof text !== "string") throw new Error("That is not a value.");
  if (type === "string") return { t: "string", v: text };
  if (type === "null") return { t: "null" };
  const s = text.trim();
  if (type === "bool") { if (!/^(true|false)$/i.test(s)) throw new Error("Write true or false."); return { t: "bool", v: s.toLowerCase() === "true" }; }
  const word = WORD[type];
  if (!word) throw new Error("A value of this type is changed as JSON.");
  if (!s) throw new Error("There is no value.");
  if (/^(int|long|double|decimal)$/.test(type) && !/^[-+]?(\d+\.?\d*(e[-+]?\d+)?|\.\d+(e[-+]?\d+)?|infinity|nan)$/i.test(s)) throw new Error("That is not a number.");
  const x = readValue(`${word}(${JSON.stringify(s)})`);
  if (x.t === "double" && !Number.isFinite(x.v) && !/^[-+]?(infinity|nan)$/i.test(s)) throw new Error("This number is too big.");
  return x;
}
export const newId = (): Bson => ({ t: "objectId", v: Math.floor(Date.now() / 1000).toString(16).padStart(8, "0") + randomBytes(8).toString("hex") });
export function change(was: Field[] | null, now: Field[] | null, op: DocOp): Field[] {
  let out: Field[];
  if (op.do === "json") {
    const x = readValue(op.text);
    if (x.t !== "object") throw new Error("A document begins with { and ends with }.");
    out = x.v;
    const id = out.find(f => f.name === "_id");
    if (was) {
      if (!id) out = [{ name: "_id", value: idOf(was) }, ...out];
      else if (!equal(id.value, idOf(was))) throw new Error("The _id cannot change. For another one, add a copy and delete this document.");
    } else if (!id) out = [{ name: "_id", value: newId() }, ...out];
    if (id?.value.t === "array" || id?.value.t === "undefined" || id?.value.t === "regex") throw new Error("An _id cannot be a list or a pattern.");
  } else {
    const path = op.path, doc = now;
    if (!doc || !Array.isArray(path) || !path.length || !path.every(p => typeof p === "string")) throw new Error("There is nothing to change there.");
    if (path[0] === "_id") throw new Error("The _id cannot change. For another one, add a copy and delete this document.");
    const orig = was ? at(was, path) : undefined, up = was && path.length > 1 ? at(was, path.slice(0, -1)) : undefined, names = path.length === 1 ? was : up?.t === "object" ? up.v : null;
    out = op.do === "set" ? put(doc, path, valueOf(op.type, op.text)) : op.do === "remove" ? put(doc, path, undefined) : at(doc, path) || orig ? put(doc, path, orig, names?.map(f => f.name)) : doc;
  }
  const n = twice({ t: "object", v: out });
  if (n !== null) throw new Error(`This document has the field ${n} twice, so OwlShell does not change it.`);
  if (writeDoc(out).length > 16 * 1024 * 1024) throw new Error("A document cannot be larger than 16 MB.");
  return out;
}

// ---- what is different -------------------------------------------------------------
export interface Diff { path: Path; to: Bson | undefined }                    // undefined: it goes
export function diff(was: Field[], now: Field[]): Diff[] {
  const out: Diff[] = [];
  const walk = (a: Bson, b: Bson, path: Path): void => {
    if (equal(a, b)) return;
    if (a.t === "object" && b.t === "object") {
      for (const f of a.v) { const y = b.v.find(x => x.name === f.name); if (y) walk(f.value, y.value, [...path, f.name]); else out.push({ path: [...path, f.name], to: undefined }); }
      for (const f of b.v) if (!a.v.some(x => x.name === f.name)) out.push({ path: [...path, f.name], to: f.value });
      return;
    }
    if (a.t === "array" && b.t === "array" && a.v.length === b.v.length && !a.names && !b.names) { a.v.forEach((x, i) => walk(x, b.v[i]!, [...path, String(i)])); return; }
    out.push({ path, to: b });
  };
  walk({ t: "object", v: was }, { t: "object", v: now }, []);
  return out;
}
const apply = (d: Field[], all: Diff[]): Field[] => all.reduce((x, c) => put(x, c.path, c.to), d);
// Both, with what is different said of each value. A field that goes is still in it.
export function merged(was: Field[] | null, now: Field[]): Marked {
  const walk = (a: Bson, b: Bson): Marked => {
    if (equal(a, b)) return b;
    if (a.t === "object" && b.t === "object") {
      const v: Field[] = b.v.map(f => { const o = a.v.find(x => x.name === f.name); return { ...f, value: o ? walk(o.value, f.value) : { ...f.value, mark: "new" } as Marked }; });
      a.v.forEach((f, i) => { if (b.v.some(x => x.name === f.name)) return; const prev = a.v.slice(0, i).findLast(p => v.some(x => x.name === p.name)); v.splice(prev ? v.findIndex(x => x.name === prev.name) + 1 : 0, 0, { ...f, value: { ...f.value, mark: "gone" } as Marked }); });
      return { t: "object", v, mark: "in" };
    }
    if (a.t === "array" && b.t === "array") return { ...b, v: b.v.map((x, i) => (a.v[i] ? walk(a.v[i], x) : { ...x, mark: "new" } as Marked)), mark: "in" };
    return { ...b, mark: "ch", old: a };
  };
  return walk({ t: "object", v: was || now }, { t: "object", v: now });
}

// ---- what has to be sent -------------------------------------------------------------
export type Plan = { set: Field[]; unset: string[]; guards: Path[] } | { whole: Field[] };
const plainName = (s: string): boolean => !!s && !s.includes(".") && !s.startsWith("$");
// Only what changed, by its name. The whole document where a name cannot be said that
// way, or where the fields would not end in the order you gave them.
export function planOf(was: Field[], now: Field[]): Plan {
  const all = diff(was, now), whole = { whole: now };
  if (!all.length || all.some(c => !c.path.every(plainName))) return whole;
  // Of several new fields in one place the server chooses the order.
  const fresh = new Set<string>();
  for (const c of all) if (c.to && !at(was, c.path)) { const up = JSON.stringify(c.path.slice(0, -1)); if (fresh.has(up)) return whole; fresh.add(up); }
  if (!same(writeDoc(apply(was, all)), writeDoc(now))) return whole;
  // An item is known by its place, so with one of them the whole list has to be as it was.
  const guards = new Map<string, Path>();
  for (const c of all) {
    const list = c.path.findIndex((_, i) => at(was, c.path.slice(0, i))?.t === "array"), path = list < 0 ? c.path : c.path.slice(0, list);
    guards.set(JSON.stringify(path), path);
  }
  return { set: all.flatMap(c => (c.to ? [{ name: c.path.join("."), value: c.to }] : [])), unset: all.flatMap(c => (c.to ? [] : [c.path.join(".")])), guards: [...guards.values()] };
}
// What of it is not as it was, by name. Nothing when it can be saved.
export function clashOf(was: Field[], now: Field[] | null, there: Field[]): Path[] {
  const p = now && planOf(was, now);
  if (!p || "whole" in p) return diff(was, there).map(d => d.path).concat(same(writeDoc(was), writeDoc(there)) || diff(was, there).length ? [] : [[]]);
  return p.guards.filter(g => !equal(at(was, g), at(there, g)));
}
// Your changes once more, on what is there now.
export function rebase(was: Field[], now: Field[], there: Field[]): Field[] {
  let out = there;
  for (const c of diff(was, now)) {
    // Something on the way there went. Then the nearest that you changed comes back whole.
    for (let n = c.path.length; n > 0; n--) {
      const path = c.path.slice(0, n);
      if (c.to === undefined && !at(out, path)) break;
      try { out = put(out, path, n === c.path.length ? c.to : at(now, path)); break; } catch { /* one step up */ }
    }
  }
  return out;
}

// The driver makes the bytes, so they are made here first and compared. A value that
// it would write in another way is never sent.
export function sendable(all: Field[]): Document {
  const m = mapOf(all);
  if (!same(BSON.serialize(m as unknown as Document), writeDoc(all))) throw new Error("There is a value in it that OwlShell cannot send without changing it, so it does not save this.");
  return m as unknown as Document;
}
