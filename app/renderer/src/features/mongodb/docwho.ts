// What the roles of MongoDB mean, in plain words. What they really give is asked of the server.
import type { DocWhoView } from "../../../../types/db.ts";

export const RIGHT_WORDS: Record<string, string> = { find: "read", insert: "add", update: "change", remove: "delete", createIndex: "add indexes", dropCollection: "drop it" };
const HERE: Record<string, string> = {
  read: "Read every collection", readWrite: "Read and change documents, make and drop collections and indexes",
  dbAdmin: "Change indexes and rules, and drop collections. Reads no documents", userAdmin: "Manage users and roles. They can give themselves everything here", dbOwner: "All of these",
};
const ANY: Record<string, string> = {
  userAdmin: "Manage all users and roles. They can give themselves everything on the server",
  readAnyDatabase: "Read every database", readWriteAnyDatabase: "Read and change every database", dbAdminAnyDatabase: "Change indexes and rules in every database", userAdminAnyDatabase: "Manage users and roles of every database. They can give themselves everything",
  clusterMonitor: "See how the server is doing", clusterManager: "Manage a replica set or a cluster", clusterAdmin: "All that is about the server, and drop databases", hostManager: "Stop the server and end what others are doing",
  backup: "Read all that a backup needs", restore: "Write all that a backup has in it", root: "Everything on the server",
};
const and = (x: string[]): string => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);
export function roleWords(r: DocWhoView["roles"][number], database: string): string {
  if (!r.made) return (database === "admin" ? ANY[r.name] : undefined) || HERE[r.name] || "";
  const own = r.made.rights.map(x => { const known = x.actions.filter(a => RIGHT_WORDS[a]).map(a => RIGHT_WORDS[a]!), rest = x.actions.length - known.length; return `${and([...known, ...(rest ? [`${rest} more`] : [])])} in ${x.collection || "all collections"}`; });
  return [own.join("; "), r.made.roles.length ? `gets the rights of ${and(r.made.roles)}` : ""].filter(Boolean).join("; ").replace(/^./, c => c.toUpperCase()) || "Nothing yet";
}
