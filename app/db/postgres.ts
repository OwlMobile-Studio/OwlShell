import type { Socket } from "node:net";
import pg from "pg";
import Cursor from "pg-cursor";
import type { ColumnKind, DbColumn, DbObject, TableBlank } from "../types/db.ts";
import { postgresDdl as ddl, type Column, type Index } from "./ddl.ts";
import { PART, hexed, type Got, type Link, type Opening, type Raw } from "./link.ts";
import { postgresRole, postgresRoles } from "./roles.ts";
import { postgres as dialect } from "./sql.ts";

const DATABASES = `SELECT datname, (datallowconn AND has_database_privilege(oid, 'CONNECT'))::text FROM pg_database WHERE NOT datistemplate ORDER BY datname`;
const SCHEMAS = `SELECT n.nspname, (n.nspname = ANY (current_schemas(false)))::text,
    (SELECT count(*) FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p','f','v','m','S') AND NOT c.relispartition)::text
  FROM pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND has_schema_privilege(n.oid, 'USAGE')
  ORDER BY 2 DESC, 1`;
const OBJECTS = `SELECT c.relname, c.relkind, CASE WHEN c.reltuples >= 0 AND c.relkind IN ('r','p','m') THEN c.reltuples::bigint::text END
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relkind IN ('r','p','f','v','m','S') AND NOT c.relispartition ORDER BY c.relname`;
const COLUMNS = `SELECT a.attname, format_type(a.atttypid, a.atttypmod), t.typname, t.typcategory,
    (a.attnum = ANY (i.indkey::int2[]))::text, fn.nspname, fc.relname, fa.attname, a.attnotnull::text,
    CASE WHEN t.typtype = 'e' THEN (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder)::text FROM pg_enum e WHERE e.enumtypid = t.oid) END
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  JOIN pg_type t ON t.oid = a.atttypid
  LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
  LEFT JOIN LATERAL (SELECT * FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.conkey = ARRAY[a.attnum] ORDER BY k.oid LIMIT 1) f ON true
  LEFT JOIN pg_class fc ON fc.oid = f.confrelid LEFT JOIN pg_namespace fn ON fn.oid = fc.relnamespace
  LEFT JOIN pg_attribute fa ON fa.attrelid = f.confrelid AND fa.attnum = f.confkey[1]
  WHERE n.nspname = $1 AND c.relname = $2 ORDER BY a.attnum`;
const INDEXES = `SELECT ic.relname, pg_get_indexdef(i.indexrelid), i.indisunique::text FROM pg_index i
  JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_class ic ON ic.oid = i.indexrelid
  WHERE n.nspname = $1 AND c.relname = $2 ORDER BY ic.relname`;
// How a table is made, beyond COLUMNS. Read by its name in JSON, what an older
// server does not have is just not there.
const MAKING = `SELECT a.attname, pg_get_expr(d.adbin, d.adrelid), to_jsonb(a)->>'attidentity', to_jsonb(a)->>'attgenerated', col_description(c.oid, a.attnum),
    CASE WHEN a.attcollation <> 0 AND a.attcollation <> t.typcollation THEN quote_ident(cn.nspname) || '.' || quote_ident(co.collname) END
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped JOIN pg_type t ON t.oid = a.atttypid
  LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
  LEFT JOIN pg_collation co ON co.oid = a.attcollation LEFT JOIN pg_namespace cn ON cn.oid = co.collnamespace
  WHERE n.nspname = $1 AND c.relname = $2`;
// An index is plain when CREATE INDEX with a method and names makes the same one.
const MADE_INDEXES = `SELECT ic.relname, pg_get_indexdef(i.indexrelid), i.indisunique::text, i.indisprimary::text, am.amname, (k.oid IS NOT NULL)::text,
    (SELECT json_agg(a.attname ORDER BY u.o)::text FROM unnest(i.indkey::int2[]) WITH ORDINALITY u(n, o) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = u.n),
    (SELECT json_agg(DISTINCT a.attname)::text FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum > 0 AND (a.attnum = ANY (i.indkey::int2[])
      OR EXISTS (SELECT 1 FROM pg_depend p WHERE p.classid = 'pg_class'::regclass AND p.objid = i.indexrelid AND p.refobjid = i.indrelid AND p.refobjsubid = a.attnum))),
    (i.indexprs IS NULL AND i.indpred IS NULL AND ic.reloptions IS NULL AND ic.reltablespace = 0 AND coalesce(k.contype, 'u') IN ('u', 'p') AND NOT coalesce(k.condeferrable, false)
      AND coalesce(to_jsonb(i)->>'indnkeyatts', i.indnatts::text) = i.indnatts::text AND coalesce(to_jsonb(i)->>'indnullsnotdistinct', 'false') = 'false'
      AND 0 = ALL (i.indoption::int2[]) AND NOT EXISTS (SELECT 1 FROM pg_opclass o WHERE o.oid = ANY (i.indclass::oid[]) AND NOT o.opcdefault)
      AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey::int2[], i.indcollation::oid[]) u(n, co) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = u.n WHERE u.co <> 0 AND u.co <> a.attcollation))::text
  FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam
  LEFT JOIN pg_constraint k ON k.conindid = i.indexrelid AND k.conrelid = i.indrelid AND k.contype IN ('p', 'u', 'x')
  WHERE n.nspname = $1 AND c.relname = $2 ORDER BY i.indisprimary DESC, ic.relname`;
const DEFINITION = `SELECT pg_get_viewdef(c.oid, true) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('v', 'm')`;
const OWN_TYPES = `SELECT format_type(t.oid, NULL) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE (t.typtype IN ('e', 'd') OR (t.typtype = 'b' AND t.typcategory <> 'A')) AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY 1 LIMIT 200`;
const ENUMS = `SELECT a.attname, json_agg(e.enumlabel ORDER BY e.enumsortorder)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped JOIN pg_enum e ON e.enumtypid = a.atttypid
  WHERE n.nspname = $1 AND c.relname = $2 GROUP BY a.attname`;
const VIEW = `SELECT pg_get_viewdef(c.oid, true), c.relkind, array_to_json(c.reloptions)::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('v', 'm')`;
const SEQUENCE = `SELECT s.seqincrement::text, s.seqmin::text, s.seqmax::text, s.seqcycle::text,
    (SELECT o.relname || '.' || a.attname FROM pg_depend d JOIN pg_class o ON o.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = o.oid AND a.attnum = d.refobjsubid
      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i') LIMIT 1)
  FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2`;
const TIES = `WITH RECURSIVE me AS (SELECT c.oid, c.relkind, c.relnamespace FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p', 'f')),
    under AS (SELECT i.inhrelid AS oid FROM pg_inherits i JOIN me ON i.inhparent = me.oid UNION SELECT i.inhrelid FROM pg_inherits i JOIN under u ON i.inhparent = u.oid),
    tied AS (SELECT 'kind' AS how, me.oid, me.relkind::text AS kind FROM me
      UNION SELECT 'refer', k.conrelid, '' FROM pg_constraint k JOIN me ON k.confrelid = me.oid WHERE k.contype = 'f' AND k.conrelid <> me.oid AND k.conrelid NOT IN (SELECT oid FROM under)
      UNION SELECT 'views', r.ev_class, '' FROM pg_depend d JOIN me ON d.refobjid = me.oid JOIN pg_rewrite r ON r.oid = d.objid WHERE d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass AND r.ev_class <> me.oid
      UNION SELECT 'under', oid, '' FROM under
      UNION SELECT 'owns', d.objid, '' FROM pg_depend d JOIN me ON d.refobjid = me.oid JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
        WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'))
  SELECT t.how, CASE WHEN c.relnamespace = me.relnamespace THEN '' ELSE n.nspname || '.' END || c.relname, t.kind FROM tied t JOIN pg_class c ON c.oid = t.oid JOIN pg_namespace n ON n.oid = c.relnamespace, me ORDER BY 1, 2`;
const SIZE = `WITH RECURSIVE all_of AS (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = $2
    UNION SELECT i.inhrelid FROM pg_inherits i JOIN all_of a ON i.inhparent = a.oid) SELECT sum(pg_table_size(oid))::text FROM all_of`;
// Tables that another can refer to by one column.
const KEYS = `SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0] WHERE n.nspname = $1 AND i.indisprimary AND i.indnatts = 1 AND NOT c.relispartition ORDER BY c.relname`;
const METHODS = "SELECT amname FROM pg_am WHERE amtype = 'i' ORDER BY amname <> 'btree', amname";
const TYPE_NAMES = ["text", "varchar(200)", "integer", "bigint", "numeric(12,2)", "boolean", "date", "timestamp with time zone", "timestamp without time zone", "time", "interval",
  "uuid", "jsonb", "json", "bytea", "double precision", "real", "smallint", "char(2)", "inet", "text[]", "bigserial"];
const KIND: Record<string, DbObject["kind"]> = { v: "view", m: "view", S: "sequence" };
const kindOf = (type: string, category: string): ColumnKind =>
  type === "bytea" ? "binary" : type === "json" || type === "jsonb" ? "json" : category === "N" ? "number" : category === "S" ? "text" : "other";

// What a type is called, by its number. Asked of the first connection, since
// one that somebody types in can be in the middle of anything. Two databases
// can have different types under one number, so each has its own.
const TYPES = "SELECT oid::text, format_type(oid, NULL), typname, typcategory FROM pg_type WHERE oid::text = ANY (string_to_array($1, ','))";
interface Names { types: Map<number, { type: string; kind: ColumnKind }>; namer: Link["rows"] | null }
const named = new Map<string, Names>();
async function learn(of: Names, ids: number[]): Promise<void> {
  const { types } = of, missing = [...new Set(ids)].filter(id => !types.has(id));
  if (!missing.length || !of.namer) return;
  for (const [id, name, typname, cat] of await of.namer(TYPES, [missing.join(",")]).catch(() => []))
    types.set(Number(id), { type: name!, kind: kindOf(typname!, cat!) });
}
const BOOL = 16, BYTEA = 17;
const raw = (v: string | null, type: number): Raw => (v === null ? null : type === BOOL ? (v === "t" ? "true" : "false")
  : type === BYTEA && v.startsWith("\\x") ? Buffer.from(v.slice(2), "hex") : v);

export async function open({ to, password, socket, tls, onLost }: Opening): Promise<Link> {
  // pg wants to be the one that connects. This one already is.
  const ready = Object.assign(socket as Socket, { connect: () => { process.nextTick(() => socket.emit("connect")); return socket; } });
  const client = new pg.Client({
    host: to.host, port: to.port || 5432, user: to.user, database: to.database,
    // As a function, or an empty one is looked for in ~/.pgpass.
    password: () => password,
    ssl: tls || false,
    stream: () => ready,
    application_name: "OwlShell",
  });
  let closed = false;
  // Always heard: one that nobody listens for ends the app.
  client.on("error", () => {});
  await client.connect();
  client.on("end", () => { if (!closed) { closed = true; onLost(); } });
  const [{ v }] = (await client.query<{ v: string }>("SELECT current_setting('server_version') AS v")).rows;
  if (to.readOnly) await client.query("SET default_transaction_read_only = on");
  const rows: Link["rows"] = async (text, values) =>
    (await client.query<(string | null)[]>({ text, values, rowMode: "array" })).rows;
  const names: Names = named.get(to.database) || { types: new Map(), namer: null };
  named.set(to.database, names);
  names.namer ||= rows;
  client.on("end", () => { if (names.namer === rows) names.namer = null; });
  // Read a part at a time, so that a big table is not brought here whole. As
  // the text the server sends, which is exact.
  const run: Link["run"] = async (sql, keep) => {
    if (/^\s*copy\b.*\b(stdin|stdout)\b/is.test(sql)) throw new Error("COPY from or to this end is not possible here. Export and import are for that.");
    const cursor = client.query(new Cursor<(string | null)[]>(sql, [], { rowMode: "array", types: { getTypeParser: () => (v: unknown) => v } as never }));
    const got: Raw[][] = [];
    let size = 0, capped = false, result: pg.QueryResult | null = null;
    const read = (n: number) => new Promise<(string | null)[][]>((ok, no) => cursor.read(n, (err, part, r) => { if (err) no(err); else { result = r || result; ok(part); } }));
    for (;;) {
      const part = await read(Math.min(500, keep.rows + 1 - got.length));
      if (!part.length) break;
      for (const r of part) {
        if (got.length >= keep.rows || size >= keep.bytes) { capped = true; break; }
        got.push(r.map((v, i) => raw(v, result!.fields[i].dataTypeID)));
        for (const v of r) size += v?.length || 0;
      }
      if (capped) break;
    }
    await cursor.close();
    const r = result as pg.QueryResult | null, fields = r?.fields || [];
    await learn(names, fields.map(f => f.dataTypeID));
    const columns = fields.map((f): DbColumn => ({ name: f.name, key: false, ...names.types.get(f.dataTypeID) || { type: "", kind: "text" } }));
    return { changed: fields.length ? null : r?.rowCount ?? null, columns: fields.length ? columns : null, rows: got, capped } satisfies Got;
  };
  const WORDS = "SET datestyle = 'ISO, YMD'; SET timezone = 'UTC'; SET intervalstyle = 'postgres'; SET extra_float_digits = 3; SET bytea_output = 'hex'";
  const stream: Link["stream"] = (sql, own) => {
    let cursor: Cursor<(string | null)[]> | null = null, n = 50;        // rows at once, by how big they turn out to be
    return { next: async () => {
      cursor ||= client.query(new Cursor<(string | null)[]>(sql, [], { rowMode: "array", types: { getTypeParser: () => (v: unknown) => v } as never }));
      const now = cursor, part = await new Promise<(string | null)[][]>((ok, no) => now.read(n, (err, all, r) => {
        if (err) no(err); else ok(own ? all.map(x => x.map((v, i) => hexed(raw(v, r.fields[i].dataTypeID)))) : all);
      })), size = part.reduce((s, r) => r.reduce((t, v) => t + (v?.length || 0), s), 1);
      n = Math.max(1, Math.min(PART.rows, 4 * n, Math.floor(part.length * PART.chars / size)));
      return part;
    }, cut: () => { closed = true; socket.destroy(); } };
  };
  const link: Link = { dialect, rows, run, stream, id: (client as unknown as { processID: number }).processID,
           stop: async id => { await rows("SELECT pg_cancel_backend($1::int)::text", [String(id)]); },
           begin: async () => { await client.query("BEGIN"); await client.query("SET LOCAL lock_timeout = '10s'"); },
           snapshot: async () => { await client.query(WORDS); await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"); },
           loading: async () => { await client.query(WORDS); },
           trusting: async () => {},
           change: async (text, values) => (await client.query({ text, values })).rowCount ?? 0,
           commit: async () => { await client.query("COMMIT"); },
           rollback: async () => { await client.query("ROLLBACK"); },
           // One after another on its connection, with nothing of anybody else in between.
           quick: async (sql, params) => {
             const on = client.query("SET statement_timeout = 3000"), got = rows(sql, params), off = client.query("RESET statement_timeout");
             const [, r] = await Promise.allSettled([on, got, off]);
             if (r.status === "rejected") throw r.reason;
             return r.value;
           },
           largest: async () => null,
           atomic: async () => true,
           settle: async () => { await client.query("").catch(() => {}); },
           roles: () => postgresRoles(rows), role: who => postgresRole(rows, v, who),
           databases: async () => (await rows(DATABASES, [])).map(([name, may]) => ({ name: name!, allowed: may === "true" })),
           schemas: async () => (await rows(SCHEMAS, [])).map(([name, on, n]) => ({ name: name!, shown: on === "true", count: Number(n) })),
           objects: async schema => (await rows(OBJECTS, [schema])).map(([name, kind, n]) => ({ name: name!, kind: KIND[kind!] || "table", rows: n === null ? null : Number(n) })),
           columns: async (schema, table) => (await rows(COLUMNS, [schema, table])).map(([name, type, typname, cat, key, fs, ft, fc, full, values]): DbColumn =>
             ({ name: name!, type: type!, kind: kindOf(typname!, cat!), key: key === "true", nullable: full !== "true", ...(fs && ft && fc ? { fk: { schema: fs, table: ft, column: fc } } : {}), ...(values ? { values: JSON.parse(values) as string[] } : {}) })),
           ddl, dropsIndex: () => true, finalEach: false,
           // It refuses what would break one.
           viewsOn: async () => [],
           usedBy: async () => [],
           size: async (schema, table) => { const [r] = await rows(SIZE, [schema, table]); return r?.[0] ? Number(r[0]) : null; },
           ties: async (schema, name) => {
             const all = await rows(TIES, [schema, name]), of = (how: string) => all.filter(r => r[0] === how).map(r => r[1]!);
             const kind = all.find(r => r[0] === "kind")?.[2];
             return kind ? { refer: of("refer"), views: of("views"), under: of("under"), parts: kind === "p", owns: of("owns"), restarts: false } : null;
           },
           view: async (schema, name) => {
             const [v] = await rows(VIEW, [schema, name]);
             if (!v) return null;
             const options = (JSON.parse(v[2] || "[]") as string[]).map(o => { const at = o.indexOf("="); return `${o.slice(0, at)}=${dialect.literal(o.slice(at + 1))}`; });
             return { query: v[0]!.trim().replace(/;$/, ""), ...(v[1] === "m" ? { material: true as const } : {}), ...(options.length ? { head: options.join(", ") } : {}) };
           },
           sequence: async (schema, name) => {
             const [s] = await rows(SEQUENCE, [schema, name]);
             if (!s) return null;
             const [at] = await rows(`SELECT last_value::text, is_called::text FROM ${dialect.quote(schema)}.${dialect.quote(name)}`, []).catch(() => []);
             const next = !at ? "" : at[1] === "true" ? String(BigInt(at[0]!) + BigInt(s[0]!)) : at[0]!;
             return { next, step: s[0]!, min: s[1]!, max: s[2]!, cycle: s[3] === "true", ...(s[4] ? { owner: s[4] } : {}) };
           },
           blank: async (schema): Promise<TableBlank> => ({ types: [...TYPE_NAMES, ...(await rows(OWN_TYPES, [])).map(r => r[0]!)].filter(t => !/serial$/.test(t)),
                                                            keys: (await rows(KEYS, [schema])).map(([table, column, type]) => ({ table: table!, column: column!, type: type! })) }),
           structure: async (schema, table) => {
             const at = [schema, table], [view] = await rows(DEFINITION, at), own = new Map((await rows(MAKING, at)).map(r => [r[0], r])), enums = new Map((await rows(ENUMS, at)).map(r => [r[0], JSON.parse(r[1]!) as string[]]));
             const columns = (await link.columns(schema, table)).map((c): Column => {
               const [, value, identity, generated, comment, collation] = own.get(c.name) || [];
               return { name: c.name, type: c.type, nullable: !!c.nullable, key: c.key, default: value || "", ...(c.fk ? { fk: c.fk } : {}), ...(comment ? { comment } : {}), ...(collation ? { collation } : {}), ...(enums.has(c.name) ? { values: enums.get(c.name)! } : {}),
                        ...(identity ? { auto: true as const } : {}), ...(generated ? { fixed: "Its values are worked out by the database." } : {}) };
             });
             const indexes = (await rows(MADE_INDEXES, at)).map(([name, def, unique, key, method, constraint, names, uses, plain]): Index => {
               const on = plain === "true" ? JSON.parse(names || "[]") as string[] : null;
               return { name: name!, shown: on ? on.join(", ") : def!.replace(/^.*? USING \w+ /s, ""), columns: on, uses: JSON.parse(uses || "[]") as string[],
                        unique: unique === "true", key: key === "true", method: method!, ...(constraint === "true" ? { constraint: true } : {}) };
             });
             return { view: !!view, ...(view?.[0] ? { definition: view[0].trim() } : {}), columns, indexes,
                      types: [...TYPE_NAMES, ...(await rows(OWN_TYPES, [])).map(r => r[0]!)], methods: (await rows(METHODS, [])).map(r => r[0]!) };
           },
           // Its own words from the method on: USING btree (a, lower(b)) WHERE c
           indexes: async (schema, table) => (await rows(INDEXES, [schema, table])).map(([name, def, unique]) =>
             ({ name: name!, columns: def!.replace(/^.*? USING (\w+) \((.*)$/s, (_m, how: string, rest: string) => `${how === "btree" ? "" : `${how}: `}${rest.replace(/\)$/, "")}`), unique: unique === "true" })),
           readOnly: async on => { await client.query(on ? "BEGIN READ ONLY" : "ROLLBACK"); if (on) await client.query("SELECT 1"); },
           whole: async (text, values) => (await client.query<(string | Buffer | null)[]>({ text, values, rowMode: "array" })).rows[0]?.[0] ?? null,
           product: "PostgreSQL", version: v.split(" ")[0],
           close: async () => { closed = true; await client.end().catch(() => {}); } };
  return link;
}
