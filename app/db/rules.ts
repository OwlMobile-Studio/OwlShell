// What both the window and the process of a connection go by. Nothing of Node's
// belongs here.
import type { RightsOn } from "../types/db.ts";
import type { Product, SqlProduct } from "../types/ipc.ts";
import type { Engine, SqlEngine } from "../types/settings.ts";
// Whether it speaks SQL. Asked before anything that makes SQL gets to see it, as
// that takes whatever is not PostgreSQL for MariaDB.
export const isSql = (e: Engine): e is SqlEngine => e !== "mongodb";
export const isSqlProduct = (p: Product): p is SqlProduct => p !== "MongoDB";

// A command as mongosh has it, and not SQL.
export const isCommand = (text: string): boolean => /^(?:[\s;]|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*db\s*[.[]/.test(text.slice(0, 5000));

export const FILTER_OPS = ["contains", "=", "<>", ">", "<", "is NULL", "is not NULL"] as const;
// How many rows a page has. More than the last of these takes the window long
// to draw, whatever the database does.
export const SIZES = [100, 500, 1000, 2000] as const;
export const SIZE = 500;             // until you choose another
export const sizeOf = (n: unknown): number => (SIZES.some(x => x === n) ? n as number : SIZE);
// The most that one query of an agent gives it, of the same sizes. Few to begin
// with: they go to another company, and fill what it can keep in mind.
export const AGENT_ROWS = 100;
export const agentRowsOf = (n: unknown): number => (SIZES.some(x => x === n) ? n as number : AGENT_ROWS);

// A user of MariaDB or MySQL is one name at one host. A role, and all in PostgreSQL, is only a name.
export const whoName = (w: { name: string; host?: string }): string => (w.host ? `${w.name}@${w.host}` : w.name);
// Given to them, on just this. Only that can be taken away here.
// What a right is on, in a sentence.
export const rightPlace = (o: { kind: RightsOn["kind"]; schema: string; name: string }): string => (o.kind === "newtable" || o.kind === "newsequence" ? `${o.kind === "newtable" ? "tables" : "sequences"} that ${o.name} makes later in ${o.schema}` : o.name);
export const isDirect = (o: { from: RightsOn["from"] }, right: string): boolean => !!o.from[right]?.some(f => f.by === "own" && !f.over && !f.columns);

// ---- the servers of a cluster of MongoDB, as they are typed: a.example.com:27017, b.example.com
export interface Host { host: string; port: number | string | null }
export const splitHosts = (text: string): Host[] => text.split(",").map(t => t.trim()).filter(Boolean).map(t => {
  const m = /^\[([^\]]+)\](?::(.*))?$/.exec(t) || (t.split(":").length > 2 ? null : /^([^:]*)(?::(.*))?$/.exec(t));      // more than one ":" and no brackets is an IPv6 address alone
  return m ? { host: m[1]!, port: m[2] || null } : { host: t, port: null };
});
export const hostText = (h: Host): string => `${h.host.includes(":") ? `[${h.host}]` : h.host}${h.port ? `:${h.port}` : ""}`;
export const hostsOf = (d: { host: string; port: number | string | null; more?: string[] }): Host[] => [{ host: d.host, port: d.port }, ...splitHosts((d.more || []).join(","))];

// ---- MongoDB's rights: those that have a column, and the roles it comes with. DOC_ANY are
// for the whole server, and only there in admin.
export const DOC_RIGHTS = ["find", "insert", "update", "remove", "createIndex", "dropCollection"] as const;
export const DOC_ROLES = ["read", "readWrite", "dbAdmin", "userAdmin", "dbOwner"] as const;
export const DOC_ANY = ["readAnyDatabase", "readWriteAnyDatabase", "dbAdminAnyDatabase", "userAdminAnyDatabase", "clusterMonitor", "clusterManager", "clusterAdmin", "hostManager", "backup", "restore", "root"] as const;
// Rows that differ on one page, when two tables are compared.
export const ROW_PAGE = 200;
