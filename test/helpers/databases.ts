import path from "node:path";
import { Databases } from "../../app/databases.ts";
import { Connections } from "../../app/db/index.ts";
import { WORKER, type DbSpawn } from "../../app/db/process.ts";
import { alive, forked as fork, pids } from "./child.ts";
import { about as aboutServer } from "../../app/askpass/index.ts";
import { Servers, where } from "../../app/servers.ts";
import { Secrets } from "../../app/secrets.ts";
import type { Server } from "../../app/types/settings.ts";
import type { DatabaseForm } from "../../app/types/ipc.ts";
import { keyring } from "./fakes.ts";
import { tmp } from "./tmp.ts";

export { alive, pids };
export const forked: DbSpawn = fork(WORKER);
export const dbForm: DatabaseForm = { engine: "postgres", host: "127.0.0.1", port: "", user: "shop", database: "shop", tls: "off", readOnly: false };

// The connections of one group, "g", with everything around them.
export function connections(form: Partial<DatabaseForm>, { ssh, ...over }: { spawn?: DbSpawn; timeout?: number; ssh?: { login: Server; password?: string; knownHosts: string[] } } = {}) {
  let known: { servers: unknown } = { servers: ssh ? [ssh.login] : [] };
  const servers = new Servers({ load: () => known, save: p => (known = p) });
  let s: ReturnType<Databases["store"]["load"]> = { databases: [], groups: [{ id: "g" }] };
  const databases = new Databases({ load: () => s, save: p => (s = { ...s, ...p }) },
    id => { const x = servers.list().find(y => y.id === id); return x ? where(x) : null; });
  const secrets = new Secrets({ file: path.join(tmp("db"), "secrets.json"), safeStorage: keyring(), platform: "linux" });
  let changes = 0;
  const mine: number[] = [];          // its processes, the newest last
  const spawn: DbSpawn = async () => { const c = await forked(); mine.push(pids.at(-1)!); return c; };
  const links = new Connections({ databases, servers, knownHosts: ssh?.knownHosts, secrets, changed: () => { changes++; }, spawn, ...over });
  // As typing it in a terminal tab once leaves it.
  const ready = ssh?.password ? secrets.set(ssh.login.id, "password", aboutServer(ssh.login).password, ssh.password) : Promise.resolve(true);
  databases.save("g", { ...dbForm, ...form });
  return { databases, servers, ready, secrets, links, pids: mine, changes: () => changes, save: (f: Partial<DatabaseForm>) => databases.save("g", { ...dbForm, ...form, ...f }) };
}
