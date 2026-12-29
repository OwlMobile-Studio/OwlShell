// A SELECT turned into what a find takes. A library makes a tree of the SQL, and
// here each part of the tree is one we know, or the query is refused with its
// name: nothing is left out in silence. It is pure, and asks no server.
import { createRequire } from "node:module";
import type { Bson, Field } from "./bson.ts";
import { Mistyped } from "./mongofind.ts";
import { readValue, writeValue } from "./mongosh.ts";
import type { DocStep } from "../types/db.ts";

export interface Translated {
  collection: string;
  filter: string; fields: string; sort: string;      // as you would have typed them
  skip: number;
  limit: number | null;
  names: string[];                  // what is shown, in the order of the SELECT. None for *
  asksId: boolean;                  // it has a field `id`, which is easily taken for _id
  nulls: boolean;                   // it sorts, and does not say where null goes
  notes: string[];
  steps?: DocStep[];                // with GROUP BY and the like, and then nothing is in the filter
}
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const no = (message: string, at = -1): never => { throw new Mistyped("sql", message, at); };
const LONGEST = 50000, DEEP = 6;     // the library takes twice as long for each open bracket, when it is wrong
const INT = 2 ** 31, LONG = 2n ** 63n;

// ---- before the library sees it ----------------------------------------------
// Every text, number and name in quotes is replaced by its number. The library would
// take \n in a text for a new line, round a large number, and not know the name é.
interface Kept { sql: string; texts: string[]; names: string[]; mark: string; at(i: number): number }
function keep(sql: string): Kept {
  if (sql.length > LONGEST) no("That is too long.");
  let mark = "q";
  while (sql.toLowerCase().includes(mark)) mark += "q";
  const texts: string[] = [""], names: string[] = [], moved: { to: number; from: number }[] = [{ to: 0, from: 0 }], open: number[] = [];
  let out = "", i = 0;
  const put = (s: string, end: number): void => { moved.push({ to: out.length, from: i }); out += s; i = end; moved.push({ to: out.length, from: i }); };
  while (i < sql.length) {
    const c = sql[i]!, two = sql.slice(i, i + 2);
    if (two === "--") { const e = sql.indexOf("\n", i); put(" ", e < 0 ? sql.length : e); continue; }
    if (two === "/*") { const e = sql.indexOf("*/", i + 2); if (e < 0) no("This comment does not end.", i); put(" ", e + 2); continue; }
    if (c === "'" || c === '"' || c === "`") {
      let s = "", j = i + 1;
      for (;; j++) {
        if (j >= sql.length) no(c === "'" ? "This text does not end." : "This name does not end.", i);
        if (sql[j] !== c) s += sql[j];
        else if (sql[j + 1] === c) { s += c; j++; }
        else break;
      }
      if (c === "'") { texts.push(s); put(`'${texts.length - 1}'`, j + 1); }
      else { if (!s) no("There is no name between these quotes.", i); names.push(s); put(`\`${mark}${names.length - 1}\``, j + 1); }
      continue;
    }
    const rest = sql.slice(i, i + 1100), word = /^[\p{L}\p{M}_$][\p{L}\p{M}\p{N}_$]*/u.exec(rest)?.[0];
    if (word) {
      if (/^\w+$/.test(word)) { out += word; i += word.length; } else { names.push(word); put(`\`${mark}${names.length - 1}\``, i + word.length); }
      continue;
    }
    const number = /[\w.)\]]/.test(sql[i - 1] || "") ? undefined : /^(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i.exec(rest)?.[0];
    if (number) {
      if (/[\p{L}_$.]/u.test(sql[i + number.length] || "")) no("This is not a number.", i);
      texts.push(number); put(String(texts.length - 1), i + number.length);
      continue;
    }
    if (c === "(") { open.push(i); if (open.length > DEEP) no(`More than ${DEEP} brackets in one another are not taken.`, i); }
    if (c === ")" && open.pop() === undefined) no("Nothing was opened for this bracket to close.", i);
    if (c === "[") no("An item of a list is written as a name in quotes: `items.0.sku`.", i);
    out += c; i++;
  }
  if (open.length) no("This bracket is not closed.", open.at(-1));
  // The last place that was noted before it, and as far behind that.
  return { sql: out, texts, names, mark, at: n => { const m = moved.findLast(x => x.to <= n)!; return Math.min(m.from + n - m.to, sql.length); } };
}

const require = createRequire(import.meta.url);      // when it is first needed, as most connections never do
let library: { parse(sql: string, o: { database: string }): unknown } | null = null;
function tree(k: Kept, sql: string): unknown {
  if (!library) {
    const { Parser } = require("node-sql-parser/build/noql.js") as { Parser: new () => NonNullable<typeof library> };
    library = new Parser();
  }
  try { const r = library.parse(k.sql, { database: "noql" }); return isObj(r) ? r.ast : null; }
  catch (err) {
    const place = isObj(err) && isObj(err.location) && isObj(err.location.start) ? err.location.start.offset : undefined;
    if (typeof place !== "number") return no("This SQL cannot be read.");
    const at = k.at(place), word = /^[\w$]+/.exec(sql.slice(at))?.[0];
    if (!sql.slice(at).trim()) return no("It ends too early.", at);
    return no(word ? `"${word.slice(0, 40)}" does not fit here. A name that is also a word of SQL goes in quotes: \`${word.slice(0, 40)}\`.` : `"${sql[at]}" does not fit here.`, at);
  }
}

// ---- the tree ------------------------------------------------------------------
const WORDS: Record<string, string> = { with: "WITH", options: "An option after SELECT", into: "INTO", groupby: "GROUP BY", having: "HAVING", window: "WINDOW", _next: "UNION", set_op: "UNION", distinct: "DISTINCT", join: "A join", on: "A join", using: "A join", collate: "COLLATE", escape: "ESCAPE", over: "OVER", filter: "FILTER", modifiers: "WITH ROLLUP" };
const LATER = " cannot be turned into a search in MongoDB.";
const empty = (x: unknown): boolean => x === null || x === undefined || x === "" || x === false || (Array.isArray(x) ? !x.length : isObj(x) && Object.values(x).every(empty));
// Whatever it has besides these is refused.
function only(o: Obj, ...known: string[]): void {
  for (const [n, v] of Object.entries(o)) if (!known.includes(n) && n !== "parentheses" && !empty(v)) no(`${WORDS[n] || `"${n}"`}${LATER}`);
}
const VALUES: Record<string, string> = Object.fromEntries(["ObjectId", "ISODate", "NumberInt", "NumberLong", "NumberDecimal", "Double", "UUID"].map(n => [n.toLowerCase(), n]));
const FLIP: Record<string, string> = { "=": "=", "<>": "<>", "<": ">", "<=": ">=", ">": "<", ">=": "<=" };
const NOT: Record<string, string> = { "=": "<>", "<>": "=", "<": ">=", "<=": ">", ">": "<=", ">=": "<" };
const ORDER: Record<string, string> = { "<": "$lt", "<=": "$lte", ">": "$gt", ">=": "$gte" };
const NULL: Bson = { t: "null" };
const TOTALS: Record<string, string> = { COUNT: "$sum", SUM: "$sum", AVG: "$avg", MIN: "$min", MAX: "$max" };
const obj = (...v: [string, Bson][]): Bson => ({ t: "object", v: v.map(([name, value]) => ({ name, value })) });
const list = (v: Bson[]): Bson => ({ t: "array", v });

export function translate(sql: string): Translated {
  const k = keep(sql), notes = new Set<string>();
  let ast = tree(k, sql);
  if (Array.isArray(ast)) { if (ast.length > 1) no("Only one query at a time."); ast = ast[0]; }
  if (!isObj(ast)) return no("Write a SELECT, such as SELECT * FROM users.");
  if (ast.type !== "select") return no(`Only SELECT works here, and not ${String(ast.type).toUpperCase()}.`);
  if (isObj(ast.distinct) && ast.distinct.type) no(`DISTINCT${LATER}`);
  if (ast._next) no(`${String(ast.set_op || "UNION").toUpperCase()}${LATER}`);
  only(ast, "type", "columns", "from", "where", "groupby", "having", "orderby", "limit");

  // A name of ours stands for one that was in quotes.
  const named = (x: unknown): { name: string; quoted: boolean } => {
    if (typeof x !== "string" || !x) return no("There is a name here that cannot be read.");
    const m = x.startsWith(k.mark) ? /^\d+$/.exec(x.slice(k.mark.length)) : null, name = m ? k.names[Number(m[0])] : undefined;
    return name === undefined ? { name: x, quoted: false } : { name, quoted: true };
  };
  const chain = (x: unknown): unknown[] => {
    if (!isObj(x)) return [x];
    if (x.type !== "binary_expr" || x.operator !== ".") return no("There is a name here that cannot be read.");
    only(x, "type", "operator", "left", "right");
    return [...chain(x.left), ...chain(x.right)];
  };

  // ---- from
  const from = Array.isArray(ast.from) ? ast.from as unknown[] : no("Say which collection: FROM users.");
  if (from.length !== 1) no(from.some(f => isObj(f) && f.join) ? `A join${LATER}` : `More than one collection${LATER}`);
  const source = from[0];
  if (!isObj(source) || source.expr) return no(`A query inside a query${LATER}`);
  only(source, "db", "schema", "table", "as");
  const collection = [source.db, source.schema, source.table].filter(x => x !== null && x !== undefined).map(x => named(x).name).join(".");
  const own = empty(source.as) ? collection.split(".") : [named(source.as).name];

  // ---- a field
  const path = (e: unknown): string[] => {
    if (!isObj(e) || e.type !== "column_ref") return no("There should be a field here.");
    only(e, "type", "schema", "table", "column", "db");
    const last = isObj(e.column) ? (only(e.column, "expr"), chain(e.column.expr)) : [e.column];
    let p = [e.db, e.schema, e.table].filter(x => x !== null && x !== undefined).concat(last).flatMap(x => named(x).name.split("."));
    if (p.length > own.length && own.every((x, i) => x === p[i])) p = p.slice(own.length);
    if (p.some(x => !x)) no(`${p.join(".")} is not a field that can be asked for.`);
    const odd = p.find(x => x.startsWith("$"));
    if (odd) no(`A name that begins with $, such as ${odd}, cannot be asked for in SQL.`);
    return p;
  };
  let asksId = false;
  // After GROUP BY, a name is one of what comes out of it.
  let scope: ((e: Obj) => string | null) | null = null;
  const field = (e: unknown): string => { if (scope && isObj(e)) return scope(e)!; const p = path(e).join("."); if (p === "id") asksId = true; return p; };
  const isField = (e: unknown): boolean => isObj(e) && (scope ? scope(e) !== null : e.type === "column_ref");

  // ---- a value
  const kept = (v: unknown): string => { const s = k.texts[Math.abs(Number(v))]; return s === undefined || !Number(v) ? no("There is a value here that cannot be read.") : s; };
  const number = (s: string, minus: boolean): Bson => {
    const sign = minus ? "-" : "";
    if (/^\d+$/.test(s)) {
      const n = BigInt(sign + s);
      if (n >= BigInt(-INT) && n < BigInt(INT)) return { t: "int", v: Number(n) };
      return n >= -LONG && n < LONG ? { t: "long", v: String(n) } : no(`${sign}${s} is too big. Write NumberDecimal('${sign}${s}').`);
    }
    const v = Number(sign + s), digits = s.replace(/e.*$/i, "").replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
    return !Number.isFinite(v) || digits.length > 15 ? no(`${sign}${s} would be rounded. Write NumberDecimal('${sign}${s}').`) : { t: "double", v };
  };
  const made = (name: string, text: string): Bson => {
    try { return readValue(`${name}(${JSON.stringify(text)})`); } catch (err) { return no(err instanceof Error ? err.message : String(err)); }
  };
  const callOf = (e: Obj): string => { const n = isObj(e.name) && Array.isArray(e.name.name) ? e.name.name as unknown[] : []; return n.map(x => (isObj(x) ? named(x.value).name : "?")).join("."); };
  const value = (e: unknown): Bson => {
    if (!isObj(e)) return no("There should be a value here.");
    switch (e.type) {
      case "single_quote_string": only(e, "type", "value"); return { t: "string", v: kept(e.value) };
      case "number": only(e, "type", "value"); return number(kept(e.value), Number(e.value) < 0);
      case "bool": only(e, "type", "value"); return { t: "bool", v: e.value === true };
      case "null": return no("Nothing is equal to NULL in SQL. Write IS NULL or IS NOT NULL.");
      case "date": case "timestamp": case "datetime": only(e, "type", "value"); return made("ISODate", kept(e.value));
      case "column_ref": return no(`Two fields of a document cannot be compared here. If ${field(e)} is a text, it goes in single quotes: '${field(e)}'.`);
      case "function": {
        const name = callOf(e), known = VALUES[name.toLowerCase()];
        if (!known) return no(`The function ${name}()${LATER}`);
        only(e, "type", "name", "args");
        const a = isObj(e.args) && Array.isArray(e.args.value) ? e.args.value as unknown[] : [], x = a[0];
        if (a.length !== 1 || !isObj(x) || (x.type !== "single_quote_string" && x.type !== "number")) return no(`${known} takes one value in quotes: ${known}('\u2026').`);
        only(x, "type", "value");
        return made(known, `${x.type === "number" && Number(x.value) < 0 ? "-" : ""}${kept(x.value)}`);
      }
      default: return refuse(e);
    }
  };
  const refuse = (e: Obj): never => {
    if (e.type === "aggr_func" && TOTALS[String(e.name).toUpperCase()]) no(`${String(e.name)} cannot be used here. It goes after SELECT, HAVING or ORDER BY.`);
    if (e.ast) no(`A query inside a query${LATER}`);
    if (e.type === "aggr_func") no(`${String(e.name)}${LATER}`);
    if (e.type === "function") { const a = isObj(e.args) && Array.isArray(e.args.value) ? e.args.value as unknown[] : []; no(a.some(x => isObj(x) && x.ast) ? `A query inside a query${LATER}` : `The function ${callOf(e)}()${LATER}`); }
    if (e.type === "binary_expr" || e.type === "unary_expr") no(`${String(e.operator)}${/EXISTS/.test(String(e.operator)) ? LATER : " cannot be used here."}`);
    return no(`${{ case: "CASE", cast: "Changing a type", interval: "INTERVAL", expr_list: "A list of values in this place" }[String(e.type)] || `"${String(e.type)}"`}${LATER}`);
  };
  // As text it finds nothing, where the field holds the other thing.
  const hint = (v: Bson): Bson => {
    if (v.t === "string" && /^[0-9a-f]{24}$/i.test(v.v)) notes.add(`'${v.v}' is compared as text. For an ObjectId, write ObjectId('${v.v}').`);
    if (v.t === "string" && /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i.test(v.v)) notes.add(`'${v.v}' is compared as text. For a date, write ISODate('${v.v}').`);
    return v;
  };
  const values = (e: unknown): Bson[] => {
    if (!isObj(e) || e.type !== "expr_list" || !Array.isArray(e.value)) return no("There should be a list of values here.");
    only(e, "type", "value");
    return (e.value as unknown[]).map(x => {
      if (isObj(x) && x.ast) no(`A query inside a query${LATER}`);
      if (isObj(x) && x.type === "null") no("NULL in a list is equal to nothing. Write IS NULL beside it.");
      return hint(value(x));
    });
  };

  // ---- where. `not` goes down to where it is about one field, as null is neither
  // equal nor unequal in SQL: both leave it out.
  type Part = Field[];                                    // all of them hold
  const one = (name: string, v: Bson): Part => [{ name, value: v }];
  const like = (name: string, e: unknown, not: boolean): Part => {
    const x = isObj(e) && e.type === "single_quote_string" ? e : no("After LIKE comes a text in quotes.");
    only(x, "type", "value");
    const text = kept(x.value), parts: string[] = [];     // what is there, and "%" and "_" as they are
    let plain = true;
    for (let i = 0; i < text.length; i++) {
      const cp = String.fromCodePoint(text.codePointAt(i)!);
      i += cp.length - 1;
      if (cp === "%" || cp === "_") { plain = false; if (cp !== "%" || parts.at(-1) !== "%") parts.push(cp); }
      else if (cp === "\\") { const n = text[++i]; if (n === undefined) no("A \\ at the end of LIKE needs a sign behind it."); parts.push(`=${n}`); }
      else parts.push(`=${cp}`);
    }
    if (plain) { const v: Bson = { t: "string", v: parts.map(p => p.slice(1)).join("") }; return not ? one(name, obj(["$nin", list([v, NULL])])) : one(name, v); }
    const first = parts[0] === "%", last = parts.at(-1) === "%", inner = parts.slice(first ? 1 : 0, last && parts.length > 1 ? -1 : undefined);
    const re = `${first ? "" : "^"}${inner.map(p => (p === "%" ? ".*" : p === "_" ? "." : p.slice(1).replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace("\n", "\\n").replace("\r", "\\r"))).join("")}${last ? "" : "\\z"}` || "^";
    const r: Bson = { t: "regex", v: re, flags: inner.some(p => p.length === 1) ? "s" : "" };
    return not ? one(name, obj(["$not", r], ["$ne", NULL])) : one(name, r);
  };
  const joins = (e: Obj): boolean => e.type === "binary_expr" && /^(AND|OR)$/i.test(String(e.operator));
  const where = (e: unknown, not: boolean): Part => {
    if (!isObj(e)) return no("There should be a condition here.");
    if (e.type === "unary_expr" && (e.operator === "NOT" || e.operator === "!")) { only(e, "type", "operator", "expr"); return where(e.expr, !not); }
    if (e.type === "function" && callOf(e).toLowerCase() === "not" && isObj(e.args) && Array.isArray(e.args.value) && e.args.value.length === 1) { only(e, "type", "name", "args"); return where((e.args.value as unknown[])[0], !not); }
    if (isField(e)) return no(`Write ${field(e)} = true, or what else it should be.`);
    if (e.type !== "binary_expr") return refuse(e);
    only(e, "type", "operator", "left", "right");
    let op = String(e.operator).toUpperCase(), { left, right } = e;
    if (joins(e)) {
      // The library takes AND and OR from left to right, as if they were equal. It
      // does say what was in brackets, so what was typed in a row is taken apart
      // again, and AND goes before OR.
      const row: unknown[] = [];
      const walk = (x: unknown, top: boolean): void => {
        if (isObj(x) && joins(x) && (top || !x.parentheses)) { only(x, "type", "operator", "left", "right"); walk(x.left, false); row.push(String(x.operator).toUpperCase()); walk(x.right, false); } else row.push(x);
      };
      walk(e, true);
      const all: Part[] = [];                            // between one OR and the next
      let now = where(row[0], not);
      for (let i = 1; i < row.length; i += 2) {
        const next = where(row[i + 1], not);
        if (row[i] === "AND") now = not ? either(now, next) : both(now, next);
        else { all.push(now); now = next; }
      }
      return [...all, now].reduce((a, b) => (not ? both(a, b) : either(a, b)));
    }
    if (op === "!=") op = "<>";
    if (FLIP[op]) {
      if (!isField(left) && isField(right)) { [left, right] = [right, left]; op = FLIP[op]!; }
      if (!isField(left)) return isObj(left) && left.type !== "function" && left.type !== "aggr_func" && left.type !== "binary_expr" && left.type !== "expr_list" && !left.ast ? no("One side of a comparison is a field.") : refuse(isObj(left) ? left : {});
      const name = field(left), v = hint(value(right));
      if (not) op = NOT[op]!;
      return op === "=" ? one(name, v) : one(name, op === "<>" ? obj(["$nin", list([v, NULL])]) : obj([ORDER[op]!, v]));
    }
    const m = /^(NOT )?(IN|BETWEEN|LIKE)$|^(IS)( NOT)?$/.exec(op);
    if (!m) return refuse(e);
    if (!isField(left)) return isObj(left) ? refuse(left) : no("There should be a field here.");
    const name = field(left), off = !!(m[1] || m[4]) !== not;
    if (m[3]) return isObj(right) && right.type === "null" ? one(name, off ? obj(["$ne", NULL]) : NULL) : no("After IS comes NULL. For true and false, write = true.");
    if (m[2] === "LIKE") return like(name, right, off);
    const v = values(right);
    if (m[2] === "IN") return one(name, off ? obj(["$nin", list([...v, NULL])]) : obj(["$in", list(v)]));
    if (v.length !== 2) return no("BETWEEN takes two values.");
    return off ? either(one(name, obj(["$lt", v[0]!])), one(name, obj(["$gt", v[1]!]))) : one(name, obj(["$gte", v[0]!], ["$lte", v[1]!]));
  };
  const of = (p: Part): Bson => ({ t: "object", v: p });
  // Side by side if no name is there twice. A list under $and grows, and is not nested.
  const both = (a: Part, b: Part): Part => {
    if (![...a, ...b].some(x => x.name === "$and") && !b.some(x => a.some(y => y.name === x.name))) return [...a, ...b];
    const parts = (p: Part): Bson[] => (p.length === 1 && p[0]!.name === "$and" && p[0]!.value.t === "array" ? p[0]!.value.v : [of(p)]);
    return one("$and", list([...parts(a), ...parts(b)]));
  };
  const either = (a: Part, b: Part): Part => {
    const parts = (p: Part): Bson[] => (p.length === 1 && p[0]!.name === "$or" && p[0]!.value.t === "array" ? p[0]!.value.v : [of(p)]);
    return one("$or", list([...parts(a), ...parts(b)]));
  };
  const filter = ast.where ? where(ast.where, false) : [];

  // ---- in which order, and how many
  const order = (nameOf: (p: string) => string): { sort: Field[]; nulls: boolean } => {
    const sort: Field[] = [];
    let nulls = false;
    for (const o of ast.orderby === null || ast.orderby === undefined ? [] : Array.isArray(ast.orderby) ? ast.orderby as unknown[] : no("ORDER BY cannot be read.")) {
      if (!isObj(o)) return no("ORDER BY cannot be read.");
      only(o, "expr", "type", "nulls");
      if (!isField(o.expr)) return isObj(o.expr) && o.expr.type === "number" ? no("Order by a name, and not by a number.") : refuse(isObj(o.expr) ? o.expr : {});
      const name = nameOf(field(o.expr)), down = String(o.type || "ASC").toUpperCase() === "DESC", first = String(o.nulls || "").toUpperCase();
      if (first && first !== (down ? "NULLS LAST" : "NULLS FIRST")) no(`MongoDB has null ${down ? "last when going down" : "first when going up"}, so ${first} cannot be done.`);
      if (!first) nulls = true;
      if (!sort.some(s => s.name === name)) sort.push({ name, value: { t: "int", v: down ? -1 : 1 } });
    }
    return { sort, nulls };
  };
  const l = isObj(ast.limit) ? ast.limit : null, counts = (l && Array.isArray(l.value) ? l.value as unknown[] : []).map(x => {
    const s = isObj(x) && x.type === "number" && Number(x.value) > 0 ? kept(x.value) : "";
    return /^\d+$/.test(s) && Number(s) < INT ? Number(s) : no("LIMIT and OFFSET take a whole number.");
  });
  const behind = l?.seperator === "offset";
  if (counts.length > 2 || (counts.length === 2 && !behind)) no("LIMIT cannot be read. Write LIMIT 10 OFFSET 20.");
  const skip = behind ? counts.at(-1)! : 0, limit = counts.length === 2 || (counts.length && !behind) ? counts[0]! : null;
  if (limit === 0) no("LIMIT 0 shows nothing.");
  const text = (f: Field[]): string => (f.length ? writeValue({ t: "object", v: f }) : "");
  const within = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`);

  // ---- put together: GROUP BY, and what is counted or added up
  const groups = isObj(ast.groupby) ? (only(ast.groupby, "columns"), Array.isArray(ast.groupby.columns) ? ast.groupby.columns as unknown[] : []) : [];
  const totals = (e: unknown): boolean => (Array.isArray(e) ? e.some(totals) : isObj(e) && (e.type === "aggr_func" || Object.values(e).some(totals)));
  if (groups.length || ast.having || totals(ast.columns) || totals(ast.orderby)) {
    const plainPath = (e: unknown): string => { const p = path(e); if (p.some(x => /^\d+$/.test(x))) no(`${p.join(".")}: an item of a list by its place cannot be grouped or added up in SQL.`); return p.join("."); };
    const keys: { from: string; id: string }[] = [];
    for (const g of groups) {
      if (!isObj(g) || g.type !== "column_ref") return isObj(g) && g.type === "number" ? no("Group by a name, and not by a number.") : refuse(isObj(g) ? g : {});
      const from = plainPath(g);
      if (from === "id") asksId = true;
      if (keys.some(x => x.from === from)) continue;
      const last = from.split(".").at(-1)!;
      let id = last;
      for (let n = 2; keys.some(x => x.id === id); n++) id = `${last}_${n}`;
      keys.push({ from, id });
    }
    const idOf = (x: { id: string }): string => (keys.length === 1 ? "_id" : `_id.${x.id}`);

    interface Total { name: string; is: string; how: Bson }
    const all: Total[] = [], taken = new Set<string>(["_id"]);
    const howOf = (e: Obj): Bson => {
      const fn = String(e.name).toUpperCase(), op = TOTALS[fn];
      if (!op) return no(`${fn}${LATER}`);
      only(e, "type", "name", "args");
      if (!isObj(e.args)) return no(`${fn} takes one field.`);
      only(e.args, "expr");
      const x = e.args.expr;
      if (fn === "COUNT" && isObj(x) && (x.type === "star" || x.type === "number")) return obj(["$sum", { t: "int", v: 1 }]);
      if (!isObj(x) || x.type !== "column_ref" || x.column === "*") return no(`${fn} takes one field${fn === "COUNT" ? ", or *" : ""}.`);
      const v: Bson = { t: "string", v: `$${plainPath(x)}` };
      if (fn === "SUM") notes.add("SUM of nothing is 0 here, and NULL in SQL.");
      return fn !== "COUNT" ? obj([op, v]) : obj(["$sum", obj(["$cond", list([obj(["$eq", list([obj(["$ifNull", list([v, NULL])]), NULL])]), { t: "int", v: 0 }, { t: "int", v: 1 }])])]);
    };
    const total = (e: Obj, want?: string): string => {
      const how = howOf(e), is = writeValue(how), have = all.find(t => t.is === is);
      if (have) return have.name;
      const base = want && !taken.has(want) && !want.includes(".") && !want.startsWith("$") ? want : String(e.name).toLowerCase();
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
      taken.add(name);
      all.push({ name, is, how });
      return name;
    };

    const out: { name: string; from: string; as: string | null }[] = [];
    // Their own names first, so that what is not shown does not take one.
    const columns = Array.isArray(ast.columns) ? ast.columns as unknown[] : no("Say what to show.");
    for (const c of columns) {
      if (!isObj(c)) return no("Say what to show.");
      only(c, "type", "expr", "as");
      const e = c.expr, as = empty(c.as) ? null : named(c.as).name;
      if (as !== null && (as.includes(".") || as.startsWith("$"))) no(`${as} cannot be the name of a field here.`);
      if (!isObj(e)) return no("Say what to show.");
      if (e.type === "aggr_func") { const name = as ?? String(e.name).toLowerCase(); out.push({ name, from: total(e, name), as }); continue; }
      if (e.type !== "column_ref") return ["number", "single_quote_string", "bool", "null"].includes(String(e.type)) ? no("Only fields can be shown.") : refuse(e);
      if (e.column === "*") return no("* does not go with GROUP BY or a count. Name what to show.");
      const p = plainPath(e), key = keys.find(x => x.from === p) ?? no(`${p} has to be in GROUP BY, or in something like MAX(${p}).`);
      out.push({ name: as ?? p, from: idOf(key), as });
    }
    out.forEach((o, i) => { if (out.some((x, k) => k !== i && within(x.name, o.name))) no(`Two of what is shown are called ${o.name}. Give one another name with AS.`); });

    const find = (first: boolean) => (e: Obj): string | null => {
      if (e.type === "aggr_func") return TOTALS[String(e.name).toUpperCase()] ? total(e) : null;
      if (e.type !== "column_ref") return null;
      const p = path(e).join("."), key = keys.find(x => x.from === p), own = out.find(o => o.as === p);
      const at = first ? own?.from ?? (key && idOf(key)) : (key && idOf(key)) ?? own?.from;
      return at ?? no(`${p} has to be in GROUP BY, or in something like MAX(${p}).`);
    };
    scope = find(false);
    const having = ast.having ? where(ast.having, false) : [];
    scope = find(true);
    const { sort, nulls } = order(p => p);
    scope = null;
    const one_: Bson = { t: "int", v: 1 }, $ = (p: string): Bson => ({ t: "string", v: `$${p}` });
    const id: Bson = !keys.length ? NULL : keys.length === 1 ? $(keys[0]!.from) : obj(...keys.map((x): [string, Bson] => [x.id, obj(["$ifNull", list([$(x.from), NULL])])]));
    const shows = obj(...(out.some(o => within(o.name, "_id")) ? [] : [["_id", { t: "int", v: 0 }] as [string, Bson]]), ...out.map((o): [string, Bson] => [o.name, o.name === o.from ? one_ : $(o.from)]));
    if (!keys.length) notes.add("When there is nothing to count, nothing comes out, and not a 0.");
    const step = (op: string, v: Bson): DocStep => ({ op, text: writeValue(v, true) });
    return { collection, filter: "", fields: "", sort: "", skip: 0, limit: null, names: [...new Set(out.map(o => o.name.split(".")[0]!))], asksId, nulls, notes: [...notes],
      steps: [...(filter.length ? [step("$match", of(filter))] : []), step("$group", obj(["_id", id], ...all.map((t): [string, Bson] => [t.name, t.how]))), ...(having.length ? [step("$match", of(having))] : []),
        ...(sort.length ? [step("$sort", of(sort))] : []), ...(skip ? [step("$skip", { t: "int", v: skip })] : []), ...(limit !== null ? [step("$limit", { t: "int", v: limit })] : []), step("$project", shows)] };
  }

  // ---- what it shows
  const shown: { out: string; from: string; as: boolean }[] = [];
  let star = false;
  for (const c of Array.isArray(ast.columns) ? ast.columns as unknown[] : no("Say what to show, or * for everything.")) {
    if (!isObj(c)) return no("Say what to show, or * for everything.");
    only(c, "type", "expr", "as");
    const e = c.expr;
    if (isObj(e) && e.type === "column_ref" && e.column === "*") {
      const before = [e.db, e.schema, e.table].filter(x => x !== null && x !== undefined).map(x => named(x).name);
      if (before.length && before.join(".") !== own.join(".")) no(`${before.join(".")}.*${LATER} Name the field itself: ${before.join(".")}.`);
      star = true;
      continue;
    }
    if (!isField(e)) return isObj(e) && ["number", "single_quote_string", "bool", "null"].includes(String(e.type)) ? no("Only fields can be shown.") : refuse(isObj(e) ? e : {});
    const p = field(e), as = empty(c.as) ? null : named(c.as).name;
    if (as !== null && (as.includes(".") || as.startsWith("$"))) no(`${as} cannot be the name of a field here.`);
    if (as === null || as === p ? !shown.some(s => s.out === p && !s.as) : true) shown.push({ out: as ?? p, from: p, as: as !== null && as !== p });
    if (p.split(".").some(x => /^\d+$/.test(x))) notes.add(`After SELECT, a number in ${p} is the name of a field. It is the place in a list only in WHERE and ORDER BY.`);
  }
  if (star && shown.some(s => s.as)) no("A field cannot get another name beside *. Name each field you want.");
  if (star) shown.length = 0;
  const kinds = shown.filter(s => {
    const over = shown.find(o => o !== s && within(s.out, o.out));
    if (over && (over.as || s.as)) no(`Two of what is shown are called ${over.out}. Give one another name with AS.`);
    return !over;                                         // it is in what the other one shows
  });
  const fields: Field[] = kinds.map(s => ({ name: s.out, value: s.as ? { t: "string", v: `$${s.from}` } : { t: "int", v: 1 } }));
  if (fields.length && !kinds.some(s => within(s.out, "_id"))) fields.push({ name: "_id", value: { t: "int", v: 0 } });

  const { sort, nulls } = order(p => shown.find(s => s.as && s.out === p)?.from ?? p);
  return { collection, filter: text(filter), fields: text(fields), sort: text(sort), skip, limit, names: [...new Set(shown.map(s => s.out.split(".")[0]!))], asksId, nulls, notes: [...notes] };
}
