// MariaDB, and MySQL: they share a driver, and the server says which it is.
import net from "node:net";
import type { SqlProduct } from "../types/ipc.ts";
import type { Duplex } from "node:stream";
import mariadb, { type FieldInfo, type UpsertResult } from "mariadb";
import type { ColumnKind, DbColumn, DbObject } from "../types/db.ts";
import { valuesOf } from "./carry.ts";
import { mariadbDdl as ddl, readCreate, readView, type Column, type Index } from "./ddl.ts";
import { PART, hexed, type Link, type Opening, type Raw } from "./link.ts";
import { mariadbRole, mariadbRoles } from "./roles.ts";
import { mariadb as dialect } from "./sql.ts";

// Only the ones that the user may see are ever told of.
const DATABASES = `SELECT schema_name FROM information_schema.schemata
  WHERE LOWER(schema_name) NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys') ORDER BY schema_name`;
// A schema and a database are one thing here, and a connection is for one of them.
const SCHEMAS = "SELECT DATABASE(), CAST(COUNT(*) AS CHAR) FROM information_schema.tables WHERE table_schema = DATABASE()";
const OBJECTS = `SELECT table_name, table_type, CAST(table_rows AS CHAR) FROM information_schema.tables
  WHERE table_schema = ? ORDER BY table_name`;
const COLUMNS = `SELECT c.column_name, c.column_type, c.data_type, c.column_key, k.referenced_table_schema, k.referenced_table_name, k.referenced_column_name, c.is_nullable
  FROM information_schema.columns c
  LEFT JOIN (SELECT table_schema, table_name, column_name, MIN(referenced_table_schema) referenced_table_schema,
      MIN(referenced_table_name) referenced_table_name, MIN(referenced_column_name) referenced_column_name
    FROM information_schema.key_column_usage u WHERE referenced_table_name IS NOT NULL AND table_schema = ? AND table_name = ?
      AND NOT EXISTS (SELECT 1 FROM information_schema.key_column_usage o WHERE o.constraint_schema = u.constraint_schema
        AND o.constraint_name = u.constraint_name AND o.table_name = u.table_name AND o.ordinal_position > 1)
    GROUP BY table_schema, table_name, column_name) k ON k.column_name = c.column_name
  WHERE c.table_schema = ? AND c.table_name = ? ORDER BY c.ordinal_position`;
const INDEXES = `SELECT index_name, GROUP_CONCAT(COALESCE(column_name, '(expression)') ORDER BY seq_in_index SEPARATOR ', '), CAST(MIN(non_unique) AS CHAR)
  FROM information_schema.statistics WHERE table_schema = ? AND table_name = ? GROUP BY index_name ORDER BY index_name`;
const ATOMIC = `SELECT e.transactions FROM information_schema.tables t JOIN information_schema.engines e ON e.engine = t.engine
  WHERE t.table_schema = ? AND t.table_name = ?`;
// A view can be read by whoever may read its rows, but its query not always.
const DEFINITION = "SELECT view_definition FROM information_schema.views WHERE table_schema = ? AND table_name = ?";
const VIEWS = "SELECT table_name, view_definition FROM information_schema.views WHERE table_schema = ? AND LOCATE(?, view_definition) > 0 AND LOCATE(?, view_definition) > 0 ORDER BY table_name";
const VIEW = "SELECT view_definition, check_option FROM information_schema.views WHERE table_schema = ? AND table_name = ?";
const VIEW_USERS = "SELECT CONCAT('the view ', table_name) FROM information_schema.views WHERE table_schema = ? AND LOCATE(?, view_definition) > 0 AND table_name <> ? ORDER BY table_name";
const TABLE = "SELECT (SELECT COUNT(*) FROM information_schema.columns c WHERE c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.extra LIKE '%auto_increment%') FROM information_schema.tables t WHERE t.table_schema = ? AND t.table_name = ? AND t.table_type LIKE '%TABLE%'";
const REFERRERS = `SELECT DISTINCT IF(table_schema = referenced_table_schema, table_name, CONCAT(table_schema, '.', table_name)) AS name FROM information_schema.key_column_usage
  WHERE referenced_table_schema = ? AND referenced_table_name = ? AND NOT (table_schema = referenced_table_schema AND table_name = referenced_table_name) ORDER BY name`;
const DEFAULT_USERS = "SELECT CONCAT(table_name, '.', column_name) FROM information_schema.columns WHERE table_schema = ? AND LOCATE(?, column_default) > 0 ORDER BY table_name, ordinal_position";
const KEYS = `SELECT c.table_name, MIN(c.column_name), MIN(c.column_type) FROM information_schema.columns c
  WHERE c.table_schema = ? AND c.column_key = 'PRI' GROUP BY c.table_name HAVING COUNT(*) = 1 ORDER BY c.table_name`;
const TYPE_NAMES = ["varchar(200)", "text", "longtext", "int", "bigint", "decimal(12,2)", "tinyint(1)", "date", "datetime", "timestamp", "time", "json", "enum('a','b')",
  "double", "float", "smallint", "bigint unsigned", "char(2)", "varbinary(16)", "blob", "longblob"];
// Those that came to MariaDB later, and MySQL does not have.
const NEWER: [string, number, number][] = [["uuid", 10, 7], ["inet4", 10, 10], ["inet6", 10, 5]];
export function newer(product: SqlProduct, version: string): string[] {
  const [a, b] = version.split(".").map(n => parseInt(n, 10));
  return product === "MariaDB" ? NEWER.filter(([, x, y]) => a > x || (a === x && b >= y)).map(([t]) => t) : [];
}
const kindOf = (type: string): ColumnKind =>
  /^(tinyint|smallint|mediumint|int|bigint|decimal|float|double)$/i.test(type) ? "number"
    : /blob$|binary$/i.test(type) ? "binary" : /^json$/i.test(type) ? "json" : /text$|char$/i.test(type) ? "text" : "other";
const objectKind = (t: string): DbObject["kind"] => (/VIEW/i.test(t) ? "view" : /SEQUENCE/i.test(t) ? "sequence" : "table");

// Once it has handed the socket to TLS, the driver takes every listener for data
// off it. On a real socket TLS has none there. In a tunnel it does, and without
// it nothing arrives, so only the driver's own goes, which was there first.
function keepTls(socket: Duplex): Duplex {
  if (socket instanceof net.Socket) return socket;
  const all = socket.removeAllListeners.bind(socket);
  socket.removeAllListeners = event => {
    if (event !== "data") return all(event);
    const own = socket.listeners("data")[0] as (() => void) | undefined;
    return own ? socket.off("data", own) : socket;
  };
  return socket;
}

// As the server sends it, which is text and exact, but for what is bytes.
const BINARY = 63;                   // the collation of what is not text
const isBinary = (f: FieldInfo) => /BLOB|STRING|GEOMETRY/.test(f.type) && f.collation?.index === BINARY;
const raw = (f: FieldInfo): Raw => {
  if (String(f.type) === "BIT") { const b = f.buffer(); return b && BigInt(`0x${b.toString("hex") || "0"}`).toString(); }
  return isBinary(f) ? f.buffer() : f.string();
};
const describe = (f: FieldInfo): DbColumn => {
  const t = String(f.type).toLowerCase(), text = /blob|string|var_string/.test(t);
  const name = f.dataTypeName || (isBinary(f) ? "binary" : text ? "text" : t.replace(/^new/, ""));
  return { name: f.name(), type: name, key: false, kind: isBinary(f) ? "binary" : /json/.test(name) ? "json" : text ? "text"
    : /^(tiny|short|small|int24|mediumint|int|long|longlong|bigint|(new)?decimal|float|double|bit)/.test(t) ? "number" : "other" };
};

export async function open({ to, password, socket, tls, onLost }: Opening): Promise<Link> {
  const c = await mariadb.createConnection({
    host: to.host, port: to.port || 3306, user: to.user, password, database: to.database || undefined,
    ssl: tls || false,
    stream: use => { use(undefined, tls ? keepTls(socket) : socket); },
    // Without TLS the way there is private: this computer, inside SSH, or a network
    // that you said is, by turning encryption off.
    allowPublicKeyRetrieval: !tls,
    // A server could otherwise ask for any file of yours.
    permitLocalInfile: false,
    connectTimeout: 0,               // index.ts has one for the whole of it
    multipleStatements: false,
  });
  let closed = false;
  c.on("error", () => {});
  c.on("end", () => { if (!closed) { closed = true; onLost(); } });
  if (to.readOnly) await c.query("SET SESSION TRANSACTION READ ONLY");
  const [{ v }] = await c.query("SELECT VERSION() AS v") as { v: string }[];
  // Sent apart from the values, and never put together with them here.
  const ask = (sql: string, params: string[]) => c.execute({ sql, rowsAsArray: true }, params) as Promise<unknown[][]>;
  const rows: Link["rows"] = async (sql, params) =>
    (await ask(sql, params)).map(r => r.map(x => (x === null || typeof x === "string" ? x : Buffer.isBuffer(x) ? x.toString("utf8") : String(x))));
  // Never prepared: MariaDB answers a prepared one with what a view was when it was first asked.
  const showCreate = async (schema: string, name: string): Promise<string | null> => {
    const [r] = await c.query({ sql: `SHOW CREATE TABLE ${dialect.quote(schema)}.${dialect.quote(name)}`, rowsAsArray: true }) as unknown[][];
    return typeof r?.[1] === "string" ? r[1] : null;
  };
  const run: Link["run"] = (sql, keep) => new Promise((resolve, reject) => {
    const got: Raw[][] = [];
    let size = 0, capped = false, columns: DbColumn[] | null = null, ok: UpsertResult | null = null;
    const done = () => resolve({ changed: ok ? ok.affectedRows : null, columns, rows: got, capped });
    const s = c.queryStream({ sql, rowsAsArray: true, typeCast: raw as never });
    s.on("fields", (f: FieldInfo[]) => { if (f?.length) columns = f.map(describe); });
    s.on("data", (r: Raw[] | UpsertResult) => {
      if (!Array.isArray(r)) { ok = r; return; }
      if (capped) return;            // on its way already when it was told to stop
      if (got.length >= keep.rows || size >= keep.bytes) { capped = true; keep.enough(); return; }
      got.push(r);
      for (const v of r) size += v?.length || 0;
    });
    // Told to stop because there was enough of it: that is not an error.
    s.on("error", (err: Error) => { if (capped) done(); else reject(err); });
    s.on("end", done);
  });
  const product = /mariadb/i.test(v) ? "MariaDB" : "MySQL";
  const stream: Link["stream"] = (sql, own) => {
    let from: AsyncIterator<(string | null)[]> | null = null, over = false;
    return { next: async () => {
      from ||= (c.queryStream({ sql, rowsAsArray: true, typeCast: ((f: FieldInfo) => (own ? hexed(raw(f)) : f.string())) as never }) as AsyncIterable<(string | null)[]>)[Symbol.asyncIterator]();
      const part: (string | null)[][] = [];
      for (let size = 0; !over && part.length < PART.rows && size < PART.chars;) {
        const r = await from.next();
        if (r.done) { over = true; break; }
        part.push(r.value);
        for (const v of r.value) size += v?.length || 0;
      }
      return part;
    }, cut: () => { closed = true; socket.destroy(); } };
  };
  let trusted = false;
  const link: Link = { dialect, rows, run, stream, id: c.threadId || 0,
           stop: async id => { await c.query(`KILL QUERY ${Number(id)}`); },
           begin: async () => {
             // Otherwise a value that does not fit is cut to one that does, and called saved.
             await c.query("SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',STRICT_ALL_TABLES'), SESSION innodb_lock_wait_timeout = 10, SESSION lock_wait_timeout = 10");
             await c.query("START TRANSACTION");
           },
           snapshot: async () => {
             // The other end can keep it waiting for long.
             await c.query("SET SESSION time_zone = '+00:00', net_write_timeout = 3600");
             await c.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
             await c.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
           },
           // A 0 is a number here and not the next one, and a date of zeros is taken as it is.
           loading: async () => { await c.query("SET SESSION time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ENGINE_SUBSTITUTION'"); },
           trusting: async on => { if (on !== trusted) { await c.query(`SET SESSION foreign_key_checks = ${on ? 0 : 1}`); trusted = on; } },
           // Of an UPDATE these are the rows it found, changed or not.
           // Without any, as plain text: not every statement can be prepared.
           change: async (sql, params) => (await (params.length ? c.execute(sql, params) : c.query(sql)) as UpsertResult).affectedRows,
           commit: async () => { await c.query("COMMIT"); },
           rollback: async () => { await c.query("ROLLBACK"); },
           quick: (sql, params) => rows(product === "MySQL" ? sql.replace(/^SELECT/, "SELECT /*+ MAX_EXECUTION_TIME(3000) */") : `SET STATEMENT max_statement_time=3 FOR ${sql}`, params),
           largest: async () => Number((await rows("SELECT CAST(@@max_allowed_packet AS CHAR)", []))[0]?.[0]) || null,
           atomic: async (schema, table) => (await rows(ATOMIC, [schema, table]))[0]?.[0] === "YES",
           settle: async () => { await c.query("DO 0").catch(() => {}); },
           roles: () => mariadbRoles(rows, product), role: who => mariadbRole(rows, product, who),
           databases: async () => (await rows(DATABASES, [])).map(([name]) => ({ name: name!, allowed: true })),
           schemas: async () => (await rows(SCHEMAS, [])).map(([name, n]) => ({ name: name!, shown: true, count: Number(n) })),
           objects: async schema => (await rows(OBJECTS, [schema])).map(([name, type, n]) => {
             const kind = objectKind(type!);
             return { name: name!, kind, rows: kind === "table" && n !== null ? Number(n) : null };
           }),
           columns: async (schema, table) => (await rows(COLUMNS, [schema, table, schema, table])).map(([name, type, data, key, fs, ft, fc, empty]): DbColumn =>
             ({ name: name!, type: type!, kind: kindOf(data!), key: key === "PRI", nullable: empty === "YES", ...(fs && ft && fc ? { fk: { schema: fs, table: ft, column: fc } } : {}), ...(/^enum$/i.test(data!) ? { values: valuesOf(type!) } : {}) })),
           indexes: async (schema, table) => (await rows(INDEXES, [schema, table])).map(([name, columns, not]) => ({ name: name!, columns: columns!, unique: not === "0" })),
           ddl, dropsIndex: i => i.uses.length === 1, finalEach: true,
           viewsOn: async (schema, table, column) => (await rows(VIEWS, [schema, `${dialect.quote(schema)}.${dialect.quote(table)}`, `.${dialect.quote(column)}`])).map(r => r[0]!),
           usedBy: async (schema, name) => {
             const own = `${dialect.quote(schema)}.${dialect.quote(name)}`;
             return [...await rows(DEFAULT_USERS, [schema, own]), ...await rows(VIEW_USERS, [schema, own, name])].map(r => r[0]!);
           },
           size: async (schema, table) => {
             // MySQL would tell what it knew up to a day ago.
             if (product === "MySQL") await c.query("SET SESSION information_schema_stats_expiry = 0").catch(() => {});
             const [r] = await rows("SELECT data_length FROM information_schema.tables WHERE table_schema = ? AND table_name = ?", [schema, table]);
             return r?.[0] ? Number(r[0]) : null;
           },
           ties: async (schema, name) => {
             const [t] = await rows(TABLE, [schema, name]);
             if (!t) return null;
             const own = `${dialect.quote(schema)}.${dialect.quote(name)}`;
             return { refer: (await rows(REFERRERS, [schema, name])).map(r => r[0]!), views: (await rows(VIEW_USERS, [schema, own, name])).map(r => r[0]!.replace(/^the view /, "")),
                      under: [], parts: false, owns: [], restarts: t[0] !== "0" };
           },
           view: async (schema, name) => {
             const [v] = await rows(VIEW, [schema, name]);
             if (!v) return null;
             const head = v[0] ? readView(await showCreate(schema, name) || "") : null;
             if (!head) throw new Error("You may not see the query of this view, so it cannot be changed here.");
             return { query: v[0]!, ...head, ...(v[1] && v[1] !== "NONE" ? { tail: `WITH ${v[1]} CHECK OPTION` } : {}) };
           },
           sequence: async (schema, name) => {
             if (product !== "MariaDB") return null;
             const [s] = await rows(`SELECT next_not_cached_value, increment, minimum_value, maximum_value, cycle_option, cache_size FROM ${dialect.quote(schema)}.${dialect.quote(name)}`, []);
             if (!s) return null;
             const [owner] = await rows(DEFAULT_USERS, [schema, `${dialect.quote(schema)}.${dialect.quote(name)}`]);
             return { next: s[0]!, step: s[1]!, min: s[2]!, max: s[3]!, cycle: s[4] !== "0", ...(Number(s[5]) > 1 ? { ahead: true as const } : {}), ...(owner ? { owner: owner[0]! } : {}) };
           },
           blank: async schema => ({ types: [...TYPE_NAMES, ...newer(product, v)],
                                     keys: (await rows(KEYS, [schema])).map(([table, column, type]) => ({ table: table!, column: column!, type: type! })) }),
           structure: async (schema, table) => {
             const [view] = await rows(DEFINITION, [schema, table]);
             // Without the right to see it there is less to show, and nothing to change.
             const create = view ? null : await showCreate(schema, table).catch(() => null);
             const made = create ? readCreate(create) : null;
             const columns = (await link.columns(schema, table)).map((c): Column => ({
               name: c.name, type: c.type, nullable: !!c.nullable, default: "", ...(made?.columns.get(c.name) || (view ? {} : { fixed: "OwlShell cannot read how this column is made, so it is not changed here." })),
               key: c.key, ...(c.fk ? { fk: c.fk } : {}) }));
             const indexes = made?.indexes || (await link.indexes(schema, table)).map((i): Index => ({ name: i.name, shown: i.columns, columns: null, uses: [], unique: i.unique, method: "btree", key: i.name === "PRIMARY" }));
             const options = /DEFAULT CHARSET=\w+(?: COLLATE=\w+)?/.exec(create?.split("\n").find(l => l.startsWith(")")) || "")?.[0];
             return { view: !!view, ...(view?.[0] ? { definition: view[0] } : {}), columns, indexes, ...(options ? { options } : {}),
                      types: [...TYPE_NAMES, ...newer(product, v)], methods: ["btree", "fulltext", "spatial"] };
           },
           readOnly: async on => { if (on) await c.query("SET SESSION net_write_timeout = 3600"); await c.query(on ? "START TRANSACTION READ ONLY" : "ROLLBACK"); },
           whole: async (sql, params) => { const v = (await ask(sql, params))[0]?.[0]; return v === null || v === undefined ? null : Buffer.isBuffer(v) ? v : String(v); },
           product, version: /^[\d.]+/.exec(v)?.[0] || v,
           close: async () => { closed = true; await c.end().catch(() => c.destroy()); } };
  return link;
}
