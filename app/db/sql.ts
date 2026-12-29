// The SQL behind a table's rows. Names are quoted into it and checked against
// the columns there are; what you filter by is only ever a parameter.
import type { DbCell, DbColumn, Filter, TableQuery } from "../types/db.ts";
import { FILTER_OPS, SIZES } from "./rules.ts";

export const CELL = 200;             // characters of a value that a page brings
export const WHOLE = 64 * 1024;      // the same where a row cannot be asked for again
export const SHOWN = 1024 * 1024;    // of one value, when it is opened
const BIG = 256 * 1024;              // JSON larger than this is not even begun

// How an engine writes what the two do differently. `c` is a quoted name.
export interface Dialect {
  quote(name: string): string;
  param(n: number): string;          // the nth, from 1
  text(c: string, col: DbColumn): string;
  cut(text: string, n: number): string;
  bytes(c: string): string;          // "length:hex of the first 16"
  bigJson(c: string, limit: number): string | null;   // its size when it is over that, or NULL
  like(text: string, p: string): string;
  value(p: string, col: DbColumn): string;            // a parameter, to compare with that column
  own(p: string, col: DbColumn): string;              // a parameter that is a key, compared so that its index is used
  put(p: string, col: DbColumn): string;              // a parameter, to become its value
  noValues: string;                  // a new row with every default
  key(c: string, col: DbColumn): string;              // whole, and to be given back to value()
  length(text: string): string;
  literal(v: string): string;        // to be read by a person, and never to be run by us
}

export const postgres: Dialect = {
  quote: n => `"${safe(n).replace(/"/g, '""')}"`,
  param: n => `$${n}`,
  text: c => `${c}::text`,
  cut: (t, n) => `left(${t}, ${n})`,
  bytes: c => `octet_length(${c}) || ':' || encode(substring(${c} from 1 for 16), 'hex')`,
  bigJson: (c, limit) => `CASE WHEN pg_column_size(${c}) > ${limit} THEN pg_column_size(${c})::text END`,
  like: (t, p) => `${t} ILIKE ${p} ESCAPE '!'`,
  value: (p, col) => (col.kind === "binary" ? `decode(${p}, 'hex')` : p),
  own: (p, col) => postgres.value(p, col),
  put: p => p,
  noValues: "DEFAULT VALUES",
  key: (c, col) => (col.kind === "binary" ? `encode(${c}, 'hex')` : `${c}::text`),
  length: t => `char_length(${t})::text`,
  literal: v => `'${v.replace(/'/g, "''")}'`,
};
export const mariadb: Dialect = {
  quote: n => `\`${safe(n).replace(/`/g, "``")}\``,
  param: () => "?",
  // Text is as it is: cast, the longest would come back as nothing at all.
  text: (c, col) => (/^bit\b/i.test(col.type) ? `CAST(${c} + 0 AS CHAR)`
    : /^(geometry|point|linestring|polygon|multi|geomcollection)/i.test(col.type) ? `ST_AsText(${c})`
    : col.kind === "text" ? c : `CAST(${c} AS CHAR)`),
  cut: (t, n) => `LEFT(${t}, ${n})`,
  bytes: c => `CONCAT(LENGTH(${c}), ':', LOWER(HEX(LEFT(${c}, 16))))`,
  bigJson: () => null,
  like: (t, p) => `LOWER(${t}) LIKE LOWER(${p}) ESCAPE '!'`,
  // A number given as text would be compared as a float, and lose its last digits.
  value: (p, col) => (col.kind === "binary" ? `UNHEX(${p})` : col.kind === "number" ? `CAST(${p} AS DECIMAL(65,30))` : p),
  // As a decimal, a whole number would be looked for in every row, and saving
  // would hold all of them.
  own: (p, col) => (/int/i.test(col.type) && col.kind === "number" ? `CAST(${p} AS ${/unsigned/i.test(col.type) ? "UNSIGNED" : "SIGNED"})` : mariadb.value(p, col)),
  // Read by text(), these are not what they are written as.
  put: (p, col) => (/^bit\b/i.test(col.type) ? `CAST(${p} AS UNSIGNED)`
    : /^(geometry|point|linestring|polygon|multi|geomcollection)/i.test(col.type) ? `ST_GeomFromText(${p})` : p),
  noValues: "() VALUES ()",
  key: (c, col) => (col.kind === "binary" ? `HEX(${c})` : `CAST(${c} AS CHAR)`),
  length: t => `CAST(CHAR_LENGTH(${t}) AS CHAR)`,
  literal: v => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`,
};

function safe(name: string): string {
  if (typeof name !== "string" || !name || name.includes("\0")) throw new Error("That is not a name.");
  return name;
}
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export interface Sql { sql: string; params: string[] }
// A value on its way to the server: a text, or what is in a file.
export interface FileBytes { name: string; data: Uint8Array }
export type Sent = string | FileBytes;

function find(columns: DbColumn[], name: string): DbColumn {
  const c = columns.find(x => x.name === name);
  if (!c) throw new Error(`There is no column called "${name}" any more.`);
  return c;
}

const plainly = (v: string): string => v.replace(/[!%_]/g, "!$&");
function where(d: Dialect, columns: DbColumn[], filters: Filter[], any: boolean, params: string[]): string {
  const rules = filters.map(f => {
    const col = find(columns, f.column), c = d.quote(col.name);
    if (!FILTER_OPS.includes(f.op)) throw new Error("That is not a rule.");
    if (f.op === "is NULL") return `${c} IS NULL`;
    if (f.op === "is not NULL") return `${c} IS NOT NULL`;
    const v = String(f.value ?? "");
    const add = (x: string) => { params.push(x); return d.param(params.length); };
    if (col.kind === "binary") throw new Error(`"${col.name}" is binary, and can only be looked for by whether it is NULL.`);
    if (f.op === "contains") return d.like(d.text(c, col), add(`%${plainly(v)}%`));
    if (col.kind === "number" && !NUMBER.test(v.trim())) throw new Error(`"${v}" is not a number, and "${col.name}" is.`);
    // JSON is compared as it is written: not every database can do it otherwise.
    if (col.kind === "json") return `${d.text(c, col)} ${f.op} ${add(v)}`;
    return `${c} ${f.op} ${d.value(add(col.kind === "number" ? v.trim() : v), col)}`;
  });
  return rules.length ? ` WHERE ${rules.map(r => (rules.length > 1 ? `(${r})` : r)).join(any ? " OR " : " AND ")}` : "";
}

const ROWS = "owl_rows";
const from = (d: Dialect, q: Pick<TableQuery, "schema" | "table">) => `${d.quote(q.schema)}.${d.quote(q.table)}`;

// Each column as a cell. Keyed, the whole of one can be asked for later.
const cellsOf = (d: Dialect, columns: DbColumn[], keyed: boolean): string[] => columns.map(col => {
  const c = d.quote(col.name), n = (keyed ? CELL : WHOLE) + 1;
  if (col.kind === "binary") return d.bytes(c);
  if (col.kind === "number") return d.text(c, col);
  const big = col.kind === "json" && col.type === "jsonb" ? d.bigJson(c, BIG) : null;
  const cut = d.cut(d.text(c, col), n);
  // Marked by a character that is never in JSON as it is.
  return big ? `CASE WHEN ${big} IS NOT NULL THEN chr(1) || ${big} ELSE ${cut} END` : cut;
});

// A page, and for each row its key after the cells. One row more than a page
// is asked for, which is how it is known that there is another.
export function pageSql(d: Dialect, q: TableQuery, columns: DbColumn[]): Sql {
  if (!Number.isInteger(q.page) || q.page < 0) throw new Error("There is no such page.");
  if (!SIZES.some(n => n === q.size)) throw new Error("That is not a size a page can have.");
  const params: string[] = [], keys = columns.filter(c => c.key);
  const cells = cellsOf(d, columns, keys.length > 0);
  const rule = where(d, columns, q.filters, q.any, params);
  // Without an order a page can repeat a row of the last one, or miss it. Each
  // is named as the table's own: by itself it would be the text selected above,
  // and 10 would come before 2.
  const own = (name: string) => `${ROWS}.${d.quote(name)}`;
  const order = [...(q.sort ? [`${own(find(columns, q.sort.column).name)}${q.sort.desc ? " DESC" : ""}`] : []),
                 ...keys.filter(k => k.name !== q.sort?.column).map(k => own(k.name))];
  return { params, sql: `SELECT ${[...cells, ...keys.map(k => d.key(d.quote(k.name), k))].join(", ")} FROM ${from(d, q)} AS ${ROWS}${rule}` +
    `${order.length ? ` ORDER BY ${order.join(", ")}` : ""} LIMIT ${q.size + 1} OFFSET ${q.page * q.size}` };
}

// The same page as somebody would write it, with the values in it. Only ever
// shown: what is run has them apart.
export function shownSql(d: Dialect, q: TableQuery, columns: DbColumn[]): string {
  const params: string[] = [];
  const said = where({ ...d, param: n => d.literal(params[n - 1]), value: (p, col) => (col.kind === "number" ? p.slice(1, -1) : p) },
    columns, q.filters, q.any, params).replace(/^ WHERE /, "\nWHERE ").replace(/\) (AND|OR) \(/g, ")\n  $1 (");
  const keys = columns.filter(c => c.key).map(c => d.quote(c.name));
  const order = q.sort ? `${d.quote(q.sort.column)}${q.sort.desc ? " DESC" : ""}` : keys.join(", ");
  return `SELECT * FROM ${from(d, q)}${said}${order ? `\nORDER BY ${order}` : ""}\nLIMIT ${q.size}${q.page ? ` OFFSET ${q.page * q.size}` : ""};`;
}

// ---- the row a value points to ------------------------------------------------
// The column that says best which row it is, for somebody who does not know the
// keys by heart. Never one that sounds like a secret.
export function labelOf(columns: DbColumn[], column: string): DbColumn | null {
  const rank = (n: string) => (/^(full_?|display_?)?(name|title|label)$/i.test(n) ? 0 : /(name|title|label)$/i.test(n) ? 1 : /^(code|slug|e?mail|login|sku|subject|description)$/i.test(n) ? 2 : 3);
  return columns.filter(c => c.kind === "text" && c.name !== column && !/pass|secret|token|hash|salt|key$/i.test(c.name)).sort((a, b) => rank(a.name) - rank(b.name))[0] || null;
}
export const LOOKS = 20;
const LABEL = 80;
// `how`: that very value, the ones that have the text in them, or the first there are.
export function lookSql(d: Dialect, t: Pick<TableQuery, "schema" | "table">, columns: DbColumn[], column: string, how: { is: string } | { has: string } | null): Sql {
  const col = find(columns, column), label = labelOf(columns, column), own = (c: DbColumn) => `${ROWS}.${d.quote(c.name)}`, params: string[] = [];
  if (col.kind === "binary") throw new Error(`"${col.name}" is binary, and cannot be looked for.`);
  const add = (x: string) => { params.push(x); return d.param(params.length); };
  const rule = !how ? `${own(col)} IS NOT NULL` : "is" in how ? `${own(col)} = ${d.own(add(how.is), col)}`
    : [d.like(d.text(own(col), col), add(`${plainly(how.has)}%`)), ...(label ? [d.like(d.text(own(label), label), add(`%${plainly(how.has)}%`))] : [])].join(" OR ");
  return { params, sql: `SELECT ${d.text(own(col), col)}, ${label ? d.cut(d.text(own(label), label), LABEL) : "NULL"} FROM ${from(d, t)} AS ${ROWS} WHERE ${rule} ORDER BY ${own(col)} LIMIT ${LOOKS + 1}` };
}

export function countSql(d: Dialect, q: TableQuery, columns: DbColumn[]): Sql {
  const params: string[] = [];
  const rule = where(d, columns, q.filters, q.any, params);
  return { params, sql: `SELECT ${d.text("COUNT(*)", { name: "", type: "bigint", kind: "number", key: false })} FROM ${from(d, q)}${rule}` };
}

// One value of one row: `what` is given the column and says what to select.
export function valueSql(d: Dialect, q: TableQuery, columns: DbColumn[], column: string, key: string[], what: (c: string, col: DbColumn) => string): Sql {
  const col = find(columns, column), params: string[] = [];
  const rule = byKey(d, columns, key, params);
  return { params, sql: `SELECT ${what(d.quote(col.name), col)} FROM ${from(d, q)}${rule}` };
}
function byKey(d: Dialect, columns: DbColumn[], key: string[], params: Sent[]): string {
  const keys = columns.filter(c => c.key);
  if (!keys.length || keys.length !== key.length) throw new Error("That row cannot be found again.");
  return ` WHERE ${keys.map((k, i) => { params.push(String(key[i])); return `${d.quote(k.name)} = ${d.own(d.param(params.length), k)}`; }).join(" AND ")}`;
}

// ---- saving rows -----------------------------------------------------------
type Table = Pick<TableQuery, "schema" | "table">;
// A row as a page shows it, then the whole of `full`, held until the end of the
// transaction so that nobody changes it in between.
export function heldSql(d: Dialect, t: Table, columns: DbColumn[], key: string[], full: string[]): Sql {
  const params: string[] = [], rule = byKey(d, columns, key, params);
  const more = full.map(n => { const col = find(columns, n); return d.text(d.quote(col.name), col); });
  return { params, sql: `SELECT ${[...cellsOf(d, columns, true), ...more].join(", ")} FROM ${from(d, t)}${rule} FOR UPDATE` };
}

export interface Change { sql: string; params: (string | Uint8Array)[]; shown: string }
// Twice the same: with the values apart, which is run, and with them in it.
function both(d: Dialect, make: (d: Dialect, params: Sent[]) => string): Change {
  const params: Sent[] = [], said: Sent[] = [];
  // Bytes are told by the file they come from. Nobody could read them, and the
  // SQL does not run without them, so nothing else is put in by mistake.
  const told = (v: Sent) => (typeof v === "string" ? d.literal(v) : `/* ${v.name.replace(/\*\/|[\x00-\x1f]/g, "_")}, ${v.data.length.toLocaleString("en")} bytes */`);
  const number = (p: string, col: DbColumn) => (col.kind === "number" && NUMBER.test(p.slice(1, -1)) ? p.slice(1, -1) : null);
  const spoken: Dialect = { ...d, param: n => told(said[n - 1]), own: (p, col) => number(p, col) ?? (col.kind === "binary" ? d.own(p, col) : p),
                            put: (p, col) => number(p, col) ?? d.put(p, col) };
  const sql = make(d, params);
  return { sql, params: params.map(p => (typeof p === "string" ? p : p.data)), shown: `${make(spoken, said)};` };
}
const newValue = (d: Dialect, col: DbColumn, v: Sent | null, params: Sent[]): string => {
  if (v === null) return "NULL";
  if (typeof v === "object") {
    if (col.kind !== "binary") throw new Error(`"${col.name}" is not binary, so a file cannot be put in it.`);
    params.push(v);
    return d.put(d.param(params.length), col);
  }
  if (typeof v !== "string") throw new Error("That is not a value.");
  if (col.kind === "binary") throw new Error(`"${col.name}" is binary, and cannot be typed.`);
  params.push(v);
  return d.put(d.param(params.length), col);
};
export const deleteSql = (d: Dialect, t: Table, columns: DbColumn[], key: string[]): Change =>
  both(d, (d, params) => `DELETE FROM ${from(d, t)}${byKey(d, columns, key, params)}`);
export function updateSql(d: Dialect, t: Table, columns: DbColumn[], { key, set }: { key: string[]; set: Record<string, Sent | null> }): Change {
  const all = Object.entries(set);
  if (!all.length) throw new Error("There is nothing to change in that row.");
  return both(d, (d, params) => {
    const put = all.map(([n, v]) => { const col = find(columns, n); return `${d.quote(col.name)} = ${newValue(d, col, v, params)}`; }).join(", ");
    return `UPDATE ${from(d, t)} SET ${put}${byKey(d, columns, key, params)}`;
  });
}
export const insertSql = (d: Dialect, t: Table, columns: DbColumn[], row: Record<string, Sent | null>): Change => both(d, (d, params) => {
  const all = Object.entries(row).map(([n, v]) => { const col = find(columns, n); return [d.quote(col.name), newValue(d, col, v, params)]; });
  return `INSERT INTO ${from(d, t)} ${all.length ? `(${all.map(x => x[0]).join(", ")}) VALUES (${all.map(x => x[1]).join(", ")})` : d.noValues}`;
});

// A cell as it came, made into one to show.
export function toCell(v: string | null, col: DbColumn): DbCell {
  if (v === null) return null;
  if (col.kind === "binary") { const at = v.indexOf(":"); return { bytes: Number(v.slice(0, at)), head: v.slice(at + 1) }; }
  if (v.charCodeAt(0) === 1 && col.kind === "json") return { big: Number(v.slice(1)) };
  // In characters, as the database counts them.
  if (v.length <= CELL) return v;
  const chars = [...v.slice(0, 2 * CELL + 2)];
  return chars.length > CELL ? { cut: chars.slice(0, CELL).join("") } : v;
}
