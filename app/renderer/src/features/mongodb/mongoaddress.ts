// An address as MongoDB writes them, taken apart into the fields of the form:
// mongodb://user:password@host:port/database?authSource=admin&tls=true
// With several servers, or with a replica set by its name, it is a cluster.
import { splitHosts } from "../../../../db/rules.ts";
import type { DatabaseForm } from "../../../../types/ipc.ts";

export interface Address {
  fields: Pick<DatabaseForm, "host" | "port" | "user" | "database"> & { authDb: string; cluster: "" | "set" | "srv"; tls?: DatabaseForm["tls"] };
  password: string;
  left: string[];                    // options that are not used here, by name
}
// What OwlShell does already, or what makes no difference to it.
const QUIET = new Set(["appname", "retrywrites", "retryreads"]);

export function readAddress(text: string): Address | { error: string } {
  const m = /^mongodb(\+srv)?:\/\/([^/?]*)(?:\/([^?]*))?(?:\?(.*))?$/i.exec(text.trim());
  if (!m) return { error: "An address begins with mongodb:// and has a host." };
  const who = m[2]!, at = who.lastIndexOf("@"), servers = who.slice(at + 1), sign = at < 0 ? "" : who.slice(0, at), colon = sign.indexOf(":");
  const srv = !!m[1], all = servers.split(","), h = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(all[0]!);
  if (!h || all.some(s => !/^(\[[^\]]+\]|[^:]+)(:\d+)?$/.test(s) || /\.sock$/i.test(s))) return { error: "There is no host in that address that OwlShell can use." };
  if (srv && (all.length > 1 || h[2])) return { error: "An address with +srv has one name and no port." };
  try {
    const user = decodeURIComponent(colon < 0 ? sign : sign.slice(0, colon)), password = colon < 0 ? "" : decodeURIComponent(sign.slice(colon + 1)), database = decodeURIComponent(m[3] || "");
    let authDb = user && !srv ? database : "", set = "", direct = false, tls: DatabaseForm["tls"] | undefined;      // where the address says nothing else, its own database holds the user. For +srv DNS says it
    const left: string[] = [];
    for (const [name, value] of new URLSearchParams(m[4] || "")) {
      const n = name.toLowerCase();
      if (n === "authsource") authDb = value;
      else if (n === "replicaset") set = value;
      else if (n === "directconnection") direct = value === "true";
      else if ((n === "tls" || n === "ssl") && /^(true|false)$/.test(value)) tls = value === "true" ? "verify" : "off";
      else if (!QUIET.has(n) && !(n === "authmechanism" && /^(DEFAULT|SCRAM-SHA-(1|256))$/i.test(value))) left.push(name);
    }
    // One server alone was asked for by name: then the set it is in makes no difference.
    const cluster = srv ? "srv" : all.length > 1 || (set && !direct) ? "set" : "";
    return { fields: { host: cluster === "set" ? all.join(", ") : splitHosts(all[0]!)[0]!.host, port: cluster === "set" ? "" : h[2] || "", cluster, user, database, authDb: authDb === "admin" ? "" : authDb, ...(tls ? { tls } : {}) }, password, left: [...new Set(left)] };
  } catch { return { error: "A % in that address does not belong there. In a password it is written %25." }; }
}
