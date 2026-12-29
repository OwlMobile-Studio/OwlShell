// A .sql file into a database. All of it is read before anything runs, to say
// what is in it. PostgreSQL runs it as one transaction. MariaDB and MySQL can
// only take rows back, so there it is one when the file does nothing else.
import fs from "node:fs";
import path from "node:path";
import type { ScriptAnswer, ScriptPlan, Undo } from "../types/db.ts";
import type { Side } from "./copy.ts";
import { Letters } from "./csv.ts";
import { STOPPED, blame, open, said, take } from "./import.ts";
import type { Ask, Fell } from "./link.ts";
import { Pieces, type Piece, type Rows, type Statement } from "./pieces.ts";
import { GONE, Refusal } from "./process.ts";
import { danger } from "./statements.ts";

interface File { path: string; bytes: number; changed: number; zip: boolean; wide: boolean; head: string }
interface Plan { id: number; to: Side; file: File; shown: ScriptPlan }
interface Job { stopped: boolean; ending: boolean; to: Side | null }
const LISTED = 50, CUT = 140, LONG = 1024 * 1024, BATCH = { n: 100, chars: 1024 * 1024 };
const THING = /\b(materialized view|table|view|index|sequence|function|procedure|trigger|type|schema|database|extension|event|rule|policy|domain|role|user|aggregate|operator|cast|collation|publication|subscription|server|statistics|language|default privileges)\b/i;
export const kindOf = (bare: string): string => {
  const word = /\w+/.exec(bare)?.[0].toUpperCase() || "?";
  return /^(CREATE|ALTER|DROP)$/.test(word) ? `${word} ${THING.exec(bare)?.[0].toUpperCase() || ""}`.trim() : word;
};
// Its own transaction, which is left out when all of the file is one.
const OWN = /^\W*(begin|start transaction|commit|end)\b(?! prepared)/i;
// What a newer pg_dump writes, and a server before 17 does not know. It is so without it too.
const IDLE = /^\W*set transaction_timeout = 0\W*$/i;
const BACK = /^\W*((rollback|abort)\b(?!.*\bto\b)|(commit|rollback) prepared\b|prepare transaction\b)/i;
const ALONE = /^(vacuum|(create|drop) (database|tablespace)|alter system|reindex (\(.*\) )?(database|system)|(create (unique )?index|drop index|reindex\b.*) concurrently)\b/i;
const ONLY_ROWS = /^\W*(insert|replace|update|delete|select|with|set)\b/i, NOT_ROWS = /^\W*set\b.*\b(autocommit|password|global|persist|persist_only)\b/i;
const cut = (s: string): string => { const one = s.slice(0, CUT * 2).replace(/\s+/g, " "); return one.length > CUT || s.length > CUT * 2 ? `${one.slice(0, CUT)}\u2026` : one; };
const isRows = (p: Piece): p is Rows => "rows" in p;

async function* pieces(file: File, product: Side["product"], src: fs.ReadStream): AsyncGenerator<Piece[]> {
  const letters = new Letters(file.wide ? "utf16" : "utf8"), all = new Pieces(product);
  const read = (f: () => string): string => { try { return f(); } catch { throw new Error(`The file has letters that are not UTF-8.${product === "PostgreSQL" ? "" : " If it was made by mysqldump or mariadb-dump and has bytes in it, make it again with --hex-blob."}`); } };
  for await (const b of open(file.path, file.zip, src) as AsyncIterable<Buffer>) yield all.read(read(() => letters.read(b)));
  yield [...all.read(read(() => letters.end())), ...all.end()];
}
const stream = (f: File) => fs.createReadStream(f.path, { highWaterMark: 1024 * 1024 });

export class Scripts {
  files = new Map<string, File>();
  plans = new Map<string, Plan>();
  jobs = new Map<string, Job>();
  made = 0;

  // `file` was chosen in a dialog of this side, never named by the window.
  async choose(job: string, file: string): Promise<{ file: string; bytes: number }> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const s = await fs.promises.stat(file), name = path.basename(file);
    if (!s.isFile()) throw new Error("That is not a file.");
    const first = await take(fs.createReadStream(file, { end: 1 }), 2), zip = first.head[0] === 0x1f && first.head[1] === 0x8b, { head } = await take(open(file, zip), 4096);
    const wide = head[0] === 0xff && head[1] === 0xfe;
    if (head.subarray(0, 5).toString("latin1") === "PGDMP") throw new Error(`${name} is an archive of pg_dump, and not SQL. Make it again with --format=plain.`);
    if (!wide && head.includes(0)) throw new Error(`${name} is not a text file.`);
    this.files.set(job, { path: file, bytes: s.size, changed: s.mtimeMs, zip, wide, head: head.toString(wide ? "utf16le" : "utf8") });
    this.plans.delete(job);
    return { file: name, bytes: s.size };
  }

  async plan(job: string, to: Side, tell: (statements: number, part: number) => void): Promise<ScriptPlan> {
    const id = ++this.made, file = this.files.get(job), pg = to.product === "PostgreSQL";
    if (!file) throw new Error("Choose a file first.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const me: Job = { stopped: false, ending: false, to: null }, kinds = new Map<string, number>(), src = stream(file);
    const shown: ScriptPlan = { id, file: path.basename(file.path), bytes: file.bytes, statements: 0, rows: 0, kinds: [], dangers: [], dangerous: 0, say: [], undo: pg ? "all" : "rows" };
    const where = new Set<string>();
    let next = false, no = "";
    const see = (s: Statement) => {
      const { bare, line, sql } = s, on = `Line ${line.toLocaleString("en")}`;
      if (/^\W*set\b/i.test(bare) && sql.length < 200) {
        const other = (pg ? /\bclient_encoding\s*(?:=|to)\s*'?([\w-]+)/i : /\bset\s+names\s+['"]?(\w+)/i).exec(sql)?.[1];
        if (other && !/^(utf-?8|utf8mb[34]|unicode|binary|default)$/i.test(other)) no ||= `${on} says that the file is written in ${other}. OwlShell reads only UTF-8.`;
      }
      if (pg) {
        if (BACK.test(bare)) no ||= `${on} has ${cut(sql)}. The whole file is run as one transaction, so that has no place in it.`;
        else if (ALONE.test(bare)) no ||= `${on} has a statement that PostgreSQL runs only by itself, and not together with others: ${cut(sql)}`;
        if (/\bsetval\s*\(/i.test(bare)) next = true;
      } else if (!OWN.test(bare) && (!ONLY_ROWS.test(bare) || NOT_ROWS.test(bare))) shown.undo = "none";
      const use = pg ? null : /^\s*use\s+(`(?:[^`]|``)+`|\S+)/i.exec(sql)?.[1];
      if (use) where.add(use.replace(/^`|`$/g, "").replaceAll("``", "`"));
      if (!s.copy && (IDLE.test(bare) || (OWN.test(bare) && shown.undo !== "none"))) return;
      shown.statements++;
      const kind = kindOf(bare);
      kinds.set(kind, (kinds.get(kind) || 0) + 1);
      // Looked at with care, which takes long for the many rows of an INSERT.
      const bad = /^\W*(insert|replace|copy|set|select)\b/i.test(bare) || sql.length > LONG ? null : danger(sql, pg ? "postgres" : "mariadb");
      if (bad && ++shown.dangerous <= LISTED) shown.dangers.push({ what: bad.what, line, text: cut(sql) });
    };
    this.jobs.set(job, me);
    try {
      for await (const part of pieces(file, to.product, src)) {
        if (me.stopped) throw new Error(STOPPED);
        for (const p of part) if (isRows(p)) shown.rows += p.rows.length; else see(p);
        tell(shown.statements, file.bytes ? Math.min(1, src.bytesRead / file.bytes) : 1);
      }
    } finally { src.destroy(); this.jobs.delete(job); }
    shown.kinds = [...kinds].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const made = /^-- (PostgreSQL|MySQL|MariaDB) (?:database )?dump/m.exec(file.head)?.[1];
    if (made && (made === "PostgreSQL") !== pg) shown.say.push(`The file was made by ${made}, and this server is ${to.product}. It may not understand all of it.`);
    const others = [...where].filter(n => n !== to.at.database);
    if (others.length) shown.say.push(`The file goes to another database by itself: ${others.slice(0, 5).join(", ")}${others.length > 5 ? "\u2026" : ""}.`);
    if (next) shown.say.push("It sets the next number of a sequence. For one that is there already, that stays even when the rest is taken back.");
    shown.no = to.readOnly ? "This group is read-only." : no || (shown.statements ? undefined : "There is nothing to run in this file.");
    if (this.files.get(job) === file) this.plans.set(job, { id, to, file, shown });
    return shown;
  }

  // `tell` hears how many have run, and how much of the file that was, up to 1.
  async run(job: string, id: number, tell: (statements: number, part: number) => void): Promise<ScriptAnswer> {
    const plan = this.plans.get(job);
    if (!plan || plan.id !== id || plan.shown.no) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const { to, file, shown: { undo } } = plan, me: Job = { stopped: false, ending: false, to }, whole = undo !== "none";
    this.jobs.set(job, me);
    this.plans.delete(job);
    const src = stream(file), go = <T>(a: Ask): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return to.ask<T>(a); };
    let n = 0, rows = 0, sure = true, at: { line: number; text?: string } | null = null, wait: Statement[] = [], chars = 0;
    const flush = async () => {
      if (!wait.length) return;
      const now = wait;
      wait = [];
      chars = 0;
      at = { line: now[0].line };
      const fell = await go<Fell | null>({ what: "does", job, sql: now.map(s => s.sql) });
      if (fell) { at = { line: now[fell.at].line, text: cut(now[fell.at].sql) }; throw new Refusal(fell.said); }
      n += now.length;
    };
    const also = (sql: string) => go<null>({ what: "also", job, sql: [sql] });
    const load = async (p: Rows) => {
      const width = p.rows[0].length, each = p.rows[0].map(() => "?"), odd = p.rows.findIndex(r => r.length !== width);
      const put = async (some: Rows["rows"]) => { await go<number>({ what: "put", job, into: `INSERT INTO ${p.into} OVERRIDING SYSTEM VALUE`, each, rows: some, free: false }); };
      at = { line: p.line };
      if (odd >= 0) { at = { line: p.line + odd }; throw new Error(`This row has ${p.rows[odd].length} values, and those before it have ${width}.`); }
      await also("SAVEPOINT owl_import");
      try { await put(p.rows); } catch (err) {
        const it = me.stopped ? null : await blame(p.rows, put, also);
        if (!it) throw err;
        at = { line: p.line + it.at };
        throw it.why;
      }
      await also("RELEASE SAVEPOINT owl_import");
      rows += p.rows.length;
    };
    try {
      const now = await fs.promises.stat(file.path);
      if (now.size !== file.bytes || now.mtimeMs !== file.changed) throw new Error("The file has changed since it was read. Choose it again.");
      await go({ what: "script", job, whole });
      tell(0, 0);
      for await (const part of pieces(file, to.product, src)) {
        for (const p of part) {
          if (isRows(p)) { await flush(); await load(p); }
          else if (p.copy) { await flush(); n++; }
          else if (!(whole && OWN.test(p.bare)) && !IDLE.test(p.bare)) { wait.push(p); if ((chars += p.sql.length) >= BATCH.chars || wait.length >= BATCH.n) await flush(); }
        }
        await flush();
        tell(n, file.bytes ? Math.min(1, src.bytesRead / file.bytes) : 1);
      }
      if (me.stopped) throw new Error(STOPPED);
      me.ending = true;
      sure = false;
      const kept = await to.ask<{ unsure: string } | null>({ what: "keep", job }).catch(err => { if (!(err instanceof Refusal && err.said === GONE)) sure = true; throw err; });
      return kept ? { unsure: kept.unsure } : { done: { statements: n, rows } };
    } catch (err) {
      if (!sure) return { unsure: said(err).error };
      await to.ask({ what: "undo", job }).catch(() => { /* gone with the connection, which takes it back too */ });
      // Where nothing had run yet, nothing is left either.
      const left: Undo = at ? undo : "all", where = at as { line: number; text?: string } | null;
      return { failed: { ...(me.stopped ? { error: STOPPED } : said(err)), ...(where && (!me.stopped || left === "none") ? where : {}) }, undo: left };
    } finally {
      src.destroy();
      this.jobs.delete(job);
    }
  }
  // Too late once it is being kept.
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.ending || j.stopped) return;
    j.stopped = true;
    j.to?.ask({ what: "halt", job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void { if (!this.jobs.has(job)) { this.files.delete(job); this.plans.delete(job); } }
}
