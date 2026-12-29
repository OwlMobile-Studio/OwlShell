// How two tables or views are made, side by side. It is only about how they are
// made: no row is ever read for it.
import type { Change, IndexShape, Structure, StructureColumn, StructureIndex } from "../../../../types/db.ts";

export interface Part { kind: "column" | "index" | "query" | "kind"; name: string; here: string | null; there: string | null; same: boolean }
export interface Pair { here: string | null; there: string | null }

// A copy that OwlShell made before a change (backupName in db/shape.ts). It has no other side.
export const isBackup = (name: string): boolean => /_backup_\d{8}_\d{6}$/.test(name);

// By their names, those of the first side first. Names are as they are written.
export const pairUp = (here: string[], there: string[]): Pair[] =>
  [...new Set([...here, ...there])].sort((a, b) => a.localeCompare(b)).map(n => ({ here: here.includes(n) ? n : null, there: there.includes(n) ? n : null }));

// What two engines call the same thing. Only used between two products.
const TYPES: [RegExp, string][] = [
  [/^character varying/, "varchar"], [/^character\b/, "char"], [/^(tinyint\(1\)|boolean)$/, "boolean"], [/^((?:tiny|small|medium|big)?int)(?:eger)?(?:\(\d+\))?/, "$1"],
  [/^numeric/, "decimal"], [/^double precision$/, "double"], [/^real$/, "float"], [/^(?:timestamp|datetime)(\(\d\))?( with(out)? time zone)?$/, "datetime$1"],
  [/^time(\(\d\))? without time zone$/, "time$1"], [/^jsonb$/, "json"], [/^(bytea|(tiny|medium|long)?blob)$/, "bytes"], [/^(tiny|medium|long)?text$/, "text"],
];
export function typeOf(t: string): string {
  const low = t.toLowerCase();
  for (const [from, to] of TYPES) if (from.test(low)) return low.replace(from, (_m: string, a?: unknown) => to.replace("$1", typeof a === "string" ? a : ""));
  return low;
}
const NEXT = /^nextval\(/i;
const auto = (c: StructureColumn): boolean => !!c.auto || NEXT.test(c.default);
function defaultOf(v: string): string {
  const t = v.trim().replace(/::[\w ]+(\(\d+\))?(\[\])?$/, "");
  if (/^(now\(\)|current_timestamp(\(\d?\))?)$/i.test(t)) return "now";
  const plain = t.replace(/^'([\s\S]*)'$/, "$1").replace(/''/g, "'");
  return /^(true|false)$/i.test(t) ? (/^t/i.test(t) ? "1" : "0") : /^-?\d+\.\d*?0*$/.test(plain) ? plain.replace(/\.?0*$/, "") : plain;
}

export const sayColumn = (c: StructureColumn): string => [c.type, c.nullable ? "" : "NOT NULL", auto(c) ? "auto number" : c.default ? `DEFAULT ${c.default}` : "", c.fixed ? "worked out by the database" : "",
  c.key ? "PRIMARY KEY" : "", c.fk ? `REFERENCES ${c.fk.table} (${c.fk.column})` : "", c.comment ? `COMMENT '${c.comment.replace(/'/g, "''")}'` : ""].filter(Boolean).join(" ");
export const sayIndex = (i: StructureIndex): string => `${i.unique ? "unique " : ""}${i.columns ? `(${i.columns.join(", ")})` : i.shown}${i.method.toLowerCase() === "btree" ? "" : ` ${i.method}`}`;

export function sameColumn(a: StructureColumn, b: StructureColumn, oneProduct: boolean): boolean {
  const all = (c: StructureColumn) => JSON.stringify([oneProduct ? c.type : typeOf(c.type), c.nullable, auto(c), auto(c) ? "" : oneProduct ? c.default : defaultOf(c.default),
    c.key, c.fk?.table, c.fk?.column, !!c.fixed, c.comment || ""]);
  return all(a) === all(b);
}

export function partsOf(a: Structure, b: Structure, oneProduct: boolean): Part[] {
  if (a.view !== b.view) return [{ kind: "kind", name: "", here: a.view ? "view" : "table", there: b.view ? "view" : "table", same: false }];
  const pair = <T extends { name: string }>(kind: Part["kind"], l: T[], m: T[], say: (x: T) => string, same: (x: T, y: T) => boolean): Part[] =>
    [...new Set([...l, ...m].map(x => x.name))].map(name => {
      const x = l.find(i => i.name === name), y = m.find(i => i.name === name);
      return { kind, name, here: x ? say(x) : null, there: y ? say(y) : null, same: !!x && !!y && same(x, y) };
    });
  // The primary key is named with its columns. Each engine writes a query in its own way, so between two it says nothing.
  const query = (s: Structure) => s.definition?.trim() || "(you may not see it)";
  return [...pair<StructureColumn>("column", a.columns, b.columns, sayColumn, (x, y) => sameColumn(x, y, oneProduct)),
          ...pair<StructureIndex>("index", a.indexes.filter(i => !i.key), b.indexes.filter(i => !i.key), sayIndex, (x, y) => sayIndex(x) === sayIndex(y)),
          ...(a.view && oneProduct ? [{ kind: "query" as const, name: "", here: query(a), there: query(b), same: query(a) === query(b) }] : [])];
}

// ---- making one like the other ---------------------------------------------
// A difference as something to do. `why` is why it cannot be done here.
export interface Todo {
  table: string;
  what: "create" | "add" | "change" | "remove" | "drop";
  name: string;                     // such as "column status"
  loses: boolean;                   // values go with it
  change: Change | null;
  why: string;
  notes: string[];
}
export interface Made { name: string; from: Structure | null; to: Structure | null }

const plainIndex = (i: StructureIndex, was: string | null): IndexShape => ({ what: "index", was, name: i.name, columns: i.columns, unique: i.unique, method: i.method });
// What the forms, and so this, cannot change of a column.
function beyond(a: StructureColumn, b: StructureColumn): string[] {
  return [auto(a) !== auto(b) && "automatic number", a.key !== b.key && "primary key", (a.fk?.table !== b.fk?.table || a.fk?.column !== b.fk?.column) && "foreign key", (a.comment || "") !== (b.comment || "") && "comment"].filter(x => typeof x === "string");
}
function columnTodo(table: string, from: StructureColumn | undefined, to: StructureColumn | undefined): Todo {
  const name = `column ${(from || to)!.name}`, no = (what: Todo["what"], why: string): Todo => ({ table, what, name, loses: false, change: null, why, notes: [] });
  if (!from) return { table, what: "remove", name, loses: true, change: to!.key ? null : { table, to: { what: "drop", kind: "column", name: to!.name } }, why: to!.key ? "It is part of the primary key." : "", notes: [] };
  if (from.fixed || to?.fixed) return no(to ? "change" : "add", "Its values are worked out by the database.");
  if (!to) {
    if (auto(from) || from.key) return no("add", from.key ? "It is part of the primary key." : "It is numbered by a sequence.");
    const left = [from.fk && "foreign key", from.comment && "comment"].filter(Boolean);
    return { table, what: "add", name, loses: false, why: "", notes: left.length ? [`Without its ${left.join(" and ")}.`] : [],
             change: { table, to: { what: "column", was: null, name: from.name, type: from.type, nullable: from.nullable, default: from.default } } };
  }
  const left = beyond(from, to), value = auto(from) || auto(to) ? to.default : from.default;
  if (from.type === to.type && from.nullable === to.nullable && value === to.default) return no("change", `Its ${left.join(" and ")} cannot be changed here.`);
  return { table, what: "change", name, loses: from.type !== to.type, why: "", notes: left.length ? [`Its ${left.join(" and ")} stays as it is.`] : [],
           change: { table, to: { what: "column", was: to.name, name: to.name, type: from.type, nullable: from.nullable, default: value } } };
}
function indexTodo(table: string, from: StructureIndex | undefined, to: StructureIndex | undefined): Todo {
  const base = { table, name: `index ${(from || to)!.name}`, loses: false, notes: [] };
  if (!from) return { ...base, what: "remove", why: "", change: { table, to: { what: "drop", kind: "index", name: to!.name } } };
  const ok = from.columns && (!to || to.columns);
  return { ...base, what: to ? "change" : "add", why: ok ? "" : "There is more to it than OwlShell can write.", change: ok ? { table, to: plainIndex(from, to ? to.name : null) } : null };
}
function tableTodo(name: string, from: Structure, schema: string): Todo {
  const base = { table: name, what: "create" as const, name: "", loses: false };
  if (from.columns.some(c => c.fixed)) return { ...base, change: null, why: "It has a column whose values are worked out by the database.", notes: [] };
  const own = from.indexes.filter(i => !i.key), left = own.filter(i => !i.columns).map(i => i.name), far = from.columns.filter(c => c.fk && c.fk.schema !== schema).map(c => c.name);
  return { ...base, why: "", notes: [...(left.length ? [`Without the index ${left.join(", ")}.`] : []), ...(far.length ? [`Without the foreign key of ${far.join(", ")}.`] : []), "Without rows, comments, checks and triggers."],
           change: { table: name, also: own.filter(i => i.columns).map(i => plainIndex(i, null)), to: { what: "table", was: null, name,
             columns: from.columns.map(c => ({ name: c.name, type: c.type, key: c.key, auto: auto(c), nullable: c.nullable, default: auto(c) ? "" : c.default, refers: c.fk && c.fk.schema === schema ? { table: c.fk.table, column: c.fk.column } : null })) } } };
}
// In an order that works: new tables, those that others refer to first; then
// what is in the way; what is new; what changes; what uses that; and what goes.
export function todosOf(all: Made[], schema: string): Todo[] {
  const create: Todo[] = [], drop: Todo[] = [], first: Todo[] = [], add: Todo[] = [], change: Todo[] = [], indexes: Todo[] = [], last: Todo[] = [];
  const fresh = all.filter(m => m.from && !m.to && !m.from.view), seen = new Set<string>();
  const make = (m: Made) => {
    if (seen.has(m.name)) return;
    seen.add(m.name);
    for (const c of m.from!.columns) { const of = c.fk?.schema === schema && fresh.find(x => x.name === c.fk!.table); if (of) make(of); }
    create.push(tableTodo(m.name, m.from!, schema));
  };
  fresh.forEach(make);
  for (const { name, from, to } of all) {
    if (!to || to.view || from?.view) continue;
    if (!from) { drop.push({ table: name, what: "drop", name: "", loses: true, change: { table: name, to: { what: "drop", kind: "table", name } }, why: "", notes: [] }); continue; }
    for (const p of partsOf(from, to, true)) {
      if (p.same) continue;
      if (p.kind === "index") { const t = indexTodo(name, from.indexes.find(i => i.name === p.name), to.indexes.find(i => i.name === p.name)); (t.what === "remove" ? first : indexes).push(t); }
      else { const t = columnTodo(name, from.columns.find(c => c.name === p.name), to.columns.find(c => c.name === p.name)); (t.what === "remove" ? last : t.what === "add" ? add : change).push(t); }
    }
  }
  return [...create, ...first, ...add, ...change, ...indexes, ...last, ...drop];
}

// From here on a copy is not chosen for you: it takes as much room again on the server.
export const BIG = 1024 ** 3;
export const copiedAtFirst = (all: { table: string; bytes: number | null }[]): string[] => (all.reduce((s, b) => s + (b.bytes ?? 0), 0) < BIG ? all.map(b => b.table) : []);
export function sizeOf(bytes: number | null): string {
  if (bytes === null) return "size not known";
  const mb = bytes / 1024 ** 2;
  return mb < 1 ? "less than 1 MB" : mb < 1024 ? `about ${Math.round(mb).toLocaleString("en")} MB` : `about ${(mb / 1024).toLocaleString("en", { maximumFractionDigits: 1 })} GB`;
}
