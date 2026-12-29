// What you type for MongoDB, as mongosh has it: { price: { $gt: 50 } },
// ObjectId("…"), /x/i. It is only ever read, and never run. And the other way:
// a value written so that nobody can mistake its type.
import { Decimal128 } from "mongodb";
import { DEEPEST, type Bson, type Field } from "./bson.ts";

// `at`: the character it is about, counted from 0.
export class Unread extends Error {
  at: number;
  constructor(message: string, at: number) { super(message); this.at = at; }
}
const INT = 2 ** 31, LONG = 2n ** 63n;
const NAME = /^[A-Za-z_$][\w$]*$/;
const WORDS = "ObjectId, ISODate, NumberInt, NumberLong, NumberDecimal, Double, UUID, BinData, Timestamp, MinKey, MaxKey, BSONRegExp, BSONSymbol, Code or DBPointer";

// ---- writing -----------------------------------------------------------------
const quote = (s: string): string => JSON.stringify(s).replace(/[\u2028\u2029\u007f-\u009f]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const key = (name: string): string => (name === "__proto__" ? '["__proto__"]' : NAME.test(name) ? name : quote(name));
const base64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
// Between slashes only when it comes back the same. A slash or a line of its own would not.
const slashes = (v: string, flags: string): boolean => /^(?:[^\\/\n\r\u2028\u2029]|\\[^\n\r\u2028\u2029])+$/.test(v) && !v.startsWith("*") && /^i?m?s?$/.test(flags);

function written(x: Bson, deep: string | null): string {
  const inner = deep === null ? null : `${deep}  `;
  const list = (open: string, parts: string[], close: string, gap: string): string => (!parts.length ? open + close
    : inner === null ? `${open}${gap}${parts.join(", ")}${gap}${close}` : `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${deep}${close}`);
  const doc = (all: Field[]): string => list("{", all.map(f => `${key(f.name)}: ${written(f.value, inner)}`), "}", " ");
  switch (x.t) {
    case "double": return !Number.isFinite(x.v) || !Number.isInteger(x.v) ? String(x.v) : `Double(${Object.is(x.v, -0) ? "-0" : x.v})`;
    case "string": return quote(x.v);
    case "symbol": return `BSONSymbol(${quote(x.v)})`;
    case "code": return `Code(${quote(x.v)})`;
    case "scoped": return `Code(${quote(x.v)}, ${doc(x.scope)})`;
    case "object": return doc(x.v);
    case "array": return list("[", x.v.map(v => written(v, inner)), "]", "");
    case "binary": { const h = Buffer.from(x.v).toString("hex"); return x.sub === 4 && x.v.length === 16 ? `UUID("${h.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")}")` : `BinData(${x.sub}, "${base64(x.v)}")`; }
    case "objectId": return `ObjectId("${x.v}")`;
    case "bool": return String(x.v);
    case "date": { const d = new Date(Number(x.v)); return Number.isNaN(d.getTime()) ? `ISODate(NumberLong("${x.v}"))` : `ISODate("${d.toISOString()}")`; }
    case "long": return `NumberLong("${x.v}")`;
    case "decimal": return `NumberDecimal("${new Decimal128(x.v).toString()}")`;
    case "int": return String(x.v);
    case "null": case "undefined": return x.t;
    case "minKey": return "MinKey()";
    case "maxKey": return "MaxKey()";
    case "regex": return slashes(x.v, x.flags) ? `/${x.v}/${x.flags}` : `BSONRegExp(${quote(x.v)}, ${quote(x.flags)})`;
    case "pointer": return `DBPointer(${quote(x.ns)}, ObjectId("${x.id}"))`;
    case "timestamp": return `Timestamp({ t: ${x.s}, i: ${x.i} })`;
  }
}
// On one line, or with a line for each field.
export const writeValue = (x: Bson, lines = false): string => written(x, lines ? "" : null);

// ---- reading -----------------------------------------------------------------
export const readValue = (text: string): Bson => reader(text).whole();

// db.users.find({ … }).sort({ … }), taken apart. Each argument is where it stands in
// the text, and was read, so that it is one value.
export interface Call { name: string; at: number; args: { from: number; to: number }[] }
export const readCommand = (text: string): { collection: string; calls: Call[] } => reader(text).command();

function reader(text: string) {
  let at = 0;
  const no = (message: string, where = at): never => { throw new Unread(message, Math.min(where, text.length)); };
  const space = (): void => {
    for (;;) {
      const m = /^(?:[\s\ufeff]+|\/\/[^\n]*)/.exec(text.slice(at, at + 4096));
      if (m) { at += m[0].length; continue; }
      if (!text.startsWith("/*", at)) return;
      const end = text.indexOf("*/", at + 2);
      if (end < 0) no("This comment does not end.");
      at = end + 2;
    }
  };
  const next = (c: string): boolean => { space(); if (text[at] !== c) return false; at++; return true; };
  const want = (c: string, after: string): void => { if (!next(c)) no(at >= text.length ? `It ends too early: there is no ${c} ${after}.` : `There should be a ${c} ${after}.`); };
  const match = (re: RegExp): string | null => { re.lastIndex = at; const m = re.exec(text); if (!m) return null; at += m[0].length; return m[0]; };

  const string = (): string => {
    const from = at, q = text[at++]!;
    let out = "";
    for (;;) {
      const c = text[at++];
      if (c === undefined || c === "\n" || c === "\r") return no("This text does not end.", from);
      if (c === q) return out;
      if (c !== "\\") { out += c; continue; }
      const e = text[at++] ?? "";
      if (e === "u" || e === "x") {
        const hex = match(e === "x" ? /[0-9a-f]{2}/iy : /\{[0-9a-f]{1,6}\}|[0-9a-f]{4}/iy), n = parseInt((hex || "").replace(/[{}]/g, ""), 16);
        if (hex === null || n > 0x10ffff) return no(`After \\${e} comes the number of a character.`, at);
        out += hex.startsWith("{") ? String.fromCodePoint(n) : String.fromCharCode(n);
      } else if (/[1-9]/.test(e) || (e === "0" && /\d/.test(text[at] || ""))) return no("A number after \\ is not used. Write \\u and four digits.", at - 2);
      else if (e === "\r") { if (text[at] === "\n") at++; }
      else if (e !== "\n") out += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" }[e] ?? e;
    }
  };
  const isQuote = (): boolean => text[at] === '"' || text[at] === "'";

  const number = (): Bson | null => {
    const from = at, s = match(/[-+]?(?:Infinity|NaN|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy);
    if (s === null) return null;
    if (/[\w$]/.test(text[at] || "")) return no("This is not a number.", from);
    if (/^[-+]?0\d/.test(s)) return no("A number does not begin with 0 here.", from);
    if (/[in]/i.test(s) && !/^[-+]?(Infinity|NaN)$/.test(s)) return no("This is not a number.", from);
    const v = Number(s);
    if (!/^[-+]?\d+$/.test(s)) return Number.isFinite(v) || /[in]/i.test(s) ? { t: "double", v } : no("This number is too big.", from);
    if (Object.is(v, -0)) return { t: "double", v };
    if (v >= -INT && v < INT) return { t: "int", v };
    // mongosh would round it and say nothing.
    return Number.isSafeInteger(v) ? { t: "double", v } : no(`This number would be rounded. Write NumberLong("${s.replace("+", "")}").`, from);
  };
  const regex = (): Bson => {
    const from = at, m = match(/\/(?:[^\\/[\n\r]|\\[^\n\r]|\[(?:[^\]\\\n\r]|\\[^\n\r])*\])+\/[a-z]*/iy);
    if (m === null) return no("This pattern does not end.", from);
    const end = m.lastIndexOf("/"), flags = m.slice(end + 1);
    if (!/^[ims]*$/.test(flags) || new Set(flags).size !== flags.length) return no("After a pattern come only the letters i, m and s, each once.", from + end + 1);
    return { t: "regex", v: m.slice(1, end), flags: [...flags].sort().join("") };
  };

  const whole = (x: Bson | undefined, low: bigint, high: bigint, what: string, where: number): bigint => {
    const s = x?.t === "string" ? x.v.trim() : x?.t === "int" || (x?.t === "double" && Number.isSafeInteger(x.v)) ? String(x.v) : x?.t === "long" ? x.v : "";
    if (!/^[-+]?\d+$/.test(s)) return no(`${what} takes a whole number.`, where);
    const n = BigInt(s.replace("+", ""));
    return n < low || n > high ? no(`That number does not fit in ${what}.`, where) : n;
  };
  const date = (x: Bson | undefined, where: number): Bson => {
    if (!x) return no("Write which date.", where);          // now would be another one each time
    if (x.t === "string") {
      const m = /^([+-]\d{6}|\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3})\d*)?)?\s*(Z|[+-]\d\d:?\d\d)?)?$/i.exec(x.v.trim());
      if (!m) return no("Write a date as 2026-01-31 or 2026-01-31T10:00:00Z.", where);
      const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map(i => Number(m[i] || 0)) as [number, number, number, number, number, number];
      const day = new Date(0); day.setUTCFullYear(y, mo - 1, d); day.setUTCHours(h, mi, s, Number((m[7] || "").padEnd(3, "0")));
      const z = /([+-])(\d\d):?(\d\d)/.exec(m[8] || "");
      if (day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || s > 59 || Number.isNaN(day.getTime()) || (z && (Number(z[2]) > 23 || Number(z[3]) > 59))) return no("There is no such date.", where);
      return { t: "date", v: String(day.getTime() - (z ? Number(`${z[1]}1`) * (Number(z[2]) * 60 + Number(z[3])) * 60000 : 0)) };
    }
    return { t: "date", v: String(whole(x, -LONG, LONG - 1n, "ISODate", where)) };
  };
  const made = (word: string, a: Bson[], start: number, where: number): Bson => {
    const few = (n: number, m = n): void => { if (a.length < n || a.length > m) no(`${word} takes ${m === 0 ? "nothing" : n === m ? (n === 1 ? "one value" : `${n} values`) : `${n} or ${m} values`} here.`, where); };
    const str = (i: number): string => { const x = a[i]; return x?.t === "string" ? x.v : no(`${word} takes a text in quotes here.`, where); };
    switch (word) {
      case "ObjectId": few(1); return /^[0-9a-f]{24}$/i.test(str(0)) ? { t: "objectId", v: str(0).toLowerCase() } : no("An ObjectId has 24 digits, 0 to 9 and a to f.", where);
      case "ISODate": case "Date": few(0, 1); return date(a[0], where);
      case "NumberInt": case "Int32": few(1); return { t: "int", v: Number(whole(a[0], BigInt(-INT), BigInt(INT - 1), word, where)) };
      case "NumberLong": case "Long": few(1); return { t: "long", v: String(whole(a[0], -LONG, LONG - 1n, word, where)) };
      case "Double": {
        few(1);
        const x = a[0]!, s = x.t === "string" ? x.v.trim() : "";
        if (x.t === "int" || x.t === "double") return { t: "double", v: x.v };
        return s && (!Number.isNaN(Number(s)) || s === "NaN") ? { t: "double", v: Number(s) } : no("Double takes a number.", where);
      }
      case "NumberDecimal": case "Decimal128": {
        few(1);
        const s = a[0]!.t === "int" ? String(a[0]!.v) : str(0);
        try { return { t: "decimal", v: Uint8Array.from(Decimal128.fromString(s).bytes) }; } catch { return no("That does not fit in a Decimal, which has 34 digits.", where); }
      }
      case "UUID": { few(1); const h = str(0).replace(/-/g, ""); return /^[0-9a-f]{32}$/i.test(h) ? { t: "binary", sub: 4, v: Uint8Array.from(Buffer.from(h, "hex")) } : no("A UUID has 32 digits, 0 to 9 and a to f.", where); }
      case "BinData": {
        few(2);
        const v = str(1);
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v)) return no("The bytes in BinData are written in Base64.", where);
        return { t: "binary", sub: Number(whole(a[0], 0n, 255n, "the kind of BinData", where)), v: Uint8Array.from(Buffer.from(v, "base64")) };
      }
      case "Timestamp": {
        few(1, 2);
        const o = a[0], of = (n: string): Bson | undefined => (o?.t === "object" ? o.v.find(f => f.name === n)?.value : undefined), two = a.length === 2;
        if (!two && (o?.t !== "object" || o.v.length !== 2)) return no("Write Timestamp({ t: seconds, i: number }).", where);
        const part = (x: Bson | undefined): number => Number(whole(x, 0n, 2n ** 32n - 1n, "Timestamp", where));
        return { t: "timestamp", s: part(two ? a[0] : of("t")), i: part(two ? a[1] : of("i")) };
      }
      case "MinKey": few(0); return { t: "minKey" };
      case "MaxKey": few(0); return { t: "maxKey" };
      case "BSONRegExp": case "RegExp": {
        few(1, 2);
        const flags = a.length === 2 ? str(1) : "";
        if (!/^[ilmsux]*$/.test(flags) || new Set(flags).size !== flags.length || (str(0) + flags).includes("\0")) return no("The letters after a pattern are i, l, m, s, u and x, each once.", where);
        return { t: "regex", v: str(0), flags: [...flags].sort().join("") };
      }
      case "BSONSymbol": few(1); return { t: "symbol", v: str(0) };
      case "Code": { few(1, 2); const s = a[1]; return !s ? { t: "code", v: str(0) } : s.t === "object" ? { t: "scoped", v: str(0), scope: s.v } : no("The second value of Code is { … }.", where); }
      case "DBPointer": { few(2); const x = a[1]!; return x.t === "objectId" ? { t: "pointer", ns: str(0), id: x.v } : no("The second value of DBPointer is an ObjectId.", where); }
      default: return no(`${word}(…) is not something that can be written here. There are ${WORDS}.`, start);
    }
  };

  const value = (depth: number): Bson => {
    if (depth > DEEPEST) no("That is nested too deep.");
    space();
    const from = at, c = text[at];
    if (c === undefined) return no("There is a value missing at the end.");
    if (isQuote()) return { t: "string", v: string() };
    if (c === "`") return no("Write a text in \" or ' here.");
    if (c === "/") return regex();
    if (c === "{") { at++; return { t: "object", v: fields(depth) }; }
    if (c === "[") {
      at++;
      const v: Bson[] = [];
      while (!next("]")) { v.push(value(depth + 1)); if (!next(",")) { want("]", "at the end of the list"); break; } }
      return { t: "array", v };
    }
    const n = number();
    if (n) return n;
    let word = match(/[A-Za-z_$][\w$]*/y);
    if (word === null) return no(`${c} does not belong here.`);
    if (word === "true" || word === "false") return { t: "bool", v: word === "true" };
    if (word === "null" || word === "undefined") return { t: word };
    const isNew = word === "new";
    if (isNew) { space(); word = match(/[A-Za-z_$][\w$]*/y) ?? no("After new comes a name, such as Date."); }
    if (!next("(")) return no(`${word} is not a value. A text goes in quotes.`, from);
    if (word === "Date" && !isNew) return no("Write new Date(…) or ISODate(…).", from);
    space();
    const where = at, args: Bson[] = [];
    while (!next(")")) { args.push(value(depth + 1)); if (!next(",")) { want(")", `after ${word}`); break; } }
    return made(word, args, from, where);
  };
  const fields = (depth: number): Field[] => {
    const out: Field[] = [], seen = new Set<string>();
    while (!next("}")) {
      space();
      const from = at;
      let name: string | null;
      if (isQuote()) name = string();
      else if (next("[")) { space(); name = isQuote() ? string() : no("Between [ and ] goes a name in quotes."); want("]", "after the name"); }
      else name = match(/[A-Za-z_$][\w$]*|\d+(?![\w$.])/y);
      if (name === null) return no(at >= text.length ? "It ends too early: there is no } at the end." : "Here goes the name of a field. One with other signs than letters goes in quotes.");
      if (name.includes("\0")) return no("A name cannot have a zero character in it.", from);
      if (seen.has(name)) return no(`${name} is here twice.`, from);
      seen.add(name);
      want(":", `after ${name}`);
      out.push({ name, value: value(depth + 1) });
      if (!next(",")) { want("}", "at the end, or a comma"); break; }
    }
    return out;
  };
  const all = (): Bson => {
    const x = value(0);
    space();
    if (at < text.length) no("There is something after the end.");
    return x;
  };
  const command = (): { collection: string; calls: Call[] } => {
    const word = (): string => { space(); return match(/[A-Za-z_$][\w$]*/y) ?? no("Here goes a name, such as find."); };
    const args = (after: string): Call["args"] => {
      const out: Call["args"] = [];
      while (!next(")")) { space(); const from = at; value(0); out.push({ from, to: at }); if (!next(",")) { want(")", `after ${after}`); break; } }
      return out;
    };
    const named = (end: string): string => { space(); const s = isQuote() ? string() : no("The name of the collection goes in quotes here."); want(end, "after the name"); return s || no("The collection has no name."); };
    space();
    if (match(/db(?![\w$])/y) === null) no("This begins with db.");
    let collection = "", method = "", from = at;
    if (next("[")) { collection = named("]"); want(".", "before find"); space(); from = at; method = word(); want("(", `after ${method}`); }
    else {
      // The last name before a bracket is what it does, and the ones before it are the collection.
      const names: string[] = [];
      want(".", "after db");
      do { space(); from = at; names.push(word()); } while (next("."));
      method = names.pop()!;
      want("(", `after ${method}`);
      if (!names.length && method === "getCollection") { collection = named(")"); want(".", "before find"); space(); from = at; method = word(); want("(", `after ${method}`); }
      else if (!names.length) return no(method === "getSiblingDB" ? "The database is chosen above, and not here." : `Say which collection: db.users.find().`, from);
      else collection = names.join(".");
    }
    const calls: Call[] = [{ name: method, at: from, args: args(method) }];
    while (next(".")) { space(); const here = at, name = word(); want("(", `after ${name}`); calls.push({ name, at: here, args: args(name) }); }
    while (next(";")) { /* it ends */ }
    space();
    if (at < text.length) no(calls.length && /;\s*$/.test(text.slice(0, at)) ? "Only one command at a time." : "There is something after the end.");
    return { collection, calls };
  };
  return { whole: all, command };
}
