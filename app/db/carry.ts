// Taking a table to another place: which type it gets there, and how each value
// is read here and written there. Values go as text, which is exact, and bytes
// as hex. What is lost on the way is said, never left out in silence.
import type { SqlEngine } from "../types/settings.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { piece, type Column, type Table } from "./ddl.ts";
import { mariadb, postgres } from "./sql.ts";

// `types`: those the server has, for its own ones. Without a schema, names go by themselves, for a file.
export interface End { product: SqlProduct; schema: string | null; types: string[] }
export const engineOf = (p: SqlProduct): SqlEngine => (p === "PostgreSQL" ? "postgres" : "mariadb");
const dialectOf = (p: SqlProduct) => (p === "PostgreSQL" ? postgres : mariadb);

export type Class = "bool" | "int" | "number" | "real" | "double" | "text" | "bytes" | "stamptz" | "stamp" | "date" | "time" | "json" | "uuid" | "bit" | "money" | "shape" | "vector" | "array" | "other";
const PG: [RegExp, Class][] = [[/\[\]$/, "array"], [/^boolean$/, "bool"], [/^(smallint|integer|bigint|oid8?)$/, "int"], [/^numeric/, "number"], [/^real$/, "real"], [/^double precision$/, "double"], [/^bytea$/, "bytes"],
  [/^(text|character|citext|name|bpchar|"char")/, "text"], [/^timestamp.* with time zone$/, "stamptz"], [/^timestamp/, "stamp"], [/^date$/, "date"], [/^time(\(\d\))? without/, "time"], [/^jsonb?$/, "json"], [/^uuid$/, "uuid"], [/^bit/, "bit"], [/^money$/, "money"]];
const MY: [RegExp, Class][] = [[/^tinyint\(1\)$/, "bool"], [/^((tiny|small|medium|big)?int|year)/, "int"], [/^decimal/, "number"], [/^float/, "real"], [/^double/, "double"], [/(blob|binary)/, "bytes"], [/^((tiny|medium|long)?text|(var)?char|enum|set)/, "text"],
  [/^timestamp/, "stamptz"], [/^datetime/, "stamp"], [/^date$/, "date"], [/^time/, "time"], [/^json/, "json"], [/^uuid/, "uuid"], [/^bit/, "bit"], [/^(geometry|point|linestring|polygon|multi\w+|geom\w*collection)/, "shape"], [/^vector/, "vector"]];
export const classOf = (e: SqlEngine, type: string): Class => (e === "postgres" ? PG : MY).find(([like]) => like.test(type.toLowerCase()))?.[1] || "other";

// ---- values ------------------------------------------------------------------
// The SQL that reads one, and the SQL it is put into, with a ? for it. A string is why not.
export function carry(source: SqlProduct, type: string, target: SqlProduct, into: string): { read: (quoted: string) => string; write: string } | string {
  const from = engineOf(source), to = engineOf(target), a = classOf(from, type), b = classOf(to, into), pg = to === "postgres";
  const bytes = (c: Class) => c === "bytes" || c === "shape", write = b === "bytes" ? (pg ? "decode(?, 'hex')" : "UNHEX(?)") : b === "shape" || (a === "vector" && b === "vector") ? "UNHEX(?)" : b === "vector" ? (target === "MySQL" ? "STRING_TO_VECTOR(?)" : "VEC_FromText(?)") : b === "bit" && !pg ? "CAST(? AS UNSIGNED)" : "?";
  if (bytes(a) && !bytes(b)) return "it has bytes in the source, and not in the destination";
  if ((b === "shape" && a !== "shape") || (b === "bytes" && !bytes(a) && a !== "text")) return "it has bytes in the destination, and not in the source";
  if (from === "postgres") {
    const read = (q: string) => (a === "bytes" ? `encode(${q}, 'hex')` : b === "bytes" ? `encode(convert_to(${q}::text, 'UTF8'), 'hex')`
      : a === "bool" && !(pg && (b === "bool" || b === "text")) ? `${q}::int::text` : a === "stamptz" && !(pg && b === "stamptz") ? `(${q} AT TIME ZONE 'UTC')::text`
      : a === "array" && b !== "array" ? `to_jsonb(${q})::text` : a === "money" ? `${q}::numeric::text`
      // Its shortest form can be a hair above the most that a float takes there.
      : a === "real" && !pg ? `${q}::float8::text` : `${q}::text`);
    return { read, write };
  }
  const read = (q: string) => (a === "bytes" || (a === "vector" && b === "vector") ? `HEX(${q})` : a === "vector" ? `${source === "MySQL" ? "VECTOR_TO_STRING" : "VEC_ToText"}(${q})` : a === "shape" ? (b === "shape" ? `HEX(${q})` : `HEX(ST_AsWKB(${q}))`) : b === "bytes" ? `HEX(CONVERT(${q} USING utf8mb4))`
    : pg && b === "bool" ? `CASE WHEN ${q} IS NULL THEN NULL WHEN ${q} + 0 <> 0 THEN 'true' ELSE 'false' END` : a === "bit" ? `${q} + 0`
    // As it is shown, it has six digits.
    : a === "real" ? `${q} + 0e0` : q);
  return { read, write };
}

// ---- types -------------------------------------------------------------------
const BUILT_IN = /^(interval|time|inet|cidr|macaddr8?|xml|tsvector|tsquery|point|line|lseg|box|path|polygon|circle|(int4|int8|num|ts|tstz|date)(multi)?range|pg_lsn|jsonpath|xid8?|regclass|bit)\b/;
export const isKnown = (type: string): boolean => classOf("postgres", type) !== "other" || BUILT_IN.test(type);
const size = (type: string): number | null => { const m = /\((\d+)/.exec(type); return m ? Number(m[1]) : null; };
// `own`: a type that the other side does not know. `only`: the values that a rule holds it to.
interface Typed { type: string; say?: string; own?: true; only?: string[] }
export const literal = (v: string, my: boolean): string => `'${(my ? v.replace(/\\/g, "\\\\") : v).replace(/'/g, "''")}'`;
// What MariaDB and MySQL wrote between quotes.
const unsaid = (v: string): string => v.replace(/''|\\([\s\S])/g, (_m, c?: string) => (c === undefined ? "'" : c === "n" ? "\n" : c === "t" ? "\t" : c === "r" ? "\r" : c === "0" ? "\0" : c));
export const valuesOf = (type: string): string[] => (/^enum\s*\(/i.test(type) ? [...type.matchAll(/'((?:[^'\\]|''|\\[\s\S])*)'/g)].map(m => unsaid(m[1])) : []);

// What a MariaDB before 10.7 has for a uuid, and one before 10.10 for an address. A
// file can go to any version, so for that nothing is known to be missing.
const lacks = (to: End, type: string): boolean => to.product === "MariaDB" && to.schema !== null && !to.types.includes(type);
const instead = (type: string): Typed => { const as = type === "uuid" ? "varchar(36)" : "varchar(45)"; return { type: as, say: `becomes ${as}, as this version of MariaDB has no type ${type}.` }; };

// `held`: in a key or an index, which MariaDB and MySQL cannot make of long text.
export function typeFor(c: Pick<Column, "name" | "type" | "auto" | "values">, from: SqlProduct, to: End, held: boolean): Typed {
  const t = c.type, low = t.toLowerCase(), cls = classOf(engineOf(from), t), n = size(t);
  if (from === "PostgreSQL" && to.product === "PostgreSQL") {
    const bare = low.replace(/\[\]$/, ""), inner = classOf("postgres", bare);
    if ((inner !== "other" && bare !== "citext") || BUILT_IN.test(bare) || to.types.some(x => x.toLowerCase() === bare.replace(/\(.*$/, ""))) return { type: t };
    return { type: `text${/\[\]$/.test(low) ? "[]" : ""}`, own: true, say: `becomes text${c.values ? " that takes only the same values" : ""}, as the destination has no type ${bare}.`, ...(c.values ? { only: c.values } : {}) };
  }
  if (from !== "PostgreSQL" && to.product !== "PostgreSQL") {
    if (/^(uuid|inet[46])$/.test(low) && lacks(to, low)) return instead(low);
    if (from === to.product || !/^(uuid|inet[46]|xmltype)$/.test(low)) return { type: t };
    if (low === "xmltype") return to.product === "MySQL" ? { type: "longtext", say: "becomes text, as MySQL has no type for XML." } : { type: t };
    return low === "uuid" ? { type: "char(36)", say: "becomes char(36)." } : to.product === "MySQL" ? { type: "varchar(45)", say: "becomes varchar(45)." } : { type: t };
  }
  if (to.product !== "PostgreSQL") {
    const text = (say?: string): Typed => (held ? { type: "varchar(255)", say: `${say ? `${say.replace(/\.$/, "")}, as ` : "becomes "}varchar(255), since ${to.product} cannot index long text. A longer value stops the copy.` } : { type: "longtext", ...(say ? { say } : {}) });
    // They take the spaces off the end of a value, so one that has some stays as text.
    if (c.values && c.values.length && !c.values.some(v => / $/.test(v))) return { type: `enum(${c.values.map(v => literal(v, true)).join(",")})` };
    switch (cls) {
      case "bool": return { type: "tinyint(1)" };
      case "int": return { type: low === "integer" ? "int" : low === "oid" ? "bigint" : low === "oid8" ? "bigint unsigned" : low };
      case "number": {
        const [, p, s] = /\((\d+)(?:,(-?\d+))?\)/.exec(low) || [];
        if (!p) return { type: "decimal(65,30)", say: "becomes decimal(65,30), so more than 30 digits after the point are rounded." };
        if (Number(p) <= 65 && Number(s || 0) >= 0 && Number(s || 0) <= 30) return { type: `decimal(${p},${s || 0})` };
        return { type: `decimal(65,${Math.max(0, Math.min(30, Number(s || 0)))})`, say: `is numeric(${p},${s || 0}) in the source, which does not fit whole. More digits after the point are rounded.` };
      }
      case "real": return { type: "float" };
      case "double": return { type: "double" };
      case "bytes": return held ? { type: "varbinary(255)", say: "becomes varbinary(255), since it is in an index. A longer value stops the copy." } : { type: "longblob" };
      case "stamptz": return { type: `datetime(${n ?? 6})`, say: "keeps no time zone in the destination, so its times are stored in UTC." };
      case "stamp": return { type: `datetime(${n ?? 6})` };
      case "date": return { type: "date" };
      case "time": return { type: `time(${n ?? 6})` };
      case "json": return { type: "json", ...(to.product === "MySQL" ? { say: "MySQL keeps the numbers in json as doubles, so long ones can lose digits." } : {}) };
      case "array": return { type: "json", say: "is a list in the source, and becomes json." };
      case "uuid": return lacks(to, "uuid") ? instead("uuid") : to.product === "MariaDB" ? { type: "uuid" } : { type: "char(36)" };
      case "money": return { type: "decimal(19,2)" };
      case "text": return n && /^character varying/.test(low) && n <= (held ? 768 : 16383) ? { type: `varchar(${n})` } : n && /^character\(/.test(low) && n <= 255 ? { type: `char(${n})` } : text();
      default: return text(`is ${low} in the source, and is kept as text.`);
    }
  }
  const un = /unsigned/.test(low);
  switch (cls) {
    case "bool": return { type: "boolean", say: "becomes boolean, so any number but 0 is true." };
    case "int": {
      if (/^year/.test(low)) return { type: "smallint" };
      if (/^bigint/.test(low)) return un && !c.auto ? { type: "numeric(20,0)" } : { type: "bigint" };
      return { type: /^int/.test(low) ? (un ? "bigint" : "integer") : /^mediumint/.test(low) || (un && /^small/.test(low)) ? "integer" : "smallint" };
    }
    case "number": { const m = /\(\d+(,\d+)?\)/.exec(low); return { type: `numeric${m ? m[0] : ""}` }; }
    case "real": return { type: "real" };
    case "double": return { type: "double precision" };
    case "bytes": return { type: "bytea" };
    case "stamptz": return { type: `timestamp(${n ?? 0}) with time zone` };
    case "stamp": return { type: `timestamp(${n ?? 0}) without time zone` };
    case "date": return { type: "date" };
    case "time": return { type: `time(${n ?? 0}) without time zone` };
    case "json": return { type: "jsonb" };
    case "uuid": return { type: "uuid" };
    case "bit": return { type: "numeric(20,0)", say: "becomes a number." };
    case "shape": return { type: "bytea", say: "becomes bytes (WKB)." };
    case "text": return /^enum/.test(low) && valuesOf(t).length ? { type: "text", say: "becomes text that takes only the same values.", only: valuesOf(t) } : /^(enum|set)/.test(low) ? { type: "text", say: `becomes text, so any value fits.` } : n && /^varchar/.test(low) ? { type: `character varying(${n})` } : n && /^char/.test(low) ? { type: `character(${n})` } : { type: "text" };
    case "vector": return { type: "text", say: `becomes text, as a list of its numbers${from === "MySQL" ? " with six digits each" : ""}.` };
    default: return low === "xmltype" ? { type: "xml" } : /^inet/.test(low) ? { type: "inet" } : { type: "text", say: `is ${low} in the source, and is kept as text.` };
  }
}

// ---- defaults ----------------------------------------------------------------
// In the other engine's words, or null when it cannot be said there.
export function defaultFor(v: string, from: SqlEngine, to: SqlEngine, type: string): string | null {
  let s = v.trim();
  if (from === "postgres") for (let was = ""; was !== s;) { was = s; s = s.replace(/::[\w ."]+(\(\d+(,\d+)?\))?(\[\])?$/, "").replace(/^\(([^()]*)\)$/, "$1").trim(); }
  if (!s || /^null$/i.test(s)) return "";
  const b = classOf(to, type), my = to === "mariadb";
  if (/^(now\(\)|(current_timestamp|localtimestamp)(\(\d?\))?)$/i.test(s)) return b === "stamp" || b === "stamptz" ? (my ? `CURRENT_TIMESTAMP(${size(type) ?? 0})` : "CURRENT_TIMESTAMP") : null;
  const bits = /^b'([01]+)'$/i.exec(s), text = /^'((?:[^'\\]|''|\\[\s\S])*)'$/.exec(s);
  let value: string;
  if (bits) value = String(BigInt(`0b${bits[1]}`));
  else if (/^(true|false)$/i.test(s)) value = b === "bool" ? (/^t/i.test(s) ? "1" : "0") : s.toLowerCase();
  else if (/^[+-]?\d+(\.\d+)?$/.test(s)) value = s;
  else if (text) value = from === "postgres" ? text[1].replace(/''/g, "'") : unsaid(text[1]);
  else return null;
  if (b === "bool") return /^(1|t|true)$/i.test(value) ? (my ? "1" : "true") : /^(0|f|false)$/i.test(value) ? (my ? "0" : "false") : null;
  if (b === "bytes" || b === "shape" || b === "array") return null;
  const said = /^[+-]?\d+(\.\d+)?$/.test(value) && !text ? value : literal(value, my);
  // A long text takes its default in brackets only.
  return my && /^(longtext|json)/.test(type) ? `(${said})` : said;
}

// ---- a table as it is made there -----------------------------------------------
const LONGEST = 63;
export function short(name: string): string {
  const letters = [...name];
  while (Buffer.byteLength(letters.join("")) > LONGEST) letters.pop();
  return letters.join("");
}
const AFTER = /^(COMMENT|ON UPDATE)\b/i;
export interface MadeTable { create: string[]; indexes: string[]; columns: { name: string; type: string }[]; auto: string | null; say: string[] }

export function makeTable(t: Table, from: SqlProduct, to: End, name: string, was: string): MadeTable {
  const d = dialectOf(to.product), my = to.product !== "PostgreSQL", one = from === to.product, near = engineOf(from) === engineOf(to.product), say: string[] = [];
  const at = `${to.schema === null ? "" : `${d.quote(to.schema)}.`}${d.quote(name)}`, list = (names: string[]) => names.map(n => d.quote(n)).join(", ");
  const key = t.indexes.find(i => i.key), keys = key?.columns || t.columns.filter(c => c.key).map(c => c.name);
  const others = t.indexes.filter(i => !i.key), held = new Set([...keys, ...others.flatMap(i => i.columns || [])]), strict = new Set([...keys, ...others.filter(i => i.unique).flatMap(i => i.columns || []), ...t.columns.filter(c => c.fk).map(c => c.name)]);
  const columns: MadeTable["columns"] = [], lines: string[] = [], comments: string[] = [];
  let auto: string | null = null;
  for (const c of t.columns) {
    const { type, say: more, own, only } = typeFor(c, from, to, held.has(c.name));
    if (more) say.push(`${c.name}: ${more}`);
    piece(type, my, "type");
    columns.push({ name: c.name, type });
    const counts = !!c.auto || /^nextval\(/i.test(c.default), first = keys[0] === c.name || others.some(i => i.columns?.[0] === c.name);
    const numbers = counts && !auto && classOf(engineOf(to.product), type) === "int" && (!my || first);
    if (numbers) auto = c.name;
    else if (counts) say.push(`${c.name}: is not numbered by the destination.`);
    let value: string | null = "";
    if (c.fixed) say.push(`${c.name}: ${/worked out/.test(c.fixed) ? "its values are copied, but not worked out by the destination." : "only its type is copied, as OwlShell cannot read all of it."}`);
    else if (!counts && c.default) {
      value = near && !own ? c.default : defaultFor(c.default, engineOf(from), engineOf(to.product), type);
      if (value === null) say.push(`${c.name}: its default, ${c.default}, is not copied.`);
      else piece(value.replace(/\s+on\s+update\b.*$/i, ""), my, "default");
    }
    const kept = (near && my && !c.fixed ? (c.after || []).filter(x => AFTER.test(x)) : []);
    const letters = one && my ? (c.before || []).join(" ") : one && c.collation && !own ? `COLLATE ${c.collation}`
      : my && !near && (strict.has(c.name) || c.values) && classOf("mariadb", type) === "text" ? "CHARACTER SET utf8mb4 COLLATE utf8mb4_bin" : "";
    if (!near && (c.after || []).some(x => /^ON UPDATE/i.test(x))) say.push(`${c.name}: is not set again on each change in the destination.`);
    lines.push([d.quote(c.name), type, letters, numbers && !my ? "GENERATED BY DEFAULT AS IDENTITY" : "", c.nullable && !c.key ? (my && /^timestamp\b/i.test(type) ? "NULL" : "") : "NOT NULL",
      numbers && my ? "AUTO_INCREMENT" : "", value ? `DEFAULT ${value}` : "", ...kept, only ? `CHECK (${d.quote(c.name)} IN (${only.map(v => literal(v, my)).join(", ")}))` : "", my && !near && c.comment ? `COMMENT ${literal(c.comment, true)}` : ""].filter(Boolean).join(" "));
    if (!my && c.comment) comments.push(`COMMENT ON COLUMN ${at}.${d.quote(c.name)} IS ${literal(c.comment, false)}`);
  }
  // Of a part of a text: said again as it was, where the words are the same.
  if (keys.length || key) lines.push(`PRIMARY KEY (${key && !key.columns && near ? key.shown : list(keys)})`);
  const indexes: string[] = [], inline = my && auto && keys[0] !== auto;
  for (const i of others) {
    const plain = i.columns && (i.method === "btree" || near);
    if (!plain) { say.push(`The index ${i.name} is not copied, as there is more to it than OwlShell can write.`); continue; }
    // On PostgreSQL the names of indexes are shared by all tables of a schema.
    const as = short(name === was && near ? i.name : i.name.includes(was) ? i.name.replace(was, name) : my ? i.name : `${name}_${i.name}`);
    const special = my && !/^(btree|hash)$/.test(i.method) ? `${i.method.toUpperCase()} ` : "", how = !my && i.method !== "btree" ? ` USING ${d.quote(i.method)}` : "", unique = i.unique && !special ? "UNIQUE " : "";
    // MariaDB numbers a column only when it has an index from the start.
    if (inline && i.columns![0] === auto && !lines.some(l => l.startsWith("UNIQUE INDEX") || l.startsWith("INDEX"))) lines.push(`${unique}INDEX ${d.quote(as)} (${list(i.columns!)})`);
    else indexes.push(`CREATE ${unique}${special}INDEX ${d.quote(as)} ON ${at}${how} (${list(i.columns!)})`);
  }
  const options = !my ? "" : one && t.options ? ` ${t.options}` : near ? "" : " DEFAULT CHARSET=utf8mb4";
  return { create: [`CREATE TABLE ${at} (\n${lines.map(l => `  ${l}`).join(",\n")}\n)${options}`, ...comments], indexes, columns, auto, say };
}

// Past the highest number that is there now, and never back.
export function passNumbers(schema: string | null, table: string, column: string): string {
  const d = postgres, own = `${schema === null ? "" : `${d.quote(schema)}.`}${d.quote(table)}`, c = d.quote(column);
  return `SELECT setval(s, m) FROM (SELECT pg_get_serial_sequence(${literal(own, false)}, ${literal(column, false)})::regclass AS s, (SELECT max(${c}) FROM ${own}) AS m) x WHERE m > COALESCE(pg_sequence_last_value(s), 0)`;
}
