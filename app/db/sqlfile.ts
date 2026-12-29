// SQL into a file that you chose: for the changes that a comparison would make, to
// be read first, kept, or run by somebody else. It has its name only once it is whole.
import fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { SqlFileAnswer } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { begun, flat, remove, unfinished } from "./export.ts";
import { Refusal } from "./process.ts";

const stamp = (now: Date) => `${now.toISOString().slice(0, 16).replace("T", " ")} UTC`;
// `whole`: all of it is one transaction, which MariaDB and MySQL can only do for rows.
export function around(product: SqlProduct, what: string[], whole: boolean, now = new Date()): { head: string; foot: string } {
  const my = product !== "PostgreSQL", said = [...what, `Made for ${product} by OwlShell on ${stamp(now)}`].map(l => `-- ${flat(l)}`);
  const head = my ? ["SET NAMES utf8mb4;", "SET @old_time_zone = @@time_zone, @old_sql_mode = @@sql_mode;", `SET time_zone = '+00:00', sql_mode = ${whole ? "'STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO,NO_ENGINE_SUBSTITUTION'" : "CONCAT(REPLACE(@@sql_mode, 'NO_BACKSLASH_ESCAPES', ''), ',STRICT_ALL_TABLES')"};`]
    : ["BEGIN;", "SET LOCAL client_encoding = 'UTF8';", "SET LOCAL standard_conforming_strings = on;", "SET LOCAL timezone = 'UTC';", "SET LOCAL datestyle = 'ISO, YMD';", "SET LOCAL intervalstyle = 'postgres';"];
  return { head: `${[...said, "", ...head].join("\n")}\n\n`, foot: `\n${[...(my ? [...(whole ? ["COMMIT;"] : []), "SET time_zone = @old_time_zone, sql_mode = @old_sql_mode;"] : ["COMMIT;"])].join("\n")}\n` };
}

let nth = 0;
export async function writeSql(target: string, chunks: Iterable<string> | AsyncIterable<string>): Promise<SqlFileAnswer> {
  const part = `${target}.${process.pid}-${++nth}.sql.part`;
  try {
    begun(part);
    await pipeline(Readable.from(chunks), fs.createWriteStream(part, { flags: "wx", flush: true }));
    const { size } = fs.statSync(part);
    fs.renameSync(part, target);
    unfinished.delete(part);
    return { done: { path: target, bytes: size } };
  } catch (err) {
    remove(part);
    const code = err instanceof Error && "code" in err ? err.code : "";
    return { failed: err instanceof Refusal ? err.said : code === "ENOSPC" ? { error: "The disk is full." } : code === "EACCES" || code === "EROFS" || code === "EPERM" ? { error: "You may not write there.", detail: target } : { error: err instanceof Error ? err.message : String(err) } };
  }
}
