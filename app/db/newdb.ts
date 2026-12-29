// A new database on the server of a group: by itself, or for a copy, which makes
// it when it runs and takes it away again when it fails.
import type { DatabasePlan, TableBlank } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import type { Side } from "./copy.ts";
import type { Connections } from "./index.ts";
import { Refusal } from "./process.ts";
import { mariadb, postgres } from "./sql.ts";

// The same for MongoDB, which also takes no two that differ only in capitals.
export function wrongDocs(name: string, have: string[]): string | undefined {
  const same = have.find(n => n.toLowerCase() === name.toLowerCase());
  return !name ? "Give the new database a name." : Buffer.byteLength(name) > 63 ? "That name is too long." : /[/\\. "$*<>:|?\0]/.test(name) ? "The name of a database cannot have a space, a dot, a slash, or one of \" $ * < > : | ? in it."
    : ["admin", "local", "config"].includes(name.toLowerCase()) ? `${name} belongs to MongoDB itself. Choose another name.` : same ? `There is already a database called ${same}. Choose another name.` : undefined;
}
const dialect = (p: SqlProduct) => (p === "PostgreSQL" ? postgres : mariadb);
// MariaDB before 11.6 would take one that has not all letters, unless it is told.
export const createSql = (p: SqlProduct, name: string): string => `CREATE DATABASE ${dialect(p).quote(name)}${p === "PostgreSQL" ? "" : " CHARACTER SET utf8mb4"}`;
export const dropSql = (p: SqlProduct, name: string): string => `DROP DATABASE ${dialect(p).quote(name)}`;
export function wrongName(p: SqlProduct, name: string, have: string[]): string | undefined {
  const pg = p === "PostgreSQL";
  return !name.trim() ? "Give the new database a name." : (pg ? Buffer.byteLength(name) > 63 : [...name].length > 64) ? "That name is too long." : name.includes("\0") ? "That is not a name."
    : have.includes(name) ? `There is already a database called ${name}. Choose another name.` : undefined;
}
// One that a new database of PostgreSQL does not have by itself.
export const schemaSql = (name: string): string => `CREATE SCHEMA ${postgres.quote(name)}`;
export const wrongSchema = (name: string): string | undefined =>
  !name.trim() ? "Give the schema a name." : Buffer.byteLength(name) > 63 ? "The name of the schema is too long." : name.includes("\0") ? "That is not a name for a schema."
    : /^pg_/.test(name) || name === "information_schema" ? "PostgreSQL keeps that schema name for itself. Choose another one." : undefined;
export async function planDatabase(links: Connections, group: string, name: string): Promise<DatabasePlan> {
  const { product, readOnly } = links.about(group), no = readOnly ? "This group is read-only." : wrongName(product, name, (await links.names(group)).map(d => d.name));
  return no ? { sql: "", no } : { sql: createSql(product, name) };
}

// The other end of a copy, which is not there until the copy runs. Before that it is empty.
export function newSide(links: Connections, group: string, name: string, schema = "public"): Side {
  const { product, readOnly } = links.about(group), pg = product === "PostgreSQL";
  let made: string | null = null;    // as the server calls it
  return { at: { group, database: name, schema: pg ? schema : name }, product, readOnly,
    ask: async <T>(a: Parameters<Side["ask"]>[0]): Promise<T> => {
      if (made !== null) return links.ask<T>(group, made, a);
      if (a.what === "objects") return [] as T;
      // Its own types, such as an enum, belong to one database of PostgreSQL. The others have the same everywhere.
      if (a.what === "blank") return { types: pg ? [] : (await links.server<TableBlank>(group, { what: "blank", schema: "" })).types, keys: [] } satisfies TableBlank as T;
      throw new Refusal({ error: `The database ${name} is not there yet.` });
    },
    fresh: {
      plan: async () => {
        const no = pg ? wrongSchema(schema) : undefined;
        return no ? { sql: "", no } : planDatabase(links, group, name);
      },
      schema: pg && schema !== "public" ? schemaSql(schema) : null,
      make: async () => (made = await links.create(group, name)),
      drop: async () => { if (made !== null) await links.drop(group, made); },
      undo: dropSql(product, name),
    } };
}
