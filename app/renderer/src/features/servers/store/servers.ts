// ---- SSH servers -------------------------------------------------------
import * as Terminals from "../../terminal/terminals.ts";
import { keyOf } from "../../../shared/util.ts";
import { isShellGroup } from "../../groups/groups.ts";
import { state, ui, allTabs } from "../../../shared/store/state.ts";
import { addTab } from "../../groups/store/tabs.ts";
import type { ShownServer } from "../../../../../types/ipc.ts";
import type { Group, LocalGroup, ServerTab } from "../../../../../types/state.ts";

export const recentServers = (): ShownServer[] => [...state.servers].sort((a, b) => (b.used || 0) - (a.used || 0));

export function openServers(g: Group | null = state.currentGroup): void { ui.servers = { group: g }; }

// For a server's tabs: web, web(1), web(2), the first name no open tab has, in
// any group.
export function freeName(base: string): string {
  const taken = new Set(allTabs.value.map(t => t.name));
  if (!taken.has(base)) return base;
  for (let i = 1; ; i++) if (!taken.has(`${base}(${i})`)) return `${base}(${i})`;
}

// Called after the server and kept so: a title set over there must not make
// the tab look like it is somewhere else.
export async function openServer(g: LocalGroup, s: { id: string; name: string }, at?: number): Promise<ServerTab | null> {
  if (!isShellGroup(g)) return null;
  const info = await window.owl.servers.open(g.id, s.id);
  if (info.error !== undefined) {
    alert(`Could not connect to "${s.name}".\n\n${info.error || "No response"}`);
    return null;
  }
  return addTab(g, { id: String(info.id), sessionId: info.id, name: freeName(info.server.name),
                     renamed: true, cwd: info.server.where, state: info.state,
                     server: info.server, lost: false, connecting: true }, at);
}

// In the same tab, under what the last connection printed.
export async function reconnect(t: ServerTab): Promise<void> {
  if (!t.lost) return;
  t.lost = false;                       // at once, so a second click does nothing
  t.connecting = true;
  const r = await window.owl.servers.reconnect(t.sessionId, t.server.id, ...Terminals.sizeOf(keyOf(t)));
  if (r.error !== undefined) { t.lost = true; t.connecting = false; return alert(`Could not connect to "${t.server.name}".\n\n${r.error}`); }
  t.server = r.server;                  // it may have been edited since
  t.cwd = r.server.where;
  Terminals.show(keyOf(t));
}
