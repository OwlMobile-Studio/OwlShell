// The users and roles of MongoDB: who there is, what they may do in one database, and
// changing it. What a role gives is asked of the server, and not known here. As with a
// Save, what is shown is made once, kept, and run by its number.
import net from "node:net";
import { MongoNetworkError, MongoServerError, type Db, type Document } from "mongodb";
import type { Bson } from "./bson.ts";
import type { DocAsk, Said } from "./link.ts";
import { writeValue } from "./mongosh.ts";
import { DOC_ANY, DOC_RIGHTS, DOC_ROLES } from "./rules.ts";
import type { DocWho, DocWhoAnswer, DocWhoList, DocWhoPlan, DocWhoRow, DocWhoView, DocWhoWish } from "../types/db.ts";

const MS = 15000, RUN_MS = 60000, DOTS = "\u2022".repeat(8);
interface RoleAt { role: string; db: string }
export interface Priv { resource: Document; actions: string[] }
interface Self { user: { user: string; db: string } | null; privs: Priv[]; roles: RoleAt[] }
interface Step { db: string; run: Document; shown: string; password?: true }
interface Host { db: Db; to: (name: string) => Db; words: (err: unknown) => Said; canWrite: () => Promise<unknown>; names: () => Promise<string[]> }
interface Kept { id: number; who: DocWho; make: boolean; print: string; steps: Step[] }
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const rolesOf = (x: unknown): RoleAt[] => list(x).flatMap(r => { const { role, db } = (r || {}) as Document; return typeof role === "string" && typeof db === "string" ? [{ role, db }] : []; });
const privsOf = (x: unknown): Priv[] => list(x).flatMap(p => { const { resource, actions } = (p || {}) as Document; return resource && typeof resource === "object" ? [{ resource: resource as Document, actions: list(actions).map(String) }] : []; });
const same = (a: RoleAt, b: RoleAt): boolean => a.role === b.role && a.db === b.db;
// Atlas has a code of its own for what it does not let anybody do.
const isBarred = (err: unknown): boolean => err instanceof MongoServerError && (err.code === 13 || err.code === 8000);
const orNull = async <T>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch (err) { if (isBarred(err)) return null; throw err; } };

// Whether a right on this goes for a collection. "" stands for all of a database, which
// leaves out those of the server itself, as all databases leave out its own two.
export function covers(r: Document, db: string, collection: string): boolean {
  if (r.anyResource === true) return true;
  if (typeof r.db !== "string" || typeof r.collection !== "string") return false;
  if (r.db !== db && !(r.db === "" && !["local", "config"].includes(db))) return false;
  return r.collection === collection || (r.collection === "" && !collection.startsWith("system."));
}
const may = (s: Self, action: string, db: string): boolean => !s.user || s.privs.some(p => p.actions.includes(action) && covers(p.resource, db, ""));
const placeOf = (r: Document): string => r.anyResource === true ? "everything there is" : r.cluster === true ? "the whole server" : typeof r.collection === "string"
  ? `${r.collection || "all collections"}${r.db ? ` in ${String(r.db)}` : " in any database"}` : JSON.stringify(r);

// Addresses as they are typed. A wrong one is taken by the server without a word, and
// then nobody gets in.
export function readFrom(text: string): string[] {
  const all = text.split(/[\s,]+/).filter(Boolean);
  for (const x of all) {
    const [ip, bits, more] = x.split("/"), v = net.isIP(ip!);
    if (!v || more !== undefined || (bits !== undefined && !(/^\d{1,3}$/.test(bits) && Number(bits) <= (v === 4 ? 32 : 128)))) throw new Error(`${x} is not an address. Write one such as 10.0.0.5, or a range such as 10.0.0.0/8.`);
  }
  return [...new Set(all)];
}
// What there is besides one list of addresses is shown, and not changed here.
export function fromOf(x: unknown): { text: string; no?: string } {
  const all = list(x) as Document[];
  if (!all.length) return { text: "" };
  const only = all.length === 1 && Object.keys(all[0]!).every(k => k === "clientSource");
  return only ? { text: list(all[0]!.clientSource).map(String).join(", ") } : { text: JSON.stringify(all), no: "This has more to it than a list of addresses, so it cannot be changed here." };
}

const lit = (x: unknown): Bson => Array.isArray(x) ? { t: "array", v: x.map(lit) } : x && typeof x === "object" ? { t: "object", v: Object.entries(x).map(([name, v]) => ({ name, value: lit(v) })) } : { t: "string", v: String(x) };
const write = (x: unknown): string => { const one = writeValue(lit(x)); return one.length > 90 ? writeValue(lit(x), true) : one; };

export type WhoAsk = Extract<DocAsk, { what: "people" | "person" | "whoPlan" | "whoRun" }>;
export class DocWhos {
  private kept = new Map<string, Kept>();
  private ids = 0;
  #host: Host;
  constructor(host: Host) { this.#host = host; }
  answer(a: WhoAsk): Promise<unknown> {
    switch (a.what) {
      case "people": return this.#people();
      case "person": return this.#person(a.who);
      case "whoPlan": return this.#plan(a.tab, a.wish);
      case "whoRun": return this.#run(a.tab, a.id, a.password);
    }
  }
  leave(tab: string): void { this.kept.delete(tab); }

  get #name(): string { return this.#host.db.databaseName; }
  async #self(): Promise<Self> {
    const r = await this.#host.db.command({ connectionStatus: 1, showPrivileges: true, maxTimeMS: MS }), i = (r.authInfo || {}) as Document, u = list(i.authenticatedUsers)[0] as Document | undefined;
    return { user: u ? { user: String(u.user), db: String(u.db) } : null, privs: privsOf(i.authenticatedUserPrivileges), roles: rolesOf(i.authenticatedUserRoles) };
  }
  // All that may be seen, and whether that is all of them.
  async #users(): Promise<{ all: Document[]; whole: boolean }> {
    const ask = (db: string, x: unknown): Promise<Document[] | null> => orNull(this.#host.to(db).command({ usersInfo: x, maxTimeMS: MS }).then(r => list(r.users) as Document[]));
    const all = await ask("admin", { forAllDBs: true });
    if (all) return { all, whole: true };
    return { all: (await Promise.all([...new Set(["admin", this.#name])].map(d => ask(d, 1)))).flatMap(x => x || []), whole: false };
  }
  // What each of these gives, all in all. Null for what may not be read.
  async #roles(which: RoleAt[]): Promise<Map<string, Document | null>> {
    const ask = async (x: RoleAt[]): Promise<Document[] | null> => orNull(this.#host.db.command({ rolesInfo: x, showPrivileges: true, maxTimeMS: MS }).then(r => list(r.roles) as Document[]));
    if (!which.length) return new Map();
    const at = await ask(which), got = at || (await Promise.all(which.map(r => ask([r])))).flatMap(x => x || []);
    return new Map(which.map(r => [`${r.role} ${r.db}`, got.find(g => g.role === r.role && g.db === r.db) || null]));
  }
  async #made(): Promise<Document[] | null> { return orNull(this.#host.db.command({ rolesInfo: 1, showPrivileges: true, maxTimeMS: MS }).then(r => list(r.roles) as Document[])); }

  async #people(): Promise<DocWhoList> {
    const db = this.#name, self = await this.#self(), [{ all, whole }, roles] = await Promise.all([this.#users(), this.#made()]);
    const me = self.user, isMe = (u: { name: string; db: string }): boolean => u.name === me?.user && u.db === me.db;
    const users = all.filter(u => whole ? u.db === db || u.db === "admin" || rolesOf(u.roles).some(r => r.db === db) : true).map(u => ({ kind: "user" as const, name: String(u.user), db: String(u.db) }));
    if (me && !users.some(isMe)) users.push({ kind: "user", name: me.user, db: me.db });
    const order = (a: DocWho, b: DocWho): number => a.name.localeCompare(b.name) || a.db.localeCompare(b.db);
    return {
      users: users.sort(order).map(u => ({ ...u, ...(isMe(u) ? { me: true as const } : {}) })),
      roles: roles && roles.map(r => ({ kind: "role" as const, name: String(r.role), db })).sort(order),
      makes: { user: may(self, "createUser", "admin") || may(self, "createUser", db), role: may(self, "createRole", db) },
      ...(whole ? {} : { partial: all.length ? "Those are not all: you may not see who is kept in other databases." : `You may not see the others. The role ${db === "admin" ? "userAdmin" : `userAdmin, or userAdminAnyDatabase in admin,`} allows it.` }),
    };
  }

  // One of them as they are now, or null when they are gone.
  async #read(w: DocWho): Promise<Document | null> {
    if (w.kind === "role") return ((await this.#host.to(w.db).command({ rolesInfo: { role: w.name, db: w.db }, showPrivileges: true, showAuthenticationRestrictions: true, maxTimeMS: MS })).roles as Document[])[0] || null;
    return ((await this.#host.to(w.db).command({ usersInfo: { user: w.name, db: w.db }, showAuthenticationRestrictions: true, maxTimeMS: MS })).users as Document[])[0] || null;
  }
  // Who has this role, or null when that may not be seen.
  async #holders(w: DocWho): Promise<string[] | null> {
    const [{ all, whole }, roles] = await Promise.all([this.#users(), this.#made()]), has = (d: Document): boolean => rolesOf(d.roles).some(r => r.role === w.name && r.db === w.db);
    if (!whole && !all.length) return null;
    return [...all.filter(has).map(u => String(u.user)), ...(roles || []).filter(has).map(r => `the role ${String(r.role)}`)];
  }

  async #person(w: DocWho): Promise<DocWhoView> {
    const db = this.#name, [self, made, names] = await Promise.all([this.#self(), this.#made(), this.#host.names()]), user = w.kind === "user", notes: string[] = [];
    const now = w.name ? await this.#read(w) : null;
    if (w.name && !now) throw new Error(`${w.name} is not there any more.`);
    const has = rolesOf(now?.roles), known = await this.#roles(has), me = user && !!w.name && self.user?.user === w.name && self.user.db === w.db;
    const label = (r: RoleAt): string => (r.db === db ? r.role : `${r.role} in ${r.db}`);
    const mine = has.filter(r => r.db === db).map(r => r.role), built = [...DOC_ROLES, ...(db === "admin" ? DOC_ANY : [])] as string[];
    const own = (made || []).filter(r => user || r.role !== w.name), others = mine.filter(r => !built.includes(r) && !own.some(o => o.role === r));
    const roles: DocWhoView["roles"] = [
      ...own.map(r => ({ name: String(r.role), on: mine.includes(String(r.role)), made: { rights: privsOf(r.privileges).filter(p => typeof p.resource.collection === "string" && p.resource.db === db).map(p => ({ collection: String(p.resource.collection), actions: p.actions })), roles: rolesOf(r.roles).map(label) } })),
      ...others.map(name => ({ name, on: true })), ...built.map(name => ({ name, on: mine.includes(name) }))];
    const direct = privsOf(now?.privileges), here = direct.filter(p => p.resource.db === db && typeof p.resource.collection === "string");
    const rows = ["", ...new Set([...names, ...(user ? [] : here.map(p => String(p.resource.collection)))])].filter((c, i) => i === 0 || c).map((c): DocWhoRow => {
      const via: Record<string, string[]> = {};
      for (const a of DOC_RIGHTS) {
        const by = has.filter(r => privsOf(known.get(`${r.role} ${r.db}`)?.inheritedPrivileges).some(p => p.actions.includes(a) && covers(p.resource, db, c))).map(label);
        if (by.length) via[a] = by;
      }
      return { collection: c, own: user ? [] : here.filter(p => p.resource.collection === c).flatMap(p => p.actions).filter(a => (DOC_RIGHTS as readonly string[]).includes(a)), via, ...(c && !names.includes(c) ? { gone: true as const } : {}) };
    });
    const unread = has.filter(r => !known.get(`${r.role} ${r.db}`)).map(label);
    if (unread.length) notes.push(`You may not see what ${unread.join(" and ")} ${unread.length === 1 ? "gives" : "give"}, so there can be more than this.`);
    if (!self.user) notes.push("OwlShell did not sign in here. When a server does not ask for that, everybody can do everything, whatever it says below.");
    const more = direct.flatMap(p => { const no = here.includes(p) ? p.actions.filter(a => !(DOC_RIGHTS as readonly string[]).includes(a)) : p.actions; return no.length ? [`${no.join(", ")} on ${here.includes(p) ? String(p.resource.collection) || "all collections" : placeOf(p.resource)}`] : []; });
    if (!user && list(now?.authenticationRestrictions).length) notes.push(`This role only works from some addresses: ${fromOf(now?.authenticationRestrictions).text}. That cannot be changed here.`);
    const homes = [...new Set(["admin", db])].filter(d => may(self, "createUser", d)), home = user ? homes[0] || "admin" : db;
    const at = w.name ? w.db : home, grants = may(self, "grantRole", db), outside = at === "$external";
    return {
      who: { kind: w.kind, name: w.name, db: at }, me, homes: user && !w.name ? homes : [at], roles, others: has.filter(r => r.db !== db).map(label), rows, more, notes,
      from: user ? fromOf(now?.authenticationRestrictions) : null, holders: user || !w.name ? [] : await this.#holders(w), outside,
      may: { roles: grants, settings: w.name ? may(self, "changePassword", at) || may(self, "setAuthenticationRestriction", at) : true, drop: !me && may(self, user ? "dropUser" : "dropRole", at) },
    };
  }

  // ---- changing them. Only what differs from how it is now becomes a step.
  async #plan(tab: string, x: DocWhoWish): Promise<DocWhoPlan> {
    this.kept.delete(tab);
    await this.#host.canWrite();
    const db = this.#name, w: DocWho = { kind: x?.who?.kind === "role" ? "role" : "user", name: String(x?.who?.name ?? "").trim(), db: String(x?.who?.db ?? "") }, user = w.kind === "user", make = "make" in x && x.make;
    if (!w.name) throw new Error("Give it a name.");
    if (!w.db || (!user && w.db !== db) || (make && !["admin", db].includes(w.db))) throw new Error("That is not a database it can be kept in.");
    const self = await this.#self(), me = user && self.user?.user === w.name && self.user.db === w.db, steps: Step[] = [], notes: string[] = [];
    const U = user ? "User" : "Role", on = w.db === db ? "db" : `db.getSiblingDB(${JSON.stringify(w.db)})`, R = (role: string): RoleAt => ({ role, db }), short = (r: string): unknown => (w.db === db ? r : R(r));
    const add = (name: string, args: unknown[], run: Document, password?: boolean): void => { steps.push({ db: w.db, run, shown: `${on}.${name}(${args.map(write).join(", ")});`, ...(password ? { password: true as const } : {}) }); };
    let now: Document | null = null;
    // Not everyone who may make one may also look for it.
    if (make) { if (await orNull(this.#read(w))) throw new Error(`There is a ${w.kind} called ${w.name} in ${w.db} already.`); }
    else if (!(now = await this.#read(w))) throw new Error(`${w.name} is not there any more.`);
    if ("drop" in x) {
      if (me) throw new Error("This is who OwlShell is connected as, so it cannot be dropped here.");
      add(`drop${U}`, [w.name], { [`drop${U}`]: w.name });
      if (user) notes.push("They can no longer sign in, and lose their rights in every database at once. This cannot be undone.");
      else {
        const by = await this.#holders(w);
        notes.push(`${by === null ? "You may not see who has it. Whoever does loses" : !by.length ? "Nobody has it that you may see. Whoever does would lose" : `${by.join(", ")} ${by.length === 1 ? "loses" : "lose"}`} the rights that came from it, at once. This cannot be undone.`);
        if (self.roles.some(r => r.role === w.name && r.db === w.db)) notes.push("OwlShell is connected as somebody who has it. You may not be able to undo it from here.");
      }
    } else {
      const has = rolesOf(now?.roles), give = list(x.roles).map(r => r as { name: string; give: boolean }).map(r => ({ name: String(r.name), give: !!r.give })), plus = give.filter(r => r.give && !has.some(h => same(h, R(r.name)))).map(r => r.name), less = give.filter(r => !r.give && has.some(h => same(h, R(r.name)))).map(r => r.name);
      const own = privsOf(now?.privileges), holds = (c: string, a: string): boolean => own.some(p => p.resource.db === db && p.resource.collection === c && p.actions.includes(a));
      const rights = user ? [] : list(x.rights).map(r => r as { collection: string; action: string; give: boolean }).filter(r => typeof r.collection === "string" && (DOC_RIGHTS as readonly string[]).includes(r.action) && holds(r.collection, r.action) !== !!r.give);
      const privs = (g: boolean): Priv[] => [...new Set(rights.map(r => r.collection))].flatMap(c => { const actions = rights.filter(r => r.collection === c && !!r.give === g).map(r => r.action); return actions.length ? [{ resource: { db, collection: c }, actions }] : []; });
      const from = user && typeof x.from === "string" ? readFrom(x.from) : null, was = fromOf(now?.authenticationRestrictions), limits = from?.length ? [{ clientSource: from }] : [];
      if (from && was.no) throw new Error(was.no);
      const newFrom = !!from && from.join() !== readFrom(was.text).join(), outside = w.db === "$external";
      if (x.password && outside) throw new Error("Their password is not kept by MongoDB.");
      if (make && user && !x.password) throw new Error("Give them a password.");
      if (make) {
        const rest = user ? { roles: plus.map(R), ...(limits.length ? { authenticationRestrictions: limits } : {}) } : { privileges: privs(true), roles: plus.map(R) };
        add(`create${U}`, [{ [w.kind]: w.name, ...(user ? { pwd: DOTS } : {}), ...rest, roles: plus.map(short) }], { [`create${U}`]: w.name, ...rest }, user);
        if (user && !plus.length) notes.push("Without a role they can sign in, and do nothing.");
      } else {
        // First what is given, so that nothing is missing in between.
        if (plus.length) add(`grantRolesTo${U}`, [w.name, plus.map(short)], { [`grantRolesTo${U}`]: w.name, roles: plus.map(R) });
        if (privs(true).length) add("grantPrivilegesToRole", [w.name, privs(true)], { grantPrivilegesToRole: w.name, privileges: privs(true) });
        if (less.length) add(`revokeRolesFrom${U}`, [w.name, less.map(short)], { [`revokeRolesFrom${U}`]: w.name, roles: less.map(R) });
        if (privs(false).length) add("revokePrivilegesFromRole", [w.name, privs(false)], { revokePrivilegesFromRole: w.name, privileges: privs(false) });
        if (x.password || newFrom) { const o = newFrom ? { authenticationRestrictions: limits } : {}; add("updateUser", [w.name, { ...(x.password ? { pwd: DOTS } : {}), ...o }], { updateUser: w.name, ...o }, !!x.password); }
      }
      if (steps.length) {
        const wide = plus.filter(r => ["userAdmin", "dbOwner", "userAdminAnyDatabase", "root"].includes(r));
        if (wide.length) notes.push(`With ${wide.join(" or ")} they can give themselves every ${db === "admin" ? "right on the whole server" : `other right in ${db}`}.`);
        if (me) notes.push("This is who OwlShell is connected as. Taking away the wrong thing can lock you out.");
        if (me && x.password) notes.push("Connect again with the new password afterwards: the saved one no longer works.");
        if (newFrom && from!.length) notes.push(`They can sign in from ${from!.length === 1 ? "that address" : "those addresses"} only. It is the address that the server sees.`);
        if (!user && !make) {
          const by = await this.#holders(w);
          if (by?.length) notes.push(`It changes at once for ${by.join(", ")}.`);
          if (self.roles.some(r => r.role === w.name && r.db === w.db)) notes.push("OwlShell is connected as somebody who has this role. Taking away the wrong thing can lock you out.");
        }
      }
    }
    const id = ++this.ids;
    if (steps.length) this.kept.set(tab, { id, who: w, make, print: printOf(now), steps });
    return { id, commands: steps.map(s => s.shown), notes };
  }
  async #run(tab: string, id: number, password: string): Promise<DocWhoAnswer> {
    const k = this.kept.get(tab);
    if (!k || k.id !== id) throw new Error("That is not what was shown last. Look at it again.");
    if (k.steps.some(s => s.password) && !password) throw new Error("Give them a password.");
    this.kept.delete(tab);                         // never twice
    if (!k.make) {
      const now = await this.#read(k.who);
      if (!now) throw new Error(`${k.who.name} is not there any more.`);
      if (printOf(now) !== k.print) throw new Error("Somebody else changed this in the meantime. Look at it again.");
    }
    let done = 0;
    for (const s of k.steps) {
      try {
        const [name] = Object.keys(s.run), r = await this.#host.to(s.db).command({ [name!]: s.run[name!], ...(s.password ? { pwd: password } : {}), ...s.run, maxTimeMS: RUN_MS });
        done++;
        if (r.writeConcernError) return { failed: { error: "The server took it, but not every member has it yet.", detail: String((r.writeConcernError as Document).errmsg || "") }, done };
      } catch (err) {
        const said = this.#host.words(err);
        // The server's words can have the whole command in them.
        const hide = (t: string): string => (s.password && t.includes(password) ? "It was refused. What the server said has the password in it, so it is not shown." : t);
        if (err instanceof MongoNetworkError) return { unsure: hide(said.error), done };
        return { failed: { error: hide(said.error), ...(said.detail ? { detail: hide(said.detail) } : {}) }, done };
      }
    }
    return { done };
  }
}
// To see whether somebody else changed them: who they are, and all they have.
function printOf(d: Document | null): string {
  if (!d) return "";
  const id = d.userId as { toString(): string } | undefined, sorted = (x: string[]): string[] => x.sort();
  return JSON.stringify([id ? String(id) : "", sorted(rolesOf(d.roles).map(r => `${r.db} ${r.role}`)), sorted(privsOf(d.privileges).map(p => JSON.stringify([p.resource, [...p.actions].sort()]))), d.authenticationRestrictions ?? []]);
}
