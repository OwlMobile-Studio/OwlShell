// The connection of each Database group. It goes by the group's id, so there is
// one for each. See docs/group-types.md. As with servers, the window names a
// group and only this knows what is connected to; it checks again each time,
// since settings are a file anyone can edit. The password is not in here.
import { readCert } from "./db/cert.ts";
import { AGENT_ROWS, agentRowsOf, hostText, hostsOf, splitHosts } from "./db/rules.ts";
import { hostOf, plainText, portOf } from "./servers.ts";
import type { Product } from "./types/ipc.ts";
import type { Certificate, Database, Engine, SettingsRead } from "./types/settings.ts";

const ENGINES: readonly unknown[] = ["postgres", "mariadb", "mongodb"];
export const PORT: Record<Engine, number> = { postgres: 5432, mariadb: 3306, mongodb: 27017 };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

const needed = (value: unknown, what: string): string => {
  const v = plainText(value, what);
  if (!v) throw new Error(`${what} is missing.`);
  return v;
};

// The names of databases, which are the server's to give: anything but nothing.
const MAX_NAME = 256;
const namesOf = (v: unknown): string[] =>
  [...new Set((Array.isArray(v) ? v : []).filter((n): n is string => typeof n === "string" && !!n && n.length <= MAX_NAME && !n.includes("\0")))];
// The databases that a group shows, out of all that its login could open.
export const chosen = (d: { database?: unknown; databases?: unknown }): string[] => namesOf(Array.isArray(d.databases) ? d.databases : [d.database]);

// The schemas to show, of the databases where not all are.
export const schemasOf = (d: { schemas?: unknown }): Record<string, string[]> =>
  Object.fromEntries(Object.entries(isObject(d.schemas) ? d.schemas : {}).filter(([db, l]) => namesOf([db]).length && Array.isArray(l)).map(([db, l]) => [db, namesOf(l)]));

// The servers of a cluster. A form has them all in one field, and the file has the first apart.
const MOST_HOSTS = 50;
function clusterOf(d: Partial<Record<keyof Database, unknown>>): Pick<Database, "host" | "port" | "cluster" | "more"> {
  if (d.via) throw new Error("OwlShell cannot reach a cluster through SSH. Choose one server, or go there directly.");
  const typed = typeof d.host === "string" ? d.host.trim() : "";
  if (d.cluster === "srv") return { host: hostOf(typed, "Cluster"), port: null, cluster: "srv" };
  const [first, ...rest] = splitHosts(typed);
  const all = [...(first ? [{ ...first, port: first.port ?? (d.port as string | number | null) }] : []), ...rest, ...splitHosts(namesOf(d.more).join(","))].map(h => ({ host: hostOf(h.host, "Server"), port: portOf(h.port, "Port") }));
  const [one, ...more] = all.filter((h, i) => all.findIndex(x => x.host === h.host && (x.port || PORT.mongodb) === (h.port || PORT.mongodb)) === i);
  if (!one) throw new Error("Fill in at least one server.");
  if (more.length >= MOST_HOSTS) throw new Error("Those are too many servers. A few are enough, as OwlShell finds the others.");
  return { ...one, cluster: "set", ...(more.length ? { more: more.map(hostText) } : {}) };
}

// A connection as it is stored, or an error that says which field is wrong.
export function clean(id: string, input: unknown): Database {
  if (typeof id !== "string" || !id) throw new Error("no such group");
  const d: Partial<Record<keyof Database, unknown>> = input && typeof input === "object" ? input : {};
  if (!ENGINES.includes(d.engine)) throw new Error("Choose which database it is.");
  const at = d.engine === "mongodb" && (d.cluster === "set" || d.cluster === "srv") ? clusterOf(d) : { host: hostOf(typeof d.host === "string" ? d.host.trim() : "", "Host"), port: portOf(d.port, "Port") };
  // Only a clear "off" is off. It may be so for any host: a VPN can be around it,
  // which cannot be seen from here. The form says what it means.
  const schemas = d.engine === "postgres" ? schemasOf(d) : {};
  const docs = d.engine === "mongodb", authDb = docs ? plainText(d.authDb, "Database that holds the user") : null;
  const agentRows = agentRowsOf(d.agentRows);
  const tls = d.tls === "off" ? "off" : "verify", via = plainText(d.via, "SSH server");
  return {
    id,
    engine: d.engine as Engine,
    ...at,
    user: docs ? plainText(d.user, "User") || "" : needed(d.user, "User"),
    ...(authDb ? { authDb } : {}),
    database: plainText(d.database, "Database") || "",
    ...(Array.isArray(d.databases) ? { databases: namesOf(d.databases) } : {}),
    ...(Object.keys(schemas).length ? { schemas } : {}),
    tls,
    readOnly: !!d.readOnly,
    ...(via ? { via } : {}),
    ...(d.agents === "write" || d.agents === "run" ? { agents: d.agents } : {}),
    ...(agentRows !== AGENT_ROWS ? { agentRows } : {}),
    ...(d.cert ? { cert: readCert(d.cert) } : {}),
    ...(d.engine === "mariadb" && (d.product === "MariaDB" || d.product === "MySQL") ? { product: d.product } : {}),
  };
}

// Where it goes. The servers of a cluster in any order are the same cluster.
const place = (d: Database): string => d.cluster === "srv" ? `srv ${d.host}`
  : d.cluster ? `cluster ${hostsOf(d).map(h => hostText({ host: h.host, port: h.port || PORT[d.engine] })).sort().join(",")}` : `${d.host}:${d.port || PORT[d.engine]}`;
// Who a saved password is for. Point the connection elsewhere, and what was
// saved for the old one is not sent to the new.
// `through` is the address of the SSH server on the way: edit that server, and
// the same localhost behind it is another machine.
export const about = (d: Database, through: string | null = null): string =>
  `${d.engine}:${d.user}${d.authDb ? ` of ${d.authDb}` : ""}@${place(d)}${d.via ? ` through ${through || "nothing"}` : ""}`;
// What a certificate that was trusted belongs to.
export const sameServer = (a: Database, b: Database): boolean =>
  a.engine === b.engine && a.via === b.via && place(a) === place(b);
// Its name among the saved passwords, where servers have theirs too.
export const secretId = (id: string): string => `db:${id}`;

interface Store {
  load(): Pick<SettingsRead, "databases" | "groups">;
  save(patch: Pick<SettingsRead, "databases">): unknown;
}

export class Databases {
  store: Store;
  addressOf: (server: string) => string | null;       // of an SSH server, by its id
  constructor(store: Store, addressOf: (server: string) => string | null = () => null) { this.store = store; this.addressOf = addressOf; }
  about(d: Database): string { return about(d, d.via ? this.addressOf(d.via) : null); }

  // As they are in the file, to be shown. Whatever connects uses find().
  list(): Database[] {
    const all = this.store.load().databases;
    return Array.isArray(all) ? all.filter((d: unknown): d is Database => isObject(d) && typeof d.id === "string") : [];
  }
  find(id: string): Database {
    const found = this.list().find(d => d.id === id);
    if (!found) throw new Error("This group has no connection. Set one in its settings.");
    return clean(id, found);
  }
  save(id: string, input: unknown): Database {
    const d = this.draft(id, input);
    this.store.save({ databases: [...this.list().filter(x => x.id !== id), d] });
    return d;
  }
  // A form as it would be saved. The certificate is never the window's to say:
  // it stays with the server it was trusted for. So does what that server is.
  draft(id: string, input: unknown): Database {
    const form = isObject(input) ? input : {}, old = this.list().find(x => x.id === id);
    const shown = Array.isArray(form.databases) ? namesOf(form.databases) : old ? chosen(old) : [];
    const d = clean(id, { ...form, databases: shown, schemas: old?.schemas, cert: undefined, product: undefined });
    // The one to open first is shown, until you say otherwise.
    if (d.database && d.database !== old?.database && !shown.includes(d.database)) d.databases = [...shown, d.database];
    return old && sameServer(old, d) ? clean(id, { ...d, cert: old.cert, product: old.product }) : d;
  }
  setAgents(id: string, may: unknown): void {
    const agents = may === "write" || may === "run" ? may : undefined;
    this.store.save({ databases: this.list().map(d => (d.id === id ? { ...d, agents } : d)) });
  }
  // Answers with the ones that are not shown any more.
  choose(id: string, names: unknown): string[] {
    if (!Array.isArray(names)) throw new Error("no databases");
    const now = namesOf(names), was = chosen(this.find(id));
    this.store.save({ databases: this.list().map(d => (d.id === id ? { ...d, databases: now } : d)) });
    return was.filter(n => !now.includes(n));
  }
  // Of one database. With null all are shown, and so are ones that are made later.
  chooseSchemas(id: string, db: unknown, names: unknown): void {
    if (names !== null && !Array.isArray(names)) throw new Error("no schemas");
    const d = this.find(id);
    if (d.engine !== "postgres" || typeof db !== "string" || !chosen(d).includes(db)) throw new Error("That database is not in the list.");
    const { [db]: _, ...rest } = schemasOf(d), schemas = names === null ? rest : { ...rest, [db]: namesOf(names) };
    this.store.save({ databases: this.list().map(x => (x.id === id ? { ...x, schemas } : x)) });
  }
  setCert(id: string, cert: Certificate | undefined): void {
    this.store.save({ databases: this.list().map(d => (d.id === id ? { ...d, cert } : d)) });
  }
  // What the server said it is. Only MariaDB and MySQL are not known without asking.
  setProduct(id: string, product: Product): void {
    if ((product !== "MariaDB" && product !== "MySQL") || this.list().find(d => d.id === id)?.product === product) return;
    this.store.save({ databases: this.list().map(d => (d.id === id ? { ...d, product } : d)) });
  }
  remove(id: string): void { this.store.save({ databases: this.list().filter(d => d.id !== id) }); }

  // Takes out those whose group is gone, and answers with their ids. OwlShell
  // may have been stopped between the one and the other.
  prune(): string[] {
    const { groups } = this.store.load();
    if (!Array.isArray(groups)) return [];
    const there = new Set(groups.map((g: unknown) => (isObject(g) ? g.id : null)));
    const gone = this.list().filter(d => !there.has(d.id)).map(d => d.id);
    if (gone.length) this.store.save({ databases: this.list().filter(d => there.has(d.id)) });
    return gone;
  }
}
