// The SQL that changes how a table is made, for each engine. Names are quoted
// into it. A type and a default are SQL that you typed, so they go in as they
// are, once they are seen to be one piece that cannot end the statement.
import type { ColumnShape, IndexShape, SequenceMade, SequenceShape, Structure, TableShape, ViewMade, ViewShape, StructureColumn, StructureIndex } from "../types/db.ts";
import type { SqlEngine } from "../types/settings.ts";
import { mariadb, postgres, type Dialect } from "./sql.ts";
import { split } from "./statements.ts";

export interface Column extends StructureColumn {
  collation?: string;               // PostgreSQL: one of its own, quoted
  values?: string[];                // PostgreSQL: all that its enum has, in their order
  before?: string[];                // MariaDB and MySQL: what else was said of it,
  after?: string[];                 // ahead of NOT NULL and DEFAULT, and behind them
}
export interface Index extends StructureIndex {
  constraint?: boolean;             // PostgreSQL: made by a UNIQUE rule, and goes with it
  uses: string[];                   // every column it needs, those in expressions too
}
// A table as its adapter reads it. The window knows less of it.
export interface Table extends Omit<Structure, "columns" | "indexes"> { columns: Column[]; indexes: Index[]; options?: string }     // MariaDB and MySQL: the letters of its texts
export interface Schema { schema: string }
export interface At extends Schema { table: string }
export interface View extends ViewMade {
  head?: string;                    // what else was said of it, ahead of its name,
  names?: string;                   // behind it,
  tail?: string;                    // and behind its query
}
export interface Ddl {
  view(at: Schema, was: View | null, to: ViewShape): string[];
  sequence(at: Schema, was: SequenceMade | null, to: SequenceShape): string[];
  table(at: Schema, to: TableShape): string[];
  dropView(at: Schema, name: string, was: View): string[];
  dropSequence(at: Schema, name: string): string[];
  dropTable(at: Schema, name: string): string[];         // never with CASCADE, which takes what nobody was shown
  truncate(at: Schema, name: string): string[];
  backup(at: Schema, name: string, as: string): string[];     // its rows, in a table beside it
  column(at: At, was: Column | null, to: ColumnShape): string[];
  index(at: At, was: Index | null, to: IndexShape): string[];
  drop(at: At, kind: "column" | "index", was: Column | Index): string[];
}

// ---- reading SQL -------------------------------------------------------------
// Where what begins at `i` ends: a text, a name, a comment, all of a bracket, or a word.
function past(s: string, i: number, my: boolean): number {
  const c = s[i];
  if (c === "'" || c === '"' || (my && c === "`")) {
    const slash = my ? c !== "`" : c === "'" && /(^|[^\w$])e$/i.test(s.slice(Math.max(0, i - 2), i));
    for (let j = i + 1; j < s.length; j++) {
      if (slash && s[j] === "\\") j++;
      else if (s[j] === c) { if (s[j + 1] === c) j++; else return j + 1; }
    }
    throw new Error("A quote is not closed.");
  }
  if (s.startsWith("/*", i)) {
    const end = s.indexOf("*/", i + 2);
    if (end < 0) throw new Error("A comment is not closed.");
    return end + 2;
  }
  if (c === "(") {
    for (let j = i + 1; j < s.length;) { if (s[j] === ")") return j + 1; j = past(s, j, my); }
    throw new Error("A bracket is not closed.");
  }
  if (/[\s,;)#]/.test(c)) return i + 1;
  let j = i + 1;
  while (j < s.length && !/[\s,;()'"`#]/.test(s[j]) && !s.startsWith("/*", j)) j++;
  return j;
}
interface Token { text: string; at: number; end: number }
function tokens(s: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < s.length;) {
    const end = past(s, i, true);
    if (s.slice(i, end).trim()) out.push({ text: s.slice(i, end), at: i, end });
    i = end;
  }
  return out;
}

// What somebody typed as a type or a default, if it is one of those and no more.
export function piece(text: string, my: boolean, what: string): string {
  const s = String(text).trim(), no = (why: string) => new Error(`The ${what} cannot have ${why} in it.`);
  let deep = 0;
  if (s.includes("\0")) throw no("that");
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === ";") throw no("a ;");
    if (s.startsWith("--", i) || s.startsWith("/*", i) || (my && c === "#")) throw no("a comment");
    if (c === "," && !deep) throw no("a comma outside of brackets");
    if (c === "(") { deep++; i++; continue; }
    if (c === ")") { if (--deep < 0) throw no("a bracket that was not opened"); i++; continue; }
    // A minus sign ends a word here, or it could hide the second of a comment.
    const end = c === "-" ? i + 1 : past(s, i, my), word = s.slice(i, end), dash = /^['"`]/.test(word) ? -1 : word.indexOf("--");
    if (dash >= 0) throw no("a comment");
    if (!my && /^[^'"]*\$\w*\$/.test(word)) throw no("a $ quote");
    i = end;
  }
  if (deep) throw new Error("A bracket is not closed.");
  return s;
}

const textual = (type: string): boolean => /^((tiny|medium|long)?text|n?(var)?char|character|citext|bpchar|enum|set)\b/i.test(type);
const said = (type: string): boolean => /\b(collate|character\s+set|charset)\b/i.test(type);
const table = (d: Dialect, at: At): string => `${d.quote(at.schema)}.${d.quote(at.table)}`;
const list = (d: Dialect, names: string[]): string => names.map(n => d.quote(n)).join(", ");

function askedOf(to: ColumnShape, my: boolean): { type: string; value: string } {
  const type = piece(to.type, my, "type");
  if (!type) throw new Error("A column needs a type.");
  return { type, value: piece(to.default, my, "default") };
}
// What an index is to be, and whether that needs a new one.
function indexOf(was: Index | null, to: IndexShape, methods: RegExp): { columns: string[]; again: boolean } {
  if (was?.key) throw new Error("The primary key cannot be changed here.");
  if (was && !was.columns) {
    if (to.columns) throw new Error("There is more to this index than the form has, so only its name can be changed here.");
    return { columns: [], again: false };
  }
  if (!to.columns?.length) throw new Error("An index needs a column.");
  if (!methods.test(to.method)) throw new Error("That is not a kind of index.");
  return { columns: to.columns, again: !was || was.columns!.join("\0") !== to.columns.join("\0") || was.unique !== to.unique || was.method !== to.method };
}

// ---- what is beside the tables ---------------------------------------------------
const named = (d: Dialect, at: Schema, name: string): string => `${d.quote(at.schema)}.${d.quote(name)}`;
function queryOf(to: ViewShape, engine: SqlEngine): string {
  const all = split(to.query, engine);
  if (all.length !== 1) throw new Error(all.length ? "A view is one query, and this is several statements." : "A view needs a query.");
  return all[0];
}
// Only what is different, or all of it for a new one.
function sequenceParts(was: SequenceMade | null, to: SequenceShape, no: { cycle: string }): string {
  for (const [v, what, may] of [[to.next ?? "", "next value", to.next === null], [to.step, "step", false], [to.min, "lowest value", true], [to.max, "highest value", true]] as const)
    if (!(may && !v) && !/^[+-]?\d{1,40}$/.test(v)) throw new Error(`The ${what} has to be a whole number.`);
  return [(!was || to.step !== was.step) && `INCREMENT BY ${to.step}`,
          (was ? to.min !== was.min : to.min) && (to.min ? `MINVALUE ${to.min}` : "NO MINVALUE"),
          (was ? to.max !== was.max : to.max) && (to.max ? `MAXVALUE ${to.max}` : "NO MAXVALUE"),
          to.next !== null && `${was ? "RESTART" : "START"} WITH ${to.next}`,
          (was ? to.cycle !== was.cycle : to.cycle) && (to.cycle ? "CYCLE" : no.cycle)].filter(Boolean).join(" ");
}
function createTable(d: Dialect, at: Schema, to: TableShape, my: boolean): string[] {
  if (!to.columns.length) throw new Error("A table needs a column.");
  const keys = to.columns.filter(c => c.key).map(c => c.name);
  const lines = to.columns.map(c => {
    const type = piece(c.type, my, "type"), value = c.auto ? "" : piece(c.default, my, "default");
    if (!type) throw new Error(`The column ${c.name} needs a type.`);
    const empty = c.nullable && !c.key;
    return [d.quote(c.name), type, c.auto && !my ? "GENERATED BY DEFAULT AS IDENTITY" : "", empty ? (my && /^timestamp\b/i.test(type) ? "NULL" : "") : "NOT NULL", c.auto && my ? "AUTO_INCREMENT" : "",
            value ? `DEFAULT ${my ? defaultOf(type, value) : value}` : ""].filter(Boolean).join(" ");
  });
  if (keys.length) lines.push(`PRIMARY KEY (${list(d, keys)})`);
  for (const c of to.columns) if (c.refers) lines.push(`FOREIGN KEY (${d.quote(c.name)}) REFERENCES ${named(d, at, c.refers.table)} (${d.quote(c.refers.column)})`);
  return [`CREATE TABLE ${named(d, at, to.name)} (\n${lines.map(l => `  ${l}`).join(",\n")}\n)`];
}

// ---- PostgreSQL ----------------------------------------------------------------
export const postgresDdl: Ddl = {
  view(at, was, to) {
    const d = postgres, query = queryOf(to, "postgres"), out: string[] = [], kind = was?.material ? "MATERIALIZED VIEW" : "VIEW";
    if (!was || query !== was.query) {
      if (was?.material) throw new Error("The rows of this view are stored, so its query can only be changed by making it again.");
      out.push(`CREATE ${was ? "OR REPLACE " : ""}VIEW ${named(d, at, to.was ?? to.name)}${was?.head ? ` WITH (${was.head})` : ""} AS\n${query}`);
    }
    if (was && to.name !== to.was) out.push(`ALTER ${kind} ${named(d, at, to.was!)} RENAME TO ${d.quote(to.name)}`);
    return out;
  },
  sequence(at, was, to) {
    const d = postgres, set = sequenceParts(was, to, { cycle: "NO CYCLE" });
    if (!was) return [`CREATE SEQUENCE ${named(d, at, to.name)} ${set}`];
    return [...(set ? [`ALTER SEQUENCE ${named(d, at, to.was!)} ${set}`] : []), ...(to.name === to.was ? [] : [`ALTER SEQUENCE ${named(d, at, to.was!)} RENAME TO ${d.quote(to.name)}`])];
  },
  table: (at, to) => createTable(postgres, at, to, false),
  dropView: (at, name, was) => [`DROP ${was.material ? "MATERIALIZED " : ""}VIEW ${named(postgres, at, name)}`],
  dropSequence: (at, name) => [`DROP SEQUENCE ${named(postgres, at, name)}`],
  dropTable: (at, name) => [`DROP TABLE ${named(postgres, at, name)}`],
  truncate: (at, name) => [`TRUNCATE TABLE ${named(postgres, at, name)}`],
  // Held from before, so that no row is saved between the copy and the change.
  backup: (at, name, as) => [`LOCK TABLE ${named(postgres, at, name)} IN SHARE ROW EXCLUSIVE MODE`, `CREATE TABLE ${named(postgres, at, as)} AS TABLE ${named(postgres, at, name)}`],
  column(at, was, to) {
    const d = postgres, { type, value } = askedOf(to, false), alter = `ALTER TABLE ${table(d, at)}`;
    if (!was) return [`${alter} ADD COLUMN ${d.quote(to.name)} ${type}${to.nullable ? "" : " NOT NULL"}${value ? ` DEFAULT ${value}` : ""}`];
    const c = `${alter} ALTER COLUMN ${d.quote(was.name)}`, out: string[] = [];
    const other = type !== was.type, set = value !== was.default;
    if (other) {
      // The default is of the old type, and not every one can be made into the new.
      if (was.default) out.push(`${c} DROP DEFAULT`);
      // Made into varchar(5) outright, a longer text is cut without a word. As
      // text it is put into the column as any value is, and refused.
      const from = `${d.quote(was.name)}::${textual(type) ? "text" : type}`;
      out.push(`${c} TYPE ${type}${was.collation && textual(type) && !said(type) ? ` COLLATE ${was.collation}` : ""}${/^bit\b/i.test(type) ? "" : ` USING ${from}`}`);
      if (value) out.push(`${c} SET DEFAULT ${value}`);
    } else if (set) out.push(value ? `${c} SET DEFAULT ${value}` : `${c} DROP DEFAULT`);
    if (to.nullable !== was.nullable) out.push(`${c} ${to.nullable ? "DROP" : "SET"} NOT NULL`);
    if (to.name !== was.name) out.push(`${alter} RENAME COLUMN ${d.quote(was.name)} TO ${d.quote(to.name)}`);
    return out;
  },
  index(at, was, to) {
    const d = postgres, { columns, again } = indexOf(was, to, /^\w+$/);
    if (!again) return was!.name === to.name ? [] : [`ALTER INDEX ${d.quote(at.schema)}.${d.quote(was!.name)} RENAME TO ${d.quote(to.name)}`];
    // What was a rule of the table stays one, or a foreign key could not use it.
    const make = was?.constraint && to.unique && to.method === "btree" ? `ALTER TABLE ${table(d, at)} ADD CONSTRAINT ${d.quote(to.name)} UNIQUE (${list(d, columns)})`
      : `CREATE ${to.unique ? "UNIQUE " : ""}INDEX ${d.quote(to.name)} ON ${table(d, at)}${to.method === "btree" ? "" : ` USING ${d.quote(to.method)}`} (${list(d, columns)})`;
    return [...(was ? postgresDdl.drop(at, "index", was) : []), make];
  },
  drop(at, kind, was) {
    const d = postgres, name = d.quote(was.name);
    if (kind === "column") return [`ALTER TABLE ${table(d, at)} DROP COLUMN ${name}`];
    return ["constraint" in was && was.constraint ? `ALTER TABLE ${table(d, at)} DROP CONSTRAINT ${name}` : `DROP INDEX ${d.quote(at.schema)}.${name}`];
  },
};

// ---- MariaDB and MySQL ------------------------------------------------------------
// A column can only be changed by saying all of it again. So all that the server
// says of it is kept, as it was written, but for what the form changes.
// Neither can take a change back, so each is one statement: all of it or nothing.
const CLAUSE = /^((CHARACTER|CHARSET|COLLATE|NOT|NULL|DEFAULT|ON|AUTO_INCREMENT|COMMENT|INVISIBLE|VISIBLE|CHECK|GENERATED|AS|VIRTUAL|STORED|PERSISTENT|COLUMN_FORMAT|STORAGE|SRID|REF_SYSTEM_ID|WITH|WITHOUT|COMPRESSED|UNIQUE|PRIMARY|KEY|ENGINE_ATTRIBUTE|SECONDARY_ENGINE_ATTRIBUTE)(=.*)?$|\/\*)/i;
const NAME = /^[`"]/;
const unname = (t: string): string => t.slice(1, -1).replaceAll(t[0] + t[0], t[0]);
const untext = (t: string): string => t.slice(1, -1).replace(/''|\\([\s\S])/g, (_m, c?: string) => (c === undefined ? "'" : c === "n" ? "\n" : c === "t" ? "\t" : c));

type Made = Pick<Column, "type" | "nullable" | "default" | "auto" | "comment" | "before" | "after" | "fixed">;
function columnOf(line: string, all: Token[]): Made {
  let i = 2;
  while (i < all.length && (all[i].text[0] === "(" || /^(unsigned|signed|zerofill|precision|varying)$/i.test(all[i].text))) i++;
  const made: Made = { type: line.slice(all[1].at, all[i - 1].end), nullable: true, default: "", before: [], after: [] };
  let early = true;
  while (i < all.length) {
    const from = i, word = all[i++].text.toUpperCase();
    if (!CLAUSE.test(word)) throw new Error("not known");
    if ((word === "NOT" || word === "DEFAULT") && i < all.length) i++;
    while (i < all.length && !CLAUSE.test(all[i].text)) i++;
    const text = line.slice(all[from].at, all[i - 1].end);
    if (word === "NOT") { made.nullable = false; early = false; }
    else if (word === "NULL") early = false;
    else if (word === "DEFAULT") { const v = text.slice(7).trim(); made.default = /^null$/i.test(v) ? "" : v; early = false; }
    else {
      if (word === "GENERATED" || word === "AS") made.fixed = "Its values are worked out by the database.";
      if (word === "AUTO_INCREMENT") made.auto = true;
      if (word === "COMMENT") made.comment = untext(all[from + 1].text);
      early &&= /^(CHARACTER|CHARSET|COLLATE|COMPRESSED|\/\*)/.test(word);
      (early ? made.before! : made.after!).push(text);
    }
  }
  return made;
}
// What SHOW CREATE TABLE says, a line for each column and index. What cannot be
// read is left out, and is then not changed here either.
export function readCreate(sql: string): { columns: Map<string, Made>; indexes: Index[] } {
  const columns = new Map<string, Made>(), indexes: Index[] = [];
  for (const raw of sql.split("\n").slice(1)) {
    if (raw.startsWith(")")) break;
    const line = raw.trim().replace(/,$/, "");
    try {
      const all = tokens(line);
      if (NAME.test(all[0].text)) { columns.set(unname(all[0].text), columnOf(line, all)); continue; }
      const at = all.findIndex(t => t.text.toUpperCase() === "KEY"), kind = at > 0 ? all[0].text.toUpperCase() : "";
      if (at < 0 || at > 1 || kind === "FOREIGN" || kind === "CONSTRAINT") continue;
      const key = kind === "PRIMARY", open = all.findIndex((t, i) => i > at && t.text[0] === "(");
      if (open < 0) continue;
      const inside = tokens(all[open].text.slice(1, -1)), rest = line.slice(all[open].end).trim(), using = /^USING (BTREE|HASH)$/i.exec(rest);
      const plain = inside.every((t, i) => (i % 2 ? t.text === "," : NAME.test(t.text))) && (!rest || !!using);
      const names = inside.filter(t => NAME.test(t.text)).map(t => unname(t.text));
      const every = [...all[open].text.matchAll(/`((?:[^`]|``)*)`/g)].map(m => m[1].replaceAll("``", "`"));
      indexes.push({ name: key ? "PRIMARY" : unname(all[at + 1].text), key, unique: key || kind === "UNIQUE", columns: plain ? names : null, uses: every.length ? every : names,
                     shown: plain ? names.join(", ") : `${all[open].text.slice(1, -1)}${rest ? ` ${rest}` : ""}`,
                     method: kind && !key && kind !== "UNIQUE" ? kind.toLowerCase() : using ? using[1].toLowerCase() : "btree" });
    } catch { /* not a line this knows */ }
  }
  return { columns, indexes };
}

// MySQL takes a call, and any default of a long text, only in brackets. MariaDB
// takes them as well.
function defaultOf(type: string, v: string): string {
  const plain = /^([+-]?[\d.]+(e[+-]?\d+)?|(_\w+\s*|[bx])?'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|null|true|false)$/i.test(v);
  const now = /^(current_timestamp|now|localtime|localtimestamp)\s*(\(\s*\d*\s*\))?(\s+on\s+update\b.*)?$/i.test(v);
  const long = /(text|blob)\b|^(json|geometry|point|linestring|polygon|multi)/i.test(type) && !/^null$/i.test(v);
  return now || (plain && !long) || /^\(/.test(v) ? v : `(${v})`;
}
const TIME = /^(timestamp|datetime)\b/i;

const QUOTED = "`(?:[^`]|``)*`";
const HEAD = new RegExp(`^CREATE ((?:[^\`]|${QUOTED})*?)VIEW ${QUOTED}(?:\\.${QUOTED})?\\s*(\\((?:[^\`)]|${QUOTED})*\\))?\\s+AS\\s`, "i");
// Who a view runs as, and the like, from SHOW CREATE. Said again when its query
// is replaced, or it would silently become somebody else's.
export function readView(create: string): Pick<View, "head" | "names"> | null {
  const m = HEAD.exec(create);
  return m && { head: m[1].trim(), ...(m[2] ? { names: m[2] } : {}) };
}

export const mariadbDdl: Ddl = {
  view(at, was, to) {
    const d = mariadb, query = queryOf(to, "mariadb"), out: string[] = [];
    // On lines of their own, or a comment at the end of the query would take the rest.
    if (!was || query !== was.query) out.push(`CREATE ${was ? `OR REPLACE ${was.head ? `${was.head} ` : ""}` : ""}VIEW ${named(d, at, to.was ?? to.name)}${was?.names ? ` ${was.names}` : ""} AS\n${query}${was?.tail ? `\n${was.tail}` : ""}`);
    if (was && to.name !== to.was) out.push(`RENAME TABLE ${named(d, at, to.was!)} TO ${named(d, at, to.name)}`);
    return out;
  },
  sequence(at, was, to) {
    const d = mariadb, set = sequenceParts(was, to, { cycle: "NOCYCLE" });
    if (!was) return [`CREATE SEQUENCE ${named(d, at, to.name)} ${set}`];
    return [...(set ? [`ALTER SEQUENCE ${named(d, at, to.was!)} ${set}`] : []), ...(to.name === to.was ? [] : [`RENAME TABLE ${named(d, at, to.was!)} TO ${named(d, at, to.name)}`])];
  },
  table: (at, to) => createTable(mariadb, at, to, true),
  dropView: (at, name) => [`DROP VIEW ${named(mariadb, at, name)}`],
  dropSequence: (at, name) => [`DROP SEQUENCE ${named(mariadb, at, name)}`],
  dropTable: (at, name) => [`DROP TABLE ${named(mariadb, at, name)}`],
  truncate: (at, name) => [`TRUNCATE TABLE ${named(mariadb, at, name)}`],
  backup: (at, name, as) => [`CREATE TABLE ${named(mariadb, at, as)} AS SELECT * FROM ${named(mariadb, at, name)}`],
  column(at, was, to) {
    const d = mariadb, { type, value } = askedOf(to, true), alter = `ALTER TABLE ${table(d, at)}`;
    const full = (before: string[], after: string[]) => [type, ...before, to.nullable ? (/^timestamp\b/i.test(type) ? "NULL" : "") : "NOT NULL",
      value ? `DEFAULT ${was && type === was.type && value === was.default ? value : defaultOf(type, value)}` : "", ...after].filter(Boolean).join(" ");
    if (!was) return [`${alter} ADD COLUMN ${d.quote(to.name)} ${full([], [])}`];
    if (type === was.type && value === was.default && to.nullable === was.nullable && to.name === was.name) return [];
    if (!was.before || !was.after) throw new Error("OwlShell cannot read how this column is made, so it is not changed here.");
    const fits = (c: string) => type === was.type || (/^(CHARACTER|CHARSET|COLLATE)\b/i.test(c) ? textual(was.type) && textual(type) && !said(type) : !/^ON UPDATE\b/i.test(c) || TIME.test(type));
    // A rule on the column names it, and has to know its new name.
    const renamed = (c: string) => (!/^CHECK\b/i.test(c) || to.name === was.name ? c
      : c.replace(/'(?:[^'\\]|\\.|'')*'|`(?:[^`]|``)*`/g, m => (m === d.quote(was.name) ? d.quote(to.name) : m)));
    return [`${alter} CHANGE COLUMN ${d.quote(was.name)} ${d.quote(to.name)} ${full(was.before.filter(fits), was.after.filter(fits).map(renamed))}`];
  },
  index(at, was, to) {
    const d = mariadb, { columns, again } = indexOf(was, to, /^(btree|hash|fulltext|spatial|vector)$/), alter = `ALTER TABLE ${table(d, at)}`;
    if (!again) return was!.name === to.name ? [] : [`${alter} RENAME INDEX ${d.quote(was!.name)} TO ${d.quote(to.name)}`];
    const own = /^(btree|hash)$/.test(to.method) ? (to.unique ? "UNIQUE " : "") : `${to.method.toUpperCase()} `;
    const on = `(${list(d, columns)})${to.method === "hash" ? " USING HASH" : ""}`;
    // In one, so that the old one is still there when the new one is refused.
    return [was ? `${alter} DROP INDEX ${d.quote(was.name)}, ADD ${own}INDEX ${d.quote(to.name)} ${on}` : `CREATE ${own}INDEX ${d.quote(to.name)} ON ${table(d, at)} ${on}`];
  },
  drop(at, kind, was) {
    const d = mariadb;
    return [kind === "column" ? `ALTER TABLE ${table(d, at)} DROP COLUMN ${d.quote(was.name)}` : `DROP INDEX ${d.quote(was.name)} ON ${table(d, at)}`];
  },
};
