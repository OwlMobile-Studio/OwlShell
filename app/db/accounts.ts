// Making, changing and dropping users and roles. What is shown has no password in
// it: there is a hole where it goes, and it only comes when it is about to run.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import type { Account, AccountPlan, AccountWish, DbWho, ShapeAnswer } from "../types/db.ts";
import type { Link } from "./link.ts";
import { inWords } from "./plain.ts";
import { whoName } from "./rules.ts";
import { fromServer } from "./save.ts";
import { mariadb, postgres } from "./sql.ts";

const HOLE = "\0password\0", DOTS = "'\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022'";
const REFUSED = new Set([1044, 1142, 1143, 1227, 1370, 1146]);      // may not look, or it is not there
const listed = (all: string[], n = all.length) => (n > 5 ? `${all.slice(0, 5).join(", ")} and ${n - 5} more` : all.join(", "));

// ---- a password, as it is sent ----------------------------------------------
// What PostgreSQL keeps of one. Made here, neither the server nor its log ever has the password itself.
// Letters that look alike are made one first, as every client does on signing in.
const prepared = (p: string) => (/^[\x20-\x7e]*$/.test(p) ? p : p.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ").replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/g, "").normalize("NFKC"));
export function scram(password: string, salt = randomBytes(16), times = 4096): string {
  const salted = pbkdf2Sync(prepared(password), salt, times, 32, "sha256"), key = (s: string) => createHmac("sha256", salted).update(s).digest();
  return `SCRAM-SHA-256$${times}:${salt.toString("base64")}$${createHash("sha256").update(key("Client Key")).digest("base64")}:${key("Server Key").toString("base64")}`;
}
// And MariaDB, which writes the statement in its log as it came.
export const nativeHash = (password: string): string => `*${createHash("sha1").update(createHash("sha1").update(password).digest()).digest("hex").toUpperCase()}`;
export const literal = (v: string, backslash: boolean): string => `'${(backslash ? v.replace(/\\/g, "\\\\") : v).replace(/'/g, "''")}'`;

type Fill = (password: string) => string;
interface Made { sql: string[]; notes: string[]; no?: string; fill: Fill; owns?: string[] }
const not = (no: string): Made => ({ sql: [], notes: [], no, fill: () => "" });
const named = (w: DbWho) => `${mariadb.quote(w.name)}${w.host ? `@${mariadb.quote(w.host)}` : ""}`;

function wrong(a: Account & DbWho, pg: boolean): string | null {
  if (!a.name.trim()) return "Give them a name.";
  if (pg && Buffer.byteLength(a.name) > 63) return "That name is too long.";
  if (a.limit && !/^\d{1,9}$/.test(a.limit)) return "Connections at once is a whole number, or empty for no limit.";
  if (a.until && !/^\d{4,6}-\d\d-\d\d([ T]\d\d:\d\d(:\d\d(\.\d+)?)?)?([+-]\d\d(:?\d\d)?|Z)?$/.test(a.until)) return "Write the date as 2027-12-31.";
  return null;
}

// ---- PostgreSQL --------------------------------------------------------------
const OWNED = `SELECT CASE WHEN d.dbid = 0 THEN 'shared' WHEN d.dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) THEN 'here' ELSE 'there' END, d.deptype::text, count(*)::text,
    CASE WHEN d.dbid = 0 THEN json_agg(pg_describe_object(d.classid, d.objid, d.objsubid))::text WHEN d.dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) THEN to_json((array_agg(pg_describe_object(d.classid, d.objid, d.objsubid)))[1:6])::text END, max(b.datname)
  FROM pg_shdepend d LEFT JOIN pg_database b ON b.oid = d.dbid WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = (SELECT oid FROM pg_roles WHERE rolname = $1) GROUP BY d.dbid, d.deptype`;
async function forPostgres(link: Link, wish: AccountWish): Promise<Made> {
  const q = postgres.quote, view = wish.was && await link.role(wish.was), was = view ? view.account! : null, notes: string[] = [];
  if (wish.was && !view) return not(`There is nobody called ${wish.was.name} on the server any more.`);
  if ("drop" in wish) {
    const me = q(wish.was.name), all = await link.rows(OWNED, [wish.was.name]);
    if (view!.role.me) return not("This is who OwlShell is connected as, so it cannot be dropped here.");
    const there = [...new Set(all.filter(r => r[0] === "there").map(r => r[4]!))];
    if (there.length) return not(`${wish.was.name} also owns things, or has rights, in ${there.length === 1 ? "the database" : "the databases"} ${listed(there)}. PostgreSQL can only clear that from there: run REASSIGN OWNED and DROP OWNED in ${there.length === 1 ? "it" : "each"} first.`);
    const mine = all.filter(r => r[1] === "o"), owns = mine.flatMap(r => JSON.parse(r[3] || "[]") as string[]), n = mine.reduce((s, r) => s + Number(r[2]), 0);
    if (owns.length && !wish.heir) return { ...not(`${wish.was.name} owns ${listed(owns, n)}. Choose who gets ${n === 1 ? "it" : "them"}.`), owns };
    if (wish.heir === wish.was.name) return { ...not("Choose somebody else to get what they own."), owns };
    if (owns.length) notes.push(`${wish.heir} gets ${listed(owns, n)}.`);
    if (view!.members?.length) notes.push(`${listed(view!.members.map(whoName))} no longer get${view!.members.length === 1 ? "s" : ""} rights from ${wish.was.name}.`);
    return { sql: [...(owns.length ? [`REASSIGN OWNED BY ${me} TO ${q(wish.heir)}`] : []), ...(all.length ? [`DROP OWNED BY ${me}`] : []), `DROP ROLE ${me}`], notes, owns, fill: () => "" };
  }
  const to = wish.to, bad = wrong(to, true);
  if (bad) return not(bad);
  const options: string[] = [];
  for (const [k, w] of [["login", "LOGIN"], ["super", "SUPERUSER"], ["createdb", "CREATEDB"], ["createrole", "CREATEROLE"]] as const) if (was ? !!was[k] !== !!to[k] : to[k]) options.push(to[k] ? w : `NO${w}`);
  if (wish.password) options.push(`PASSWORD ${HOLE}`);
  if (to.limit !== (was?.limit ?? "")) options.push(`CONNECTION LIMIT ${to.limit || -1}`);
  if (to.until !== (was?.until ?? "")) options.push(`VALID UNTIL '${to.until || "infinity"}'`);
  const sql = was ? (options.length ? [`ALTER ROLE ${q(wish.was!.name)} ${options.join(" ")}`] : []) : [`CREATE ROLE ${q(to.name)}${options.length ? ` ${options.join(" ")}` : ""}`];
  if (was && to.name !== wish.was!.name) {
    if (view!.role.me) return not("This is who OwlShell is connected as, so it cannot be renamed here.");
    sql.push(`ALTER ROLE ${q(wish.was!.name)} RENAME TO ${q(to.name)}`);
    if (!wish.password) notes.push("If their password was saved in the old way of PostgreSQL, with MD5, they lose it by this and need a new one.");
  }
  if (view?.role.me && !to.login) return not("This is who OwlShell is connected as. Without logging in, you would be locked out.");
  if (to.super && !was?.super) notes.push("A superuser can do anything on the whole server, not only in this database.");
  if (view?.role.me && was!.super && !to.super) notes.push("This is who OwlShell is connected as. You may not be able to make them a superuser again.");
  if (!was && to.login && !wish.password) notes.push("No password is set, so they can only sign in where the server asks for none.");
  if (view?.role.me && wish.password) notes.push(ME_PASSWORD);
  const old = parseInt(link.version, 10) < 10, md5 = (p: string) => `md5${createHash("md5").update(p + to.name).digest("hex")}`;
  return { sql, notes, fill: p => `'${old ? md5(p) : scram(p)}'` };
}
const ME_PASSWORD = "This is who OwlShell is connected as. Connect again with the new password afterwards: the saved one no longer works.";

// ---- MariaDB and MySQL -------------------------------------------------------
// What was made under their name runs with their rights, and stops when they are gone.
const MADE = `SELECT CONCAT('the view ', table_schema, '.', table_name) FROM information_schema.views WHERE definer = ?
  UNION ALL SELECT CONCAT('the ', LOWER(routine_type), ' ', routine_schema, '.', routine_name) FROM information_schema.routines WHERE definer = ? AND routine_schema NOT IN ('sys', 'mysql')
  UNION ALL SELECT CONCAT('the trigger ', trigger_schema, '.', trigger_name) FROM information_schema.triggers WHERE definer = ?
  UNION ALL SELECT CONCAT('the event ', event_schema, '.', event_name) FROM information_schema.events WHERE definer = ?`;
async function may<T>(p: Promise<T>): Promise<T | null> { try { return await p; } catch (err) { if (REFUSED.has((err as { errno?: number }).errno ?? 0)) return null; throw err; } }
async function forMariadb(link: Link, wish: AccountWish): Promise<Made> {
  const maria = link.product === "MariaDB", view = wish.was && await link.role(wish.was), notes: string[] = [];
  if (wish.was && !view) return not(`There is nobody called ${whoName(wish.was)} on the server any more.`);
  const made = async () => { const w = whoName(wish.was!), all = await may(link.rows(MADE, [w, w, w, w])); if (all?.length) notes.push(`${listed(all.map(r => r[0]!)).replace(/^t/, "T")} ${all.length === 1 ? "was" : "were"} made by them and run${all.length === 1 ? "s" : ""} with their rights, so ${all.length === 1 ? "it stops" : "they stop"} working.`); };
  if ("drop" in wish) {
    if (view!.role.me) return not("This is who OwlShell is connected as, so it cannot be dropped here.");
    await made();
    if (view!.members?.length) notes.push(`${listed(view!.members.map(whoName))} no longer get${view!.members.length === 1 ? "s" : ""} rights from ${whoName(wish.was)}.`);
    if (view!.role.login) notes.push("If they are connected now, they stay so until they leave.");
    return { sql: [`DROP ${view!.role.login ? "USER" : "ROLE"} ${named(wish.was)}`], notes, fill: () => "" };
  }
  const was = view ? view.account : null, bad = wrong(wish.to, false), to = wish.to;
  if (view && !was) return not(`How ${whoName(wish.was!)} signs in may not be read, so it cannot be changed here.`);
  if (bad) return not(bad);
  const login = was ? was.login : to.login, host = login ? to.host?.trim() || "%" : wish.was?.host ?? "", target: DbWho = { name: to.name, ...(host ? { host } : {}) };
  if (!login) {
    if (!wish.was) return { sql: [`CREATE ROLE ${mariadb.quote(to.name)}`], notes, fill: () => "" };
    if (to.name === wish.was.name) return { sql: [], notes, fill: () => "" };
    if (maria) return not("MariaDB cannot rename a role. Make a new one instead.");
  }
  const options: string[] = [];
  let fill: Fill = () => "";
  if (login && wish.password) {
    const [[mode]] = await link.rows("SELECT @@sql_mode", []), quote = (p: string) => literal(p, !/NO_BACKSLASH_ESCAPES/.test(mode || ""));
    const [how] = maria && wish.was ? await link.rows("SELECT plugin FROM mysql.user WHERE User = ? AND Host = ?", [wish.was.name, wish.was.host || ""]) : [];
    const or = maria && wish.was ? (await may(link.rows("SELECT JSON_CONTAINS_PATH(Priv, 'one', '$.auth_or') FROM mysql.global_priv WHERE User = ? AND Host = ?", [wish.was.name, wish.was.host || ""])))?.[0]?.[0] === "1" : false;
    const checks = maria ? (await link.rows("SELECT plugin_name FROM information_schema.plugins WHERE plugin_type = 'PASSWORD VALIDATION' AND plugin_status = 'ACTIVE'", [])).length > 0 : false, ed = how?.[0] === "ed25519" && !or;
    if (!maria) { options.push(`IDENTIFIED BY ${HOLE}`); fill = quote; }
    else if (ed) { options.push(`IDENTIFIED VIA ed25519 USING PASSWORD(${HOLE})`); fill = quote; }
    else if (checks) { options.push(`IDENTIFIED BY ${HOLE}`); fill = quote; }
    else { options.push(`IDENTIFIED BY PASSWORD ${HOLE}`); fill = p => `'${nativeHash(p)}'`; }
    if (maria && (ed || checks)) notes.push(`The server ${ed ? "makes something else of this password" : "checks new passwords"}, so it gets it as it is. If it logs what is run, the password is in there.`);
    if (or || (how && !["mysql_native_password", "ed25519", ""].includes(how[0] || ""))) notes.push(`They sign in ${or ? "in more than one way" : `with ${how![0]}`} now. After this it is only with the password.`);
  }
  if (login) {
    if (!!to.tls !== !!was?.tls) options.push(`REQUIRE ${to.tls ? "SSL" : "NONE"}`);
    if (to.limit !== (was?.limit ?? "")) options.push(`WITH MAX_USER_CONNECTIONS ${to.limit || 0}`);
    if (!!to.lock !== !!was?.lock) options.push(`ACCOUNT ${to.lock ? "LOCK" : "UNLOCK"}`);
  }
  const sql = wish.was ? (options.length ? [`ALTER USER ${named(wish.was)} ${options.join(" ")}`] : []) : [`CREATE USER ${named(target)}${options.length ? ` ${options.join(" ")}` : ""}`];
  if (wish.was && whoName(target) !== whoName(wish.was)) {
    if (view!.role.me) return not("This is who OwlShell is connected as, so its name and host cannot be changed here.");
    sql.push(`RENAME USER ${named(wish.was)} TO ${named(target)}`);
    await made();
  }
  if (view?.role.me && to.lock) return not("This is who OwlShell is connected as. Locked, you could not get in again.");
  if (view?.role.me && wish.password) notes.push(ME_PASSWORD);
  if (login && host === "%" && (!wish.was || wish.was.host !== "%")) notes.push("The host % lets them connect from anywhere.");
  if (!wish.was && login && !wish.password) notes.push("No password is set, so anybody who can reach the server can sign in as them.");
  if (sql.length > 1) notes.push(`${link.product} keeps each step as it runs, so if the second fails the first stays.`);
  return { sql, notes, fill };
}

export class Accounts {
  open: () => Promise<Link>;
  plans = new Map<string, { id: number; made: Made; password: boolean }>();
  busy = new Set<string>();
  made = 0;
  constructor(open: () => Promise<Link>) { this.open = open; }

  async review(link: Link, tab: string, wish: AccountWish): Promise<AccountPlan> {
    const id = ++this.made, made = await (link.product === "PostgreSQL" ? forPostgres : forMariadb)(link, wish), password = made.sql.some(s => s.includes(HOLE));
    if ((this.plans.get(tab)?.id || 0) < id) this.plans.set(tab, { id, made, password });
    return { id, sql: made.no ? [] : made.sql.map(s => s.replace(HOLE, DOTS)), notes: made.notes, ...(made.no ? { no: made.no } : {}), ...(made.owns ? { owns: made.owns } : {}) };
  }
  async apply(tab: string, id: number, password: string): Promise<ShapeAnswer> {
    const plan = this.plans.get(tab);
    if (!plan || plan.id !== id || plan.made.no || !plan.made.sql.length) throw new Error("That is not what was shown. Look at it again.");
    if (plan.password && (!password || password.includes("\0"))) throw new Error("That is not a password.");
    if (this.busy.has(tab)) throw new Error("It is still running.");
    this.busy.add(tab);
    const { sql, fill } = plan.made, sent = plan.password ? fill(password) : "";
    // The server may repeat a part of what it was sent.
    const clean = (s: string) => [sent, sent.slice(1, -1), password].filter(x => x.length > 2).reduce((t, x) => t.replaceAll(x, "\u2022\u2022\u2022"), s);
    let link: Link | null = null, ending = false, done = 0;
    try {
      link = await this.open();
      await link.begin();
      for (const s of sql) { await link.change(s.replace(HOLE, () => sent), []); done++; }
      this.plans.delete(tab);
      ending = true;
      await link.commit();
      return { done: true };
    } catch (err) {
      if (!link) throw err;
      const w = inWords(err), say = { error: clean(w.error), ...(w.detail ? { detail: clean(w.detail) } : {}) };
      if (!fromServer(err) && (ending || link.finalEach)) return { unsure: say.error };
      await link.rollback().catch(() => {});
      if (!link.finalEach || !done) return { failed: { ...say, error: `Nothing was changed. ${say.error}` } };
      this.plans.delete(tab);
      return { failed: { ...say, error: `${done} of ${sql.length} steps ran and stay. ${say.error}`, partly: done } };
    } finally {
      this.busy.delete(tab);
      link?.close();
    }
  }
}
