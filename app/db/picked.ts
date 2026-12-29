// Files that were chosen to become a value. The window has a number for each,
// and what to show of it, but never where it is. The bytes are read when the SQL
// is put together, and those are the ones that are saved.
import fs from "node:fs";
import path from "node:path";
import { bytesAs } from "./bytes.ts";
import type { FileBytes, Sent } from "./sql.ts";
import type { DbFile, TableChanges } from "../types/db.ts";

export const MOST = 16 << 20;        // of one file, which has to fit in one statement
const ALL = 64 << 20;                // and of all that are saved at once
export interface Where { path: string; name: string; bytes: number; changed: number }
export type Wheres = Record<string, Where>;

export const isFile = (v: unknown): v is DbFile => typeof v === "object" && v !== null && typeof (v as { file?: unknown }).file === "number";
const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;

// As it was when it was chosen, or not at all.
export function readFile(w: Where): Buffer {
  let data: Buffer | null = null;
  try { const s = fs.statSync(w.path); if (s.size === w.bytes && s.mtimeMs === w.changed) data = fs.readFileSync(w.path); } catch { /* gone */ }
  if (!data || data.length !== w.bytes) throw new Error(`"${w.name}" was changed or removed after you chose it. Choose it again.`);
  return data;
}

export class Picked {
  files = new Map<number, Where>();
  made = 0;
  add(file: string): DbFile {
    const s = fs.statSync(file), name = path.basename(file);
    if (!s.isFile()) throw new Error(`"${name}" is not a file.`);
    if (s.size > MOST) throw new Error(`"${name}" is ${mb(s.size)}. A value can be put in from a file of up to ${mb(MOST)}.`);
    const head = Buffer.alloc(Math.min(16, s.size)), fd = fs.openSync(file, "r");
    try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
    const id = ++this.made;
    this.files.set(id, { path: file, name, bytes: s.size, changed: s.mtimeMs });
    return { file: id, name, bytes: s.size, head: head.toString("hex") };
  }
  #where(id: number): Where {
    const w = this.files.get(id);
    if (!w) throw new Error("That file is not known any more. Choose it again.");
    return w;
  }
  bytes(id: number, whole: boolean): { data: string } { return bytesAs(readFile(this.#where(id)), whole); }
  // The ones that these changes speak of, for the process that saves them.
  in(changes: TableChanges): Wheres {
    const out: Wheres = {};
    for (const set of [...changes.changed.map(r => r.set), ...changes.added]) for (const v of Object.values(set)) if (isFile(v)) out[v.file] = this.#where(v.file);
    return out;
  }
}

// In the process of the connection: every file in the changes becomes its bytes.
// `largest` is what the server takes in one statement, or null for no such limit.
export function withBytes(at: TableChanges, files: Wheres, largest: number | null): { changed: { key: string[]; set: Record<string, Sent | null> }[]; added: Record<string, Sent | null>[] } {
  const read = new Map<number, FileBytes>();
  let all = 0;
  const one = (v: string | DbFile | null): Sent | null => {
    if (!isFile(v)) return v;
    const have = read.get(v.file), w = files[v.file];
    if (have) return have;
    if (!w) throw new Error("That file is not known any more. Choose it again.");
    if (largest !== null && w.bytes > largest - 4096) throw new Error(`"${w.name}" is ${mb(w.bytes)}, and this server takes no more than ${mb(largest)} at once. Its setting for that is max_allowed_packet.`);
    if ((all += w.bytes) > ALL) throw new Error(`These files are more than ${mb(ALL)} together. Save some of them first.`);
    const made = { name: w.name, data: readFile(w) };
    read.set(v.file, made);
    return made;
  };
  const row = (set: Record<string, string | DbFile | null>) => Object.fromEntries(Object.entries(set).map(([n, v]) => [n, one(v)]));
  return { changed: at.changed.map(r => ({ key: r.key, set: row(r.set) })), added: at.added.map(row) };
}
