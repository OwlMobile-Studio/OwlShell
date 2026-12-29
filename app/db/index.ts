// The open connections, one for each Database group at most. Nothing connects
// but on being asked to, and nothing connects again by itself. Each has a
// process of its own, which ends with it; what stays in here is who may connect:
// the passwords, the certificates you trust, and the lock.
import { PORT, chosen, secretId, type Databases } from "../databases.ts";
import type { Secrets } from "../secrets.ts";
import type { Servers } from "../servers.ts";
import { gather, type SignIn } from "../sshclient.ts";
import { messageOf } from "../errors.ts";
import type { ConnectAnswer, LinkState, SqlProduct } from "../types/ipc.ts";
import type { Database } from "../types/settings.ts";
import type { DbName } from "../types/db.ts";
import { describe } from "./cert.ts";
import type { Ask, DocAsk, Failure } from "./link.ts";
import type { Way } from "./native.ts";
import { createSql, dropSql, wrongDocs } from "./newdb.ts";
import { isSqlProduct } from "./rules.ts";
import { Refusal, connect, start, type DbChild, type DbSpawn, type Open, type Outcome } from "./process.ts";

const TIMEOUT_MS = 15000, SSH_MS = 10000;
const STOPPED = { error: "Stopped.", stopped: true } as const;     // by you, or by the lock

type SqlOpen = Open & { product: SqlProduct };
const takesSql = (l: Open): l is SqlOpen => isSqlProduct(l.product);

interface Parts {
  databases: Databases;
  servers: Pick<Servers, "target">;
  secrets: Secrets;
  changed: () => void;
  spawn?: DbSpawn;
  timeout?: number;
  knownHosts?: string[];                     // the files ssh reads, unless a test says others
}

export class Connections {
  p: Parts;
  open = new Map<string, Open>();
  since = new Map<string, number>();         // which connection it is, counted
  made = 0;
  lost = new Map<string, number>();          // when
  offered = new Map<string, string>();       // certificates that were shown, by group
  typed = new Map<string, { about: string; password: string; remember: boolean }>();   // until it is saved or OwlShell locks
  turn = new Map<string, number>();          // the newest try of each group
  children = new Map<string, DbChild>();       // of a try that is under way
  constructor(parts: Parts) { this.p = parts; }

  state(id: string): LinkState | null {
    const l = this.open.get(id), at = this.lost.get(id);
    return l ? { open: true, since: this.since.get(id) || 0, product: l.product, version: l.version, ...(l.copyOf === undefined ? {} : { copyOf: l.copyOf }) } : at ? { open: false, lost: at } : null;
  }

  async #password(d: Database): Promise<string | null> {
    if (!d.user) return "";            // nobody to have one
    const t = this.typed.get(d.id);
    if (t?.about === this.p.databases.about(d)) return t.password;
    return this.p.secrets.get(secretId(d.id), "password", this.p.databases.about(d));
  }

  async #try(d: Database, password: string, onChild: (c: DbChild) => void, onLost: () => void): Promise<Outcome> {
    let ssh: SignIn | undefined;
    if (d.via) {
      let name = "";
      try {
        const { login } = this.p.servers.target(d.via);
        name = ` ${login.name}`;
        ssh = { ...await gather(this.p.secrets, d.via, login, "database"), knownHosts: this.p.knownHosts, timeout: SSH_MS };
      } catch (err) { return { failed: { said: { error: `Could not sign in to the SSH server${name}.`, detail: messageOf(err) } } }; }
    }
    const child = await (this.p.spawn || start)();
    const r = connect(child, { to: d, password, ssh }, this.p.timeout || TIMEOUT_MS, d.port || PORT[d.engine], onLost);
    onChild(child);
    return r;
  }

  // Why it did not work, as something the page can act on.
  #why(d: Database, { said, password, cert }: Failure): ConnectAnswer {
    if (password) return { need: "password", wrong: said };
    if (!cert) return said;
    const shown = { ...describe(cert.pem, cert.why), ...(cert.at ? { at: cert.at } : {}) };
    const trusted = d.cert?.kind === "pin" && cert.why !== "expired" ? describe(d.cert.pem, cert.why).fingerprint : undefined;
    return { need: "certificate", cert: shown, ...(trusted ? { trusted } : {}) };
  }

  async connect(id: string, given?: { password: string; remember: boolean }): Promise<ConnectAnswer> {
    const d = this.p.databases.find(id);
    this.close(id);
    const mine = this.turn.get(id);
    // Kept while a certificate is looked at, so it is typed once.
    if (given) this.typed.set(id, { about: this.p.databases.about(d), password: given.password, remember: given.remember });
    const password = given ? given.password : await this.#password(d);
    if (password === null) return { need: "password" };
    const stale = () => this.turn.get(id) !== mine;
    if (stale()) return STOPPED;
    let link: Open | undefined;
    const r = await this.#try(d, password, c => { if (stale()) c.kill(); else this.children.set(id, c); }, () => {
      if (!link || this.open.get(id) !== link) return;
      this.open.delete(id);
      this.lost.set(id, Date.now());
      this.p.changed();
    });
    // Closed, locked or edited while it was on its way.
    if (stale()) { if ("link" in r) r.link.close(); return STOPPED; }
    this.children.delete(id);
    if ("failed" in r) {
      if (r.failed.password) this.typed.delete(id);
      const answer = this.#why(d, r.failed);
      // Instead of one you trust it is not on offer: that has to be forgotten first.
      if (r.failed.cert && answer.need === "certificate" && !answer.trusted) this.offered.set(id, r.failed.cert.pem);
      return answer;
    }
    link = r.link;
    this.open.set(id, link);
    this.since.set(id, ++this.made);
    // Only a logo hangs on it, so it is no reason not to connect.
    try { this.p.databases.setProduct(id, link.product); } catch (err) { console.error("could not save which database it is:", messageOf(err)); }
    const t = this.typed.get(id);
    if (t?.remember && t.password === password && await this.p.secrets.set(secretId(id), "password", this.p.databases.about(d), password)) this.typed.delete(id);
    this.p.changed();
    return { ok: true };
  }

  // With what is in the form, which is not saved. Leaves nothing open.
  async test(d: Database, typed: string | null): Promise<ConnectAnswer> {
    const password = typed ?? await this.#password(d);
    const r = await this.#try(d, password ?? "", () => {}, () => {});
    if ("failed" in r) return this.#why(d, r.failed);
    const { product, version } = r.link;
    r.link.close();
    return { ok: true, product, version };
  }

  // Of the connection that is open. The database's own words come as a Refusal.
  // Only a database that was chosen for the group is opened, whoever asks.
  async ask<T>(id: string, db: string, a: Ask): Promise<T> {
    const l = this.#sql(id);
    this.#shown(id, db);
    return await l.ask(db, a) as T;
  }
  // The same for MongoDB, which has questions of its own.
  async docs<T>(id: string, db: string, a: DocAsk): Promise<T> {
    const l = this.#link(id);
    if (isSqlProduct(l.product)) throw new Refusal({ error: `${l.product} has no collections.` });
    this.#shown(id, db);
    if (["review", "apply", "target", "write", "intend", "carry", "fileOpen", "fileLook", "fileStep", "copyPlan", "copyMake", "copyPut", "copyEnd", "matchPlan", "matchStep", "whoPlan", "whoRun"].includes(a.what) && this.p.databases.find(id).readOnly) throw new Refusal({ error: "This group is read-only." });
    return await l.ask(db, { docs: a }) as T;
  }
  // A database of MongoDB that is not there yet: the first collection in it makes it. It is
  // asked past the list of those you chose, and comes on it with `keep`.
  freshDocs(id: string, name: string): { ask: <T>(a: DocAsk) => Promise<T>; no(): Promise<string | undefined>; keep(): void; drop(): void } {
    return {
      ask: async <T>(a: DocAsk): Promise<T> => {
        const l = this.#link(id);
        if (isSqlProduct(l.product)) throw new Refusal({ error: `${l.product} has no collections.` });
        if (this.p.databases.find(id).readOnly && a.what !== "copyUndo") throw new Refusal({ error: "This group is read-only." });
        return await l.ask(name, { docs: a }) as T;
      },
      no: async () => wrongDocs(name, (await this.names(id)).map(d => d.name)),
      keep: () => {
        const all = chosen(this.p.databases.find(id));
        if (!all.includes(name)) this.p.databases.choose(id, [...all, name]);
        this.p.changed();
      },
      drop: () => { if (!chosen(this.p.databases.find(id)).includes(name)) this.shut(id, name); },
    };
  }
  #shown(id: string, db: string): void {
    if (!chosen(this.p.databases.find(id)).includes(db)) throw new Refusal({ error: `${db ? `The database "${db}"` : "No database"} is ${db ? "not " : ""}chosen for this group. Choose it in the list first.` });
  }
  #link(id: string): Open {
    const l = this.open.get(id);
    if (!l) throw new Refusal({ error: "This group is not connected." });
    return l;
  }
  // What an Ask is for. A window or an agent could name any group with it.
  #sql(id: string): SqlOpen {
    const l = this.#link(id);
    if (!takesSql(l)) throw new Refusal({ error: `${l.product} does not take SQL.` });
    return l;
  }
  // All that the server has. Asked for only to choose from.
  async names(id: string): Promise<DbName[]> { return await this.#link(id).ask(null, { what: "databases" }) as DbName[]; }
  // Of the server, in the database that the group connected to.
  async server<T>(id: string, a: Ask): Promise<T> { return await this.#sql(id).ask(null, a) as T; }
  about(id: string): { product: SqlProduct; readOnly: boolean } { return { product: this.#sql(id).product, readOnly: !!this.p.databases.find(id).readOnly }; }
  // For a program that comes with the database, to connect as this group does.
  async way(id: string, db: string): Promise<Way> {
    const l = this.#link(id), d = this.p.databases.find(id), password = await this.#password(d);
    if (!chosen(d).includes(db)) throw new Refusal({ error: `The database "${db}" is not chosen for this group. Choose it in the list first.` });
    return { user: d.user, password: password ?? "", product: l.product, version: l.version, readOnly: !!d.readOnly, authDb: d.authDb || "admin",
      open: async (path, idle) => { await l.ask(null, { what: "relay", path, idle }); }, shut: async path => await l.ask(null, { what: "unrelay", path }) as string | null };
  }
  // Makes one and shows it. Answers with its name, which a server can write in small letters.
  async create(id: string, name: string): Promise<string> {
    const { product, readOnly } = this.about(id);
    if (readOnly) throw new Refusal({ error: "This group is read-only." });
    await this.server(id, { what: "alone", sql: createSql(product, name) });
    const all = await this.names(id).then(l => l.map(d => d.name), () => [name]), as = all.includes(name) ? name : all.find(n => n.toLowerCase() === name.toLowerCase()) || name;
    try { this.p.databases.choose(id, [...chosen(this.p.databases.find(id)), as]); }
    // The settings could not be saved. It is empty, and nobody would know of it.
    catch (err) { await this.server(id, { what: "alone", sql: dropSql(product, as) }); throw err; }
    this.p.changed();
    return as;
  }
  // Only for one that was just made, by a copy that failed.
  async drop(id: string, name: string): Promise<void> {
    const { product } = this.about(id);
    await this.#link(id).ask(name, { what: "shut" });
    await this.server(id, { what: "alone", sql: dropSql(product, name) });
    this.p.databases.choose(id, chosen(this.p.databases.find(id)).filter(n => n !== name));
    this.p.changed();
  }
  // Ends what is open in one, which is not chosen any more.
  shut(id: string, db: string): void { this.open.get(id)?.ask(db, { what: "shut" }).catch(() => { /* gone with the connection */ }); }

  // The certificate that was shown, and only that one.
  trust(id: string, fingerprint: string): void {
    const pem = this.offered.get(id), d = this.p.databases.find(id);
    if (!pem || describe(pem, "unknown").fingerprint !== fingerprint) throw new Error("That is not the certificate the server showed. Connect again.");
    if (d.cluster) throw new Error("Each server of a cluster has a certificate of its own. Choose the file of the authority that made them.");
    this.offered.delete(id);
    this.p.databases.setCert(d.id, { kind: "pin", pem });
  }

  // Ends it, or a try that is under way.
  close(id: string): void {
    this.turn.set(id, (this.turn.get(id) || 0) + 1);
    this.children.get(id)?.kill();
    this.children.delete(id);
    this.offered.delete(id);
    this.lost.delete(id);
    const l = this.open.get(id);
    this.open.delete(id);
    l?.close();
  }
  forget(id: string): void { this.typed.delete(id); }
  // On locking: no connection and no password is left.
  closeAll(): void {
    for (const id of new Set([...this.turn.keys(), ...this.open.keys()])) this.close(id);
    this.typed.clear();
    this.p.changed();
  }
}
