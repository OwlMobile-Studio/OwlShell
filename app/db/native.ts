// The programs that come with a database, to save a whole one or some tables, and to put it back:
// pg_dump and pg_restore, mariadb-dump and mysqldump, mongodump and mongorestore. OwlShell does without them for
// all else. They are started with a list of arguments, never through a shell. The
// password is in a file only for you, and they connect by relay.ts.
//
// A .sql file goes back in with script.ts, and not with psql or mysql: those can be
// told from inside the file to start any program.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { createGzip } from "node:zlib";
import { readDoc, type Field } from "./bson.ts";
import { open as openFile, take } from "./import.ts";
import type { BackupWish, NativeAnswer, NativePlan, RestoreWish } from "../types/db.ts";
import type { Product, SqlProduct } from "../types/ipc.ts";

export interface Way { user: string; password: string; product: Product; version: string; readOnly: boolean; authDb: string; open(socket: string, idle: boolean): Promise<void>; shut(socket: string): Promise<string | null> }
export interface Program { path: string; version: string; maria: boolean }
interface Plan { idle?: boolean; id: number; way: Way; program: Program; args: string[]; pg: boolean; mongo?: boolean; gzip: boolean; shown: NativePlan; file?: string; bytes?: number; changed?: number }
interface Job { child: ChildProcess | null; stopped: boolean }
const STOPPED = "Stopped.", KEPT = 400, DIR = "owlshell-db-";
const major = (v: string) => parseInt(v, 10) || 0;

// ---- where they are ------------------------------------------------------------
const INSTALL: Record<Product, string> = { PostgreSQL: "postgresql-client", MariaDB: "mariadb-client", MySQL: "mysql-client", MongoDB: "mongodb-database-tools" };
const under = (dir: string, rest: string, fit: RegExp): string[] => { try { return fs.readdirSync(dir).filter(n => fit.test(n)).map(n => path.join(dir, n, rest)); } catch { return []; } };
const places = (): string[] => [...(process.env.PATH || "").split(path.delimiter), ...under("/usr/lib/postgresql", "bin", /^\d/), ...under("/usr", "bin", /^pgsql-\d/), "/usr/bin", "/usr/local/bin", "/usr/local/mysql/bin",
  ...["/opt/homebrew/opt", "/usr/local/opt"].flatMap(d => under(d, "bin", /^(libpq|postgresql|mysql|mariadb|mongodb-database-tools)/))].filter(d => path.isAbsolute(d));
const seen = new Map<string, Program | null>();
const NAMES = { dump: ["pg_dump"], restore: ["pg_restore"], my: ["mariadb-dump", "mysqldump"], mongodump: ["mongodump"], mongorestore: ["mongorestore"] };
type Kind = keyof typeof NAMES;
// What it says it is. Another program by that name is none.
export function versionIn(said: string): Omit<Program, "path"> | null {
  const maria = /(\d+\.\d+\.\d+)-MariaDB/i.exec(said)?.[1], v = maria || /\(PostgreSQL\) (\d+[\w.]*)/.exec(said)?.[1] || /^\S*mysqldump\s+Ver (\d+\.\d+\.\d+)/.exec(said)?.[1] || /^mongo(?:dump|restore) version: v?(\d+\.\d+[\w.]*)/.exec(said)?.[1];
  return v ? { version: v, maria: !!maria } : null;
}
async function look(file: string): Promise<Program | null> {
  let real: string, key: string;
  try { real = fs.realpathSync(file); const s = fs.statSync(real); if (!s.isFile()) return null; key = `${file} ${real} ${s.mtimeMs} ${s.size}`; fs.accessSync(real, fs.constants.X_OK); } catch { return null; }
  // Debian's own in front of all versions. Those are found where they are.
  if (path.basename(real) === "pg_wrapper") return null;
  if (!seen.has(key)) {
    const said = await new Promise<string>(ok => { execFile(file, ["--version"], { timeout: 10000, env: environment() }, (err, out) => ok(err ? "" : String(out))); }), v = versionIn(said);
    seen.set(key, v ? { path: file, ...v } : null);
  }
  return seen.get(key)!;
}
export async function find(kind: Kind, folders: string[]): Promise<Program[]> {
  const files = [...new Set([...folders, ...places()].flatMap(d => NAMES[kind].map(n => path.join(d, n))))], real = new Set<string>(), out: Program[] = [];
  for (const p of await Promise.all(files.map(look))) if (p) { const r = fs.realpathSync(p.path); if (!real.has(r)) { real.add(r); out.push(p); } }
  return out;
}
// The one nearest to the server's version, as a newer one can write what an older server does not know.
export const nearest = (all: Program[], version: string): Program[] => all.filter(p => major(p.version) >= major(version)).sort((a, b) => major(a.version) - major(b.version));
const newestFirst = (all: Program[]) => [...all].sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));

// Nothing that would make it connect elsewhere, or read other settings.
function environment(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PG|MYSQL|MARIADB|LC_|LANG)/.test(k)));
  return { ...env, LC_ALL: "C", ...more };
}
export const quoted = (a: string): string => (/^[\w@%+=:,./\u2026-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`);
// A name of a database with a = in it would be read as settings.
export const databaseArg = (name: string): string => `--dbname=${/^[\w.-]+$/.test(name) ? name : `dbname='${name.replace(/[\\']/g, "\\$&")}'`}`;
export const pgpass = (password: string): string => `*:*:*:*:${password.replace(/[\\:]/g, "\\$&")}\n`;
export const myCnf = (password: string): string => `[client]\npassword="${password.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t")}"\n`;

const today = (d = new Date()): string => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const unowned = (w: { owners: boolean; privileges: boolean }): string[] => [...(w.owners ? [] : ["--no-owner"]), ...(w.privileges ? [] : ["--no-privileges"])];
// Between quotes nothing in a name is a pattern.
const tableArg = (schema: string, name: string): string => `--table=${[schema, name].map(n => `"${n.replaceAll('"', '""')}"`).join(".")}`;

// ---- what is run ---------------------------------------------------------------
// Without TLS, as the socket is on this computer: relay.ts sees to it on the way to the server.
// `\u2026` stands for the folder of this run, and for the file, which is asked for last.
export function backupArgs(w: BackupWish, user: string, maria: boolean, pg: boolean, version = ""): string[] {
  const name = w.from.database, only = w.tables;
  if (pg) return ["--host=\u2026", `--username=${user}`, "--no-password", databaseArg(name), `--format=${w.format === "archive" ? "custom" : "plain"}`, ...(w.what === "structure" ? ["--schema-only"] : w.what === "rows" ? ["--data-only"] : []),
    // An archive has all of it, and it is chosen on the way back.
    ...(w.format === "sql" ? ["--encoding=UTF8", ...unowned(w), ...(w.drop && w.what !== "rows" ? ["--clean", "--if-exists"] : []), ...(w.gzip ? ["--compress=6"] : [])] : []), ...(only ? only.names.map(n => tableArg(only.schema, n)) : []), "--verbose", "--file=\u2026"];
  return ["--defaults-file=\u2026/password", "--protocol=SOCKET", "--socket=\u2026/mysql", `--user=${user}`, "--default-character-set=utf8mb4", "--single-transaction", "--quick", "--hex-blob", "--no-tablespaces", ...(maria ? ["--skip-ssl"] : ["--set-gtid-purged=OFF", "--column-statistics=0", ...(major(version) >= 9 ? ["--loose-skip-masking-policies"] : [])]),
    ...(w.what === "structure" ? ["--no-data"] : w.what === "rows" ? ["--no-create-info", "--skip-triggers"] : []), ...(w.what === "rows" ? [] : ["--triggers", ...(only ? [] : ["--routines", "--events"]), ...(w.drop ? [] : ["--skip-add-drop-table"])]), "--verbose", "--", name, ...(only?.names || [])];
}
export const restoreArgs = (w: RestoreWish, user: string): string[] => ["--host=\u2026", `--username=${user}`, "--no-password", databaseArg(w.to.database), "--single-transaction", "--exit-on-error", ...unowned(w), ...(w.replace ? ["--clean", "--if-exists"] : []), "--verbose", "\u2026"];
// What `pg_restore --list` says is in it.
export function contents(list: string): { kinds: { name: string; count: number }[]; server: string } {
  const kinds = new Map<string, number>();
  for (const l of list.split("\n")) {
    const k = /^\d+; \d+ \d+ ([A-Z][A-Z ]*[A-Z]) /.exec(l)?.[1];
    const kind = k && /^(TABLE DATA|MATERIALIZED VIEW DATA|SEQUENCE SET|SEQUENCE OWNED BY|TABLE ATTACH|INDEX ATTACH|DEFAULT ACL|FK CONSTRAINT|CHECK CONSTRAINT|EVENT TRIGGER|MATERIALIZED VIEW|ROW SECURITY|FOREIGN TABLE|TEXT SEARCH [A-Z]+|[A-Z]+)/.exec(k)?.[1];
    if (kind && !/^(ACL|COMMENT|DEFAULT|ENCODING|STDSTRINGS|SEARCHPATH|.* ATTACH|SEQUENCE OWNED BY|DEFAULT ACL)$/.test(kind)) kinds.set(kind, (kinds.get(kind) || 0) + 1);
  }
  return { kinds: [...kinds].map(([name, count]) => ({ name, count })), server: /Dumped from database version: (\S+)/.exec(list)?.[1] || "" };
}

// ---- MongoDB -------------------------------------------------------------------
const OWN = /^(admin|config|local)$/;
// JSON between quotes is YAML as well.
export const yaml = (password: string): string => `password: ${JSON.stringify(password)}\n`;
const uri = (way: Pick<Way, "user" | "authDb">): string[] => [`--uri=mongodb://${way.user ? `${encodeURIComponent(way.user)}@` : ""}\u2026/?directConnection=true${way.user ? `&authSource=${encodeURIComponent(way.authDb)}` : ""}`, ...(way.user ? ["--config=\u2026"] : [])];
export const dumpArgs = (way: Pick<Way, "user" | "authDb">, database: string, gzip: boolean): string[] => [...uri(way), `--db=${database}`, ...(gzip ? ["--gzip"] : []), "--archive=\u2026"];
// Only what belongs to that database, under the name of the other. A * would be any name.
export function restoreDocsArgs(way: Pick<Way, "user" | "authDb">, from: string, to: string, how: { drop: boolean; gzip: boolean; rules: boolean }): string[] {
  const all = (db: string) => `${db.replace(/[\\*]/g, "\\$&")}.*`;
  return [...uri(way), `--nsInclude=${all(from)}`, ...(from === to ? [] : [`--nsFrom=${all(from)}`, `--nsTo=${all(to)}`]), ...(how.drop ? ["--drop"] : []), "--maintainInsertionOrder", ...(how.rules ? ["--bypassDocumentValidation"] : []), ...(how.gzip ? ["--gzip"] : []), "--archive=\u2026"];
}
// It can end well and still say that some did not go in.
const failures = (said: string[]): boolean => said.some(l => /\t\d+ document\(s\) restored successfully\. (?!0 )\d+ document\(s\) failed/.test(l));
// How an archive begins: what is in it, before all the documents.
const MAGIC = 0x8199e26d, END = 0xffffffff, FRONT = 64 * 1024 * 1024;
export interface Archive { zip: boolean; server: string; all: { db: string; name: string; kind: "collection" | "timeseries" | "view"; rules: boolean }[] }
const zipped = async (file: string): Promise<boolean> => { const { head } = await take(fs.createReadStream(file, { end: 1 }), 2); return head[0] === 0x1f && head[1] === 0x8b; };
async function isArchive(file: string): Promise<boolean> {
  try { const { head } = await take(openFile(file, await zipped(file)), 4); return head.length === 4 && head.readUInt32LE(0) === MAGIC; } catch { return false; }
}
export async function archiveOf(file: string): Promise<Archive> {
  const zip = await zipped(file), out: Archive = { zip, server: "", all: [] };
  let b: Buffer = Buffer.alloc(0), at = 4, first = true;
  const text = (d: Field[], n: string): string => { const v = d.find(f => f.name === n)?.value; return v?.t === "string" ? v.v : ""; };
  for await (const part of openFile(file, zip) as AsyncIterable<Buffer>) {
    b = Buffer.concat([b, part]);
    if (b.length > FRONT) break;
    for (;;) {
      if (b.length < at + 4) break;
      const n = b.readUInt32LE(at);
      if (n === END) return out;
      if (n > FRONT) throw new Error("This backup cannot be read. It may be damaged.");
      if (b.length < at + n) break;
      const d = readDoc(b.subarray(at, at + n));
      at += n;
      if (first) { out.server = text(d, "server_version"); first = false; continue; }
      const name = text(d, "collection"), type = text(d, "type");
      let options: unknown = null;
      try { const m: unknown = JSON.parse(text(d, "metadata")); options = m && typeof m === "object" && "options" in m ? m.options : null; } catch { /* then it has none */ }
      // What a time series keeps its values in is part of it.
      if (name && !name.startsWith("system.")) out.all.push({ db: text(d, "db"), name, kind: type === "timeseries" || type === "view" ? type : "collection", rules: !!options && typeof options === "object" && "validator" in options });
    }
  }
  throw new Error("This backup ends too early. It may be cut short.");
}

// ---- running one -----------------------------------------------------------------
// For the password and the socket. What a crash left of an earlier one goes first.
function room(): string {
  const base = process.env.XDG_RUNTIME_DIR && fs.existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : os.tmpdir();
  for (const n of fs.readdirSync(base)) {
    const pid = Number(/^owlshell-db-(\d+)-/.exec(n)?.[1]);
    if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); } catch (err) { if ((err as { code?: string }).code === "ESRCH") try { fs.rmSync(path.join(base, n), { recursive: true, force: true }); } catch { /* somebody else's */ } }
  }
  return fs.mkdtempSync(path.join(base, `${DIR}${process.pid}-`));      // which only you can open
}
const running = new Set<{ child: ChildProcess | null; rm: string[] }>();
let watching = false;
function watch(): void {
  if (watching) return;
  watching = true;
  process.on("exit", () => { for (const r of running) { r.child?.kill("SIGKILL"); for (const f of r.rm) try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* nothing more to do */ } } });
}

export class Native {
  folders: () => string[];
  plans = new Map<string, Plan>();
  files = new Map<string, { path: string; bytes: number; changed: number; mongo: boolean }>();
  jobs = new Map<string, Job>();
  made = 0;
  constructor(folders: () => string[]) { this.folders = folders; }

  #missing(way: Way, name: string, old?: Program): NativePlan {
    return { id: 0, program: name, version: old?.version || "", command: "", say: [], name: "", no: old ? `${name} ${old.version} is older than the server, which is ${way.version}, and refuses that. Install ${INSTALL[way.product]} ${major(way.version)} or later, or say where it is.` : `${name} is not on this computer. Install ${INSTALL[way.product]}, or say where it is.`, missing: true };
  }
  #keep(job: string, p: Omit<Plan, "id">): NativePlan {
    const id = ++this.made;
    p.shown.id = id;
    this.plans.set(job, { ...p, id });
    return p.shown;
  }
  async backup(job: string, way: Way, w: BackupWish): Promise<NativePlan> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    // Without a name, the program would take all of the database.
    if (w.tables && !w.tables.names.length) return { id: 0, program: "", version: "", command: "", say: [], name: "", no: "Choose at least one table." };
    if (way.product === "MongoDB") return this.#dumpDocs(job, way, w);
    const pg = way.product === "PostgreSQL", all = await find(pg ? "dump" : "my", this.folders()), say: string[] = [];
    let program: Program | undefined;
    if (pg) program = nearest(all, way.version)[0];
    // MariaDB's own says more of what only MariaDB has. MySQL's works with it as well, but not the other way round.
    else program = newestFirst(all).filter(p => p.maria === (way.product === "MariaDB"))[0] || (way.product === "MariaDB" ? newestFirst(all)[0] : undefined);
    if (!program) return this.#missing(way, pg ? "pg_dump" : way.product === "MariaDB" ? "mariadb-dump" : "mysqldump", pg ? newestFirst(all)[0] : undefined);
    if (way.product === "MariaDB" && !program.maria) say.push("This is the program of MySQL. What only MariaDB has, such as sequences, may be missing. MariaDB has its own, called mariadb-dump.");
    if (way.product === "MySQL" && major(program.version) < major(way.version)) say.push(`mysqldump ${program.version} is older than the server, which is ${way.version}. It may not know everything that is in there.`);
    // They are of the whole server, and only an administrator may read them. Without this nobody else could back up anything.
    if (!pg && !program.maria && major(program.version) >= 9) say.push("Masking policies are not in it, as they are of the whole server.");
    if (!pg) say.push("Tables that are not InnoDB, such as MyISAM, are not all as of one moment.");
    if (!pg && w.what !== "rows") say.push(`${w.tables ? "Triggers" : "Views, routines and triggers"} name who made them. Putting them back takes the right to make them for somebody else.`);
    if (pg && w.format === "sql" && (w.owners || w.privileges)) say.push("Putting it back only works where the same roles are.");
    if (pg && w.format === "archive") say.push("An archive has the owners and privileges in it. They can be left out when it is put back.");
    if (pg && w.tables && w.what !== "rows") say.push("Types and functions that the tables use, and the schema, are not in it. They have to be there already when it is put back.");
    const args = backupArgs(w, way.user, program.maria, pg, program.version), archive = pg && w.format === "archive", zip = !archive && w.gzip, base = (w.tables?.names.length === 1 ? w.tables.names[0] : w.from.database).replace(/[^\p{L}\p{N}_-]+/gu, "_") || "database", name = `${base}${w.tables ? "" : `_${today()}`}${archive ? ".dump" : zip ? ".sql.gz" : ".sql"}`;
    return this.#keep(job, { way, program, args, pg, gzip: zip && !pg, shown: { id: 0, program: program.path, version: program.version, command: [program.path, ...args].map(quoted).join(" "), say, name } });
  }

  async #dumpDocs(job: string, way: Way, w: BackupWish): Promise<NativePlan> {
    const program = newestFirst(await find("mongodump", this.folders()))[0], name = w.from.database;
    if (!program) return this.#missing(way, "mongodump");
    const args = dumpArgs(way, name, w.gzip);
    return this.#keep(job, { way, program, args, pg: false, mongo: true, gzip: false, shown: { id: 0, program: program.path, version: program.version, command: [program.path, ...args].map(quoted).join(" "), name: `${name.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "database"}_${today()}.archive${w.gzip ? ".gz" : ""}`,
      say: ["Users and roles are not in it, as they are of the whole server.", "It reads one collection after another. What changes meanwhile can be in one of them and not in another."] } });
  }
  // It has no transaction. So what is in the way is looked for first, and nothing starts with that.
  async #restoreDocs(job: string, way: Way, w: RestoreWish, file: { path: string; bytes: number; changed: number }, there: () => Promise<string[]>): Promise<NativePlan> {
    const base = { id: 0, program: "", version: "", command: "", say: [] as string[], name: path.basename(file.path), bytes: file.bytes }, all = newestFirst(await find("mongorestore", this.folders()))[0], to = w.to.database;
    if (way.readOnly) return { ...base, no: "This group is read-only." };
    const a = await archiveOf(file.path), sources = [...new Set(a.all.map(c => c.db))], source = w.source !== undefined && sources.includes(w.source) ? w.source : sources.length === 1 || !sources.includes(to) ? sources[0] : to, mine = a.all.filter(c => c.db === source);
    if (source === undefined) return { ...base, server: a.server, no: "There is nothing in this backup." };
    const count = (k: string) => mine.filter(c => c.kind === k).length, kinds = [["collection", "collections"], ["timeseries", "time series"], ["view", "views"]].map(([k, name]) => ({ name: name!, count: count(k!) })).filter(k => k.count), about = { ...base, server: a.server, sources, source, kinds };
    if (OWN.test(source) || OWN.test(to)) return { ...about, no: `${OWN.test(to) ? to : source} belongs to the server itself, so OwlShell does not put it back.` };
    if (!all) return { ...about, ...this.#missing(way, "mongorestore"), name: base.name };
    const had = new Set(await there()), both = mine.filter(c => had.has(c.name)).map(c => c.name), say: string[] = [], some = `${both.slice(0, 5).join(", ")}${both.length > 5 ? ` and ${both.length - 5} more` : ""}`;
    if (both.length && !w.replace) return { ...about, no: `${some} ${both.length === 1 ? "is" : "are"} in ${to} already. Replace what is there, or put the backup into another database.` };
    if (both.length) say.push(`Dropped first, with everything in ${both.length === 1 ? "it" : "them"}: ${some}. What is not in the backup stays.`);
    if (major(a.server) > major(way.version)) say.push(`It was made on MongoDB ${a.server}, and this server is ${way.version}. It may not understand all of it.`);
    if (source !== to) say.push(`It was the database ${source}, and goes into ${to}.`);
    const args = restoreDocsArgs(way, source, to, { drop: w.replace, gzip: a.zip, rules: mine.some(c => c.rules) });
    return this.#keep(job, { way, program: all, args, pg: false, mongo: true, gzip: false, file: file.path, bytes: file.bytes, changed: file.changed, shown: { ...about, program: all.path, version: all.version, command: [all.path, ...args.map(x => (x === "--archive=\u2026" ? `--archive=${file.path}` : x))].map(quoted).join(" "), say } });
  }

  // `file` was chosen in a dialog of this side. Whether it is an archive.
  async choose(job: string, file: string): Promise<boolean> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const f = await fs.promises.open(file);
    try {
      const s = await f.stat(), b = Buffer.alloc(5);
      if (!s.isFile()) throw new Error("That is not a file.");
      await f.read(b, 0, 5, 0);
      const mongo = await isArchive(file);
      if (b.toString("latin1") !== "PGDMP" && !mongo) return false;
      this.files.set(job, { path: file, bytes: s.size, changed: s.mtimeMs, mongo });
      this.plans.delete(job);
      return true;
    } finally { await f.close(); }
  }
  // `there`: the collections of that database, where it is MongoDB.
  async restore(job: string, way: Way, w: RestoreWish, there: () => Promise<string[]> = async () => []): Promise<NativePlan> {
    const file = this.files.get(job);
    if (!file) throw new Error("Choose a file first.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const none = (no: string): NativePlan => ({ id: 0, program: "", version: "", command: "", say: [], name: path.basename(file.path), bytes: file.bytes, no });
    if (file.mongo !== (way.product === "MongoDB")) return none(`This backup was made by ${file.mongo ? "MongoDB" : "PostgreSQL"}, and cannot go into ${way.product}.`);
    if (file.mongo) return this.#restoreDocs(job, way, w, file, there);
    if (way.product !== "PostgreSQL") return none(`This backup was made by PostgreSQL, and cannot go into ${way.product}.`);
    if (way.readOnly) return none("This group is read-only.");
    const all = await find("restore", this.folders()), near = nearest(all, way.version);
    if (!all.length) return { ...this.#missing(way, "pg_restore"), name: path.basename(file.path), bytes: file.bytes };
    // An older one may not know the file, and a newer one always does.
    let list = "", why = "", program: Program | undefined;
    for (const p of near.length ? near : newestFirst(all)) {
      const r = await new Promise<{ out: string; err: string | null }>(ok => { execFile(p.path, ["--list", file.path], { env: environment(), maxBuffer: 1 << 28, timeout: 120000 }, (err, out, e) => ok({ out: String(out), err: err ? String(e) || err.message : null })); });
      if (r.err === null) { program = p; list = r.out; break; }
      why = r.err.trim();
    }
    if (!program) return { ...none(/unsupported version/.test(why) ? "The backup was made by a newer version of PostgreSQL than the pg_restore on this computer. Install a newer one, or say where it is." : `pg_restore cannot read this file. ${why}`), missing: /unsupported version/.test(why) };
    const { kinds, server } = contents(list), say: string[] = [], tables = kinds.find(k => k.name === "TABLE")?.count || 0;
    if (server && major(server) > major(way.version)) say.push(`It was made on PostgreSQL ${server}, and this server is ${way.version}. It may not understand all of it.`);
    if (w.replace && tables) say.push(`Everything in the backup that is there already is dropped first, tables with all their rows. What is not in the backup stays.`);
    if (!w.replace) say.push("If something in the backup is there already, it fails and nothing is changed.");
    if (w.owners || w.privileges) say.push("It fails where a role that the backup names is not on this server.");
    const idle = major(program.version) >= 17 && major(way.version) < 17;
    if (idle) say.push("pg_restore also sets transaction_timeout to 0, which this server does not know. OwlShell leaves that out.");
    const args = restoreArgs(w, way.user);
    return this.#keep(job, { way, program, args, pg: true, idle, gzip: false, file: file.path, bytes: file.bytes, changed: file.changed, shown: { id: 0, program: program.path, version: program.version, command: [program.path, ...args.slice(0, -1), file.path].map(quoted).join(" "), say, name: path.basename(file.path), bytes: file.bytes, kinds, server, ...(kinds.length ? {} : { no: "There is nothing in this backup." }) } });
  }
  suggested(job: string, id: number): string { const p = this.plans.get(job); if (!p || p.id !== id || p.shown.no) throw new Error("That is not what was shown. Look at it again."); return p.shown.name; }

  // `target` for a backup. `tell` hears what the program says.
  async run(job: string, id: number, target: string | null, tell: (lines: string[]) => void): Promise<NativeAnswer> {
    this.suggested(job, id);
    const plan = this.plans.get(job)!, { way, program } = plan, me: Job = { child: null, stopped: false };
    if (this.jobs.has(job)) throw new Error("It is still running.");
    if (!plan.file && !target) throw new Error("No file was chosen.");
    if (way.password.includes("\0") || (plan.pg && /[\r\n]/.test(way.password))) throw new Error("The password has a character in it that this program cannot be given.");
    this.jobs.set(job, me);
    watch();
    const mine = { child: null as ChildProcess | null, rm: [] as string[] }, part = target ? `${target}.${process.pid}-${id}.part` : "", said: string[] = [];
    let dir = "", socket = "", opened = false;
    running.add(mine);
    try {
      if (plan.file) { const s = await fs.promises.stat(plan.file); if (s.size !== plan.bytes || s.mtimeMs !== plan.changed) throw new Error("The file has changed since it was read. Choose it again."); }
      dir = room();
      mine.rm.push(dir, ...(part ? [part] : []));
      const secret = path.join(dir, "password");
      socket = path.join(dir, plan.pg ? ".s.PGSQL.5432" : plan.mongo ? "db.sock" : "mysql");
      fs.writeFileSync(secret, plan.pg ? pgpass(way.password) : plan.mongo ? yaml(way.password) : myCnf(way.password), { mode: 0o600, flag: "wx" });
      await way.open(socket, !!plan.idle);
      opened = true;
      if (me.stopped) throw new Error(STOPPED);
      const args = plan.args.map((a, i) => (plan.mongo ? (a.startsWith("--uri=") ? a.replace("\u2026", encodeURIComponent(socket)) : a.startsWith("--config=") ? `--config=${secret}` : a === "--archive=\u2026" ? `--archive=${plan.file ?? part}` : a) : a === "--host=\u2026" ? `--host=${dir}` : a === "--file=\u2026" ? `--file=${part}` : plan.file && i === plan.args.length - 1 ? plan.file : a.startsWith("--defaults-file=\u2026") ? `--defaults-file=${secret}` : a.startsWith("--socket=\u2026") ? `--socket=${socket}` : a));
      const env = environment(plan.pg ? { PGPASSFILE: secret, PGPORT: "5432", PGCONNECT_TIMEOUT: "30" } : { MYSQL_TEST_LOGIN_FILE: path.join(dir, "none") });
      const child = spawn(program.path, args, { env, stdio: ["ignore", plan.pg || plan.mongo ? "ignore" : "pipe", "pipe"] });
      me.child = mine.child = child;
      const ended = new Promise<{ code: number | null; err?: Error }>(ok => { child.once("error", err => ok({ code: null, err })).once("close", code => ok({ code })); });
      let rest = "", fresh: string[] = [], timer: ReturnType<typeof setTimeout> | undefined;
      const send = () => { timer = undefined; if (fresh.length) tell(fresh.splice(0).slice(-KEPT)); };
      const hear = (l: string) => { if (!l.trim()) return; said.push(l); if (said.length > KEPT) said.shift(); fresh.push(l); timer ||= setTimeout(send, 100); };
      child.stderr!.setEncoding("utf8").on("data", (s: string) => { const all = (rest + s).split(/\r?\n/); rest = all.pop()!.slice(-4000); all.forEach(hear); });
      let tail = "", broke: Error | null = null;
      if (child.stdout) {
        const end = new Transform({ transform(b: Buffer, _e, cb) { tail = (tail + b.subarray(-300).toString("latin1")).slice(-300); cb(null, b); } }), out = fs.createWriteStream(part, { flags: "wx" });
        await (plan.gzip ? pipeline(child.stdout, end, createGzip(), out) : pipeline(child.stdout, end, out)).catch(err => { broke = err as Error; child.kill(); });
      }
      const { code, err } = await ended;
      clearTimeout(timer);
      hear(rest);
      send();
      const cut = await way.shut(socket).catch(() => "The connection was closed.");
      opened = false;
      if (me.stopped) throw new Error(STOPPED);
      if (err) throw err;
      if (broke) throw broke as Error;
      if (code !== 0 || (plan.mongo && failures(said))) throw Object.assign(new Error(reason(said) || cut || `${path.basename(program.path)} ended with ${code === null ? "a signal" : `code ${code}`}.`), { said: said.slice(-12).join("\n") });
      if (!target) { this.plans.delete(job); return { done: { path: plan.file!, bytes: plan.bytes! } }; }
      // It writes this last, and a server that goes away in between is not always an error to it.
      if (!plan.pg && !plan.mongo && !/-- Dump completed/.test(tail)) throw Object.assign(new Error("The program ended before the backup was whole."), { said: said.slice(-12).join("\n") });
      const f = await fs.promises.open(part, "r+");
      let bytes = 0;
      try { await f.sync(); bytes = (await f.stat()).size; } finally { await f.close(); }
      await fs.promises.rename(part, target);
      this.plans.delete(job);
      return { done: { path: target, bytes } };
    } catch (err) {
      const e = err as Error & { said?: string };
      return { failed: { error: me.stopped ? STOPPED : e.message, ...(e.said && !me.stopped ? { detail: e.said } : {}) } };
    } finally {
      if (opened) await way.shut(socket).catch(() => { /* gone with the connection */ });
      for (const f of mine.rm) await fs.promises.rm(f, { recursive: true, force: true }).catch(() => { /* it is only for you */ });
      running.delete(mine);
      this.jobs.delete(job);
    }
  }
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.stopped) return;
    j.stopped = true;
    j.child?.kill();
    setTimeout(() => { if (j.child?.exitCode === null && j.child.signalCode === null) j.child.kill("SIGKILL"); }, 5000).unref();
  }
  forget(job: string): void { if (!this.jobs.has(job)) { this.plans.delete(job); this.files.delete(job); } }
}
// The line that says what went wrong, without the name of the program in front. The names of
// tables are in the others, so it is not enough that one has "error" in it.
export function reason(said: string[]): string {
  for (const l of said) { const r = /^\S*?pg_(?:dump|restore)\S*: (?:error|fatal): (.*)/.exec(l)?.[1] || /^\S*?(?:mysql|mariadb-)dump\S*: (?!\[?Warning)(.*)/.exec(l)?.[1] || /^\S+\tFailed: (.*)/.exec(l)?.[1]; if (r) return r; }
  return "";
}
// A program that you chose yourself. Its folder is kept, and only when it is one of these.
export async function chosenFolder(file: string): Promise<string> {
  const name = path.basename(file);
  if (!Object.values(NAMES).flat().includes(name)) throw new Error(`Choose ${Object.values(NAMES).flat().join(", ")}, and not ${name}.`);
  if (!await look(file)) throw new Error(`${name} did not say which version it is.`);
  return path.dirname(file);
}
