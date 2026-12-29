// What the window says about a Database group's connection. Main checks it.
import { AGENT_ROWS, hostText, hostsOf, splitHosts } from "../../../../db/rules.ts";
import type { DatabaseForm, Product } from "../../../../types/ipc.ts";
import type { Database, Engine } from "../../../../types/settings.ts";
import type { DbSchema } from "../../../../types/db.ts";

// MariaDB and MySQL are one choice: the server says which it is.
export const ENGINES: { id: Engine; name: string; port: number; icons: string[] }[] = [
  { id: "postgres", name: "PostgreSQL", port: 5432, icons: ["postgres"] },
  { id: "mariadb", name: "MariaDB / MySQL", port: 3306, icons: ["mariadb", "mysql"] },
  { id: "mongodb", name: "MongoDB", port: 27017, icons: ["mongodb"] },
];
export const engineOf = (id: Engine | undefined) => ENGINES.find(e => e.id === id);

export const blankDatabase = (): DatabaseForm =>
  ({ engine: "postgres", host: "localhost", port: "", user: "", database: "", tls: "off", readOnly: false, via: "", cluster: "", authDb: "", agents: "", agentRows: AGENT_ROWS });

// Nothing leaves this computer on the way there, so encryption starts as off.
export const isHere = (host: string | null): boolean => /^(localhost|127(\.\d{1,3}){3}|::1)$/i.test((host || "").trim());

type Place = Pick<Database, "engine" | "host" | "port" | "cluster" | "more">;
// Of a cluster all that was typed has to be here.
export const allHere = (d: Pick<DatabaseForm, "host" | "cluster">): boolean =>
  d.cluster === "set" ? !!splitHosts(d.host).length && splitHosts(d.host).every(h => isHere(h.host)) : d.cluster !== "srv" && isHere(d.host);
// All its servers in one field, as a form has them.
export const hostField = (d: Place): string => (d.cluster === "set" ? hostsOf(d).map(hostText).join(", ") : d.host);
// Another way to reach it, with what was typed kept as far as it fits.
export function reachBy(d: Pick<DatabaseForm, "host" | "port" | "cluster">, cluster: "" | "set" | "srv"): Pick<DatabaseForm, "host" | "port" | "cluster"> {
  if ((d.cluster || "") === cluster) return { host: d.host, port: d.port, cluster };
  const all = d.cluster === "set" ? splitHosts(d.host) : d.host.trim() ? [{ host: d.host.trim(), port: d.port }] : [], first = all[0];
  if (cluster === "set") return { host: all.map(hostText).join(", "), port: "", cluster };
  return { host: first?.host || "", port: cluster ? "" : first?.port || "", cluster };
}

// What it is called where a sentence has room for one name.
export const hostName = (d: Pick<Database, "host" | "cluster" | "more"> | null | undefined): string =>
  !d ? "" : d.cluster === "set" ? `the cluster at ${d.host}` : d.cluster ? `the cluster ${d.host}` : d.host;
// Without the database, for a group that has several.
export const serverOf = (d: Place & { user: string }): string =>
  `${d.user ? `${d.user}@` : ""}${d.cluster === "srv" ? d.host : hostText({ host: d.host, port: d.port || engineOf(d.engine)?.port || null })}${d.more?.length ? ` and ${d.more.length} more` : ""}`;
export const addressOf = (d: Place & { user: string; database: string }): string =>
  `${serverOf(d)}${d.database ? `/${d.database}` : ""}`;

// The newest version of each that the live tests run against. A patch of it is no
// news, so it is without that. test/databases.test.ts holds it to what they run.
export const TESTED: Record<Product, string> = { PostgreSQL: "19", MariaDB: "12.3", MySQL: "9.7", MongoDB: "9.0" };
// Said of a server that is newer, and null of any other.
export function untested(product: Product, version: string): string | null {
  const [a, b] = [version, TESTED[product]].map(v => (/^[\d.]+/.exec(v)?.[0] || "0").split(".").map(Number)), i = b.findIndex((n, at) => (a[at] || 0) !== n);
  return i >= 0 && (a[i] || 0) > b[i] ? `Tested up to ${product} ${TESTED[product]}` : null;
}

// Which schemas are unfolded in the list. At first those PostgreSQL looks in by
// itself. One that is alone has no heading to click, so it is always read, also
// when it is not `public`.
export function openSchemas(schemas: DbSchema[], were: string[]): string[] {
  const open = were.length ? were : schemas.filter(s => s.shown).map(s => s.name);
  return schemas.length === 1 && !open.includes(schemas[0]!.name) ? [...open, schemas[0]!.name] : open;
}
