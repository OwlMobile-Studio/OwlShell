// A new table for a file: which type each column can have, from every value that
// is in it, and what it is called. A type is only taken when nothing is lost by
// it, so 007 stays text.
import type { SqlProduct } from "../types/ipc.ts";
import { classOf, engineOf, short, type Class } from "./carry.ts";
import { shown } from "./json.ts";

type Kind = "bool" | "int" | "number" | "double" | "date" | "stamp" | "stamptz" | "time" | "uuid" | "json" | "bytes" | "text";
const WHOLE = /^-?(0|[1-9]\d*)$/, POINT = /^-?(0|[1-9]\d*)\.\d+$/;
// 12E4 can be the number of a part, so without a point the exponent has to have a sign.
const EXPONENT = /^-?(0|[1-9]\d*)(\.\d+e[+-]?|e[+-])\d+$/i, ANY = /^-?\d+(\.\d+)?e[+-]?\d+$/i;
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/, CLOCK = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?$/;
const MOMENT = /^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,6})?)?(Z|[+-](0\d|1[0-4])(:?[0-5]\d)?)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, BYTES = /^\\x([0-9a-f]{2})*$/i;
function isDay(s: string): boolean {
  const m = DAY.exec(s);
  if (!m || Number(m[1]) < 1000) return false;
  const [y, mo, d] = m.slice(1).map(Number);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}
const BIG = 2n ** 63n;
const inBig = (s: string): boolean => { if (s.length < 19) return true; const n = BigInt(s); return n >= -BIG && n < BIG; };
// Written with an exponent it was a float before, which has up to 17 digits.
const asDouble = (s: string): boolean => {
  const n = Number(s), digits = s.replace(/e.*$/i, "").replace(/\D/g, "").replace(/^0+/, "");
  return Number.isFinite(n) && digits.length <= 17 && (n !== 0 || !digits) && (!WHOLE.test(s) || Number.isSafeInteger(n));
};
function kindOf(v: string): Kind {
  const c = v.charCodeAt(0);
  if ((c >= 48 && c <= 57) || c === 45) {
    if (WHOLE.test(v)) return v === "-0" ? "text" : inBig(v) ? "int" : "number";
    if (POINT.test(v)) return "number";
    if (EXPONENT.test(v)) return "double";
    if (CLOCK.test(v)) return "time";
    const m = MOMENT.exec(v);
    if (m) return !isDay(m[1]) ? "text" : m[5] ? "stamptz" : "stamp";
    if (isDay(v)) return "date";
  }
  if (c === 123 || c === 91) { try { JSON.parse(v); return v.includes("\\u0000") ? "text" : "json"; } catch { return "text"; } }
  if (c === 92) return BYTES.test(v) ? "bytes" : "text";
  return /^(true|false)$/i.test(v) ? "bool" : UUID.test(v) ? "uuid" : "text";
}
// A value of JSON says itself whether it is a number. A text that looks like one is none.
function kindIn(v: string): Kind {
  if (v[0] !== '"') return ANY.test(v) ? "double" : v === "-0" ? "int" : kindOf(v);
  const k = kindOf(shown(v)!);
  return k === "bool" || k === "int" || k === "number" || k === "double" || k === "json" ? "text" : k;
}
export const isName = (v: string | null): boolean => !v || kindOf(v) === "text";       // nothing, or a word: what a first row of names has

const MANY = 2_000_000;              // different values that are kept, to see whether any comes twice
export class Seen {
  json: boolean;
  nulls = 0;
  empties = 0;
  longest = 0;
  twice = false;
  #kinds = new Set<Kind>();
  #whole = 1;
  #after = 0;
  #doubles = true;
  #all: Set<string> | null;
  // `each`: look whether every row has another one.
  constructor(json: boolean, each: boolean) { this.json = json; this.#all = each ? new Set() : null; }
  add(v: string | null): void {
    if (v === null || (this.json && v === "null")) { this.nulls++; return; }
    if (this.#all) {
      if (this.#all.has(v)) { this.twice = true; this.#all = null; }
      else if (this.#all.add(v).size > MANY) { this.twice = true; this.#all = null; }     // not known, so not said
    }
    if (v.length > this.longest) this.longest = v.length;
    if (v === "" || v === '""') { this.empties++; return; }     // NULL for whatever is not text
    // Text is what everything fits in, but for the lists and objects of JSON.
    if (!this.json && this.#kinds.has("text")) return;
    const k = this.json ? kindIn(v) : kindOf(v);
    this.#kinds.add(k);
    if (k === "int" || k === "number" || k === "double") {
      if (k !== "double") {
        const s = v[0] === "-" ? v.slice(1) : v, dot = s.indexOf(".");
        this.#whole = Math.max(this.#whole, dot < 0 ? s.length : dot);
        if (dot >= 0) this.#after = Math.max(this.#after, s.length - dot - 1);
      }
      this.#doubles &&= asDouble(v);
    }
  }
  kind(): Kind {
    const all = this.#kinds, only = (...k: Kind[]) => [...all].every(x => k.includes(x));
    if (!all.size) return "text";
    if (all.size === 1 && !all.has("double")) return [...all][0];
    if (only("int", "number")) return "number";
    if (only("int", "number", "double")) return this.#doubles ? "double" : "text";
    if (only("date", "stamp")) return "stamp";
    return this.json && all.has("json") ? "json" : "text";
  }
  // `key`: MariaDB and MySQL cannot make a key of long text.
  // `types`: those the server has, as MariaDB has uuid only from 10.7 on.
  type(to: SqlProduct, key: boolean, types: string[]): string {
    const pg = to === "PostgreSQL", text = pg ? "text" : key ? `varchar(${this.longest <= 255 ? 255 : 768})` : "longtext";
    switch (this.kind()) {
      case "bool": return pg ? "boolean" : "tinyint(1)";
      case "int": return "bigint";
      // As many digits after the point as there are, and some room before it.
      case "number": return pg ? "numeric" : this.#after > 30 || this.#whole + this.#after > 65 ? text : `decimal(${Math.min(65, Math.max(this.#whole, 12) + this.#after)},${this.#after})`;
      case "double": return pg ? "double precision" : "double";
      case "date": return "date";
      case "stamp": return pg ? "timestamp without time zone" : "datetime(6)";
      case "stamptz": return pg ? "timestamp with time zone" : "datetime(6)";
      case "time": return pg ? "time without time zone" : "time(6)";
      case "uuid": return to === "MySQL" ? "char(36)" : pg || types.includes("uuid") ? "uuid" : "varchar(36)";
      case "json": return pg ? "jsonb" : "json";
      case "bytes": return pg ? "bytea" : key ? "varbinary(255)" : "longblob";
      default: return text;
    }
  }
  // Every row has one, and each another. 1.0 and 1.00 are the same number, so not of those.
  tells(): boolean { return !!this.#all && !this.twice && !this.nulls && !this.empties && this.longest <= 255 && /^(int|uuid|text)$/.test(this.kind()); }
}

// ---- types that you wrote ------------------------------------------------------
// The servers have more words for a type than they say it with themselves.
const ALSO: [RegExp, string][] = [[/^bool\b/, "boolean"], [/^(int[248]?|(small|big)?serial)\b/, "integer"], [/^(decimal|dec|money)\b/, "numeric"], [/^float4\b/, "real"], [/^float(8|\s*\(\d+\))?(?!\w)/, "double precision"], [/^double\s+precision/, "double precision"],
  [/^(n?(var)?char|character)\b/, "character"], [/^timestamptz\b|^timestamp\b.*\bwith\s+time\s+zone/, "timestamp with time zone"], [/^timetz\b|^time\b.*\bwith\s+time\s+zone/, "text"], [/^time\b(?!stamp)/, "time without time zone"]];
const ALSO_MY: [RegExp, string][] = [[/^bool(ean)?\b/, "tinyint(1)"], [/^(integer|serial|int[1-8])\b/, "bigint"], [/^(dec|numeric|fixed)\b/, "decimal"], [/^real\b/, "double"], [/^n(var)?char|^(national\s+)?character\b/, "varchar"]];
export function classFor(type: string, to: SqlProduct): Class {
  const low = type.trim().toLowerCase(), e = engineOf(to);
  return classOf(e, /\[\s*\d*\s*\]$/.test(low) ? "x[]" : (e === "postgres" ? ALSO : ALSO_MY).find(([like]) => like.test(low))?.[1] || low);
}

// ---- names ---------------------------------------------------------------------
// "Full Name" and fullName as full_name, which needs no quotes in SQL.
export const asName = (s: string): string => short(s.normalize("NFC").replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1_$2").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "_").replace(/^_+|_+$/g, ""));
const TAKEN = /^(ctid|xmin|xmax|cmin|cmax|tableoid)$/;       // PostgreSQL has these in every table
export function namesFor(from: (string | null)[]): string[] {
  const used = new Set<string>();
  return from.map((n, i) => {
    let base = asName(n || "") || `column_${i + 1}`;
    if (TAKEN.test(base)) base += "_1";
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${short(base).slice(0, 55)}_${k}`;
    used.add(name);
    return name;
  });
}
export const tableFor = (file: string): string => asName(file.replace(/\.gz$/i, "").replace(/(.)\.\w+$/, "$1")) || "imported";
