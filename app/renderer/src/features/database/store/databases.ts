// What a Database group is connected to, as main has it.
import { isDatabaseGroup } from "../../groups/groups.ts";
import { engineOf } from "../databases.ts";
import { state, ui } from "../../../shared/store/state.ts";
import { isSql } from "../../../../../db/rules.ts";
import type { ShownDatabase, ShownSql } from "../../../../../types/ipc.ts";
import type { Group, LocalGroup } from "../../../../../types/state.ts";

export const databaseOf = (g: Group | null | undefined): ShownDatabase | null =>
  (g && isDatabaseGroup(g) && state.databases.find(d => d.id === g.id)) || null;

// The same, for what only works with SQL: nothing for a group that has none, so
// that whatever is not PostgreSQL is MariaDB or MySQL there.
const speaksSql = (d: ShownDatabase): d is ShownSql => isSql(d.engine);
export const sqlOf = (g: Group | null | undefined): ShownSql | null => { const d = databaseOf(g); return d && speaksSql(d) ? d : null; };

// The one that is opened first, and that a tab need not name.
export const firstOf = (g: Group): string => databaseOf(g)?.database || "";
export const isShown = (g: Group, database: string): boolean => !!databaseOf(g)?.databases.includes(database);
// The schemas of a database that were chosen, or null while all are shown.
export const schemasShown = (g: Group, database: string): string[] | null => {
  const s = databaseOf(g)?.schemas;
  return s && Object.hasOwn(s, database) ? s[database]! : null;
};

// MariaDB and MySQL are one engine, and only the server says which it is. Until
// it has once, neither's logo is shown.
export const groupIcon = (g: Group): string => {
  const d = databaseOf(g);
  if (d?.engine !== "mariadb") return d?.engine || "database";
  const product = d.link?.open ? d.link.product : d.product;
  return product === "MySQL" ? "mysql" : product === "MariaDB" ? "mariadb" : "database";
};
export const groupKind = (g: Group): string => {
  const e = engineOf(databaseOf(g)?.engine);
  return e ? `${e.name} database` : "database group";
};

// With its group. The database itself is not touched.
export function removeDatabase(g: Group): void {
  if (g.device !== undefined || !isDatabaseGroup(g)) return;
  delete ui.links[g.id];
  delete ui.lists[g.id];
  delete ui.docLists[g.id];
  delete ui.roles[g.id];
  window.owl.databases.remove(g.id);
}

// ---- connecting ----------------------------------------------------------
// Only ever asked for by you. What it answers is for the group's page, which
// may not be the one on screen by then.
export async function connectDatabase(g: LocalGroup, given?: { password: string; remember: boolean }): Promise<void> {
  const mine: (typeof ui.links)[string] = { busy: true, answer: null };
  ui.links[g.id] = mine;
  const now = ui.links[g.id];                        // the reactive one
  const r = await window.owl.databases.connect(g.id, given);
  if (ui.links[g.id] !== now) return;                // asked again, or forgotten
  if ("locked" in r || r.ok || (r.error !== undefined && r.stopped)) delete ui.links[g.id];
  else ui.links[g.id] = { busy: false, answer: r };
}
export function disconnectDatabase(g: LocalGroup): void {
  delete ui.links[g.id];
  window.owl.databases.close(g.id);
}
// What it said was about a connection that has been edited since.
export const forgetAnswer = (g: LocalGroup): void => { delete ui.links[g.id]; };
