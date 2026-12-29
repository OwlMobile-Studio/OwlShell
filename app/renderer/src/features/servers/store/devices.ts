// ---- devices -----------------------------------------------------------
import * as Terminals from "../../terminal/terminals.ts";
import { shortCwd, keyOf, noSession } from "../../../shared/util.ts";
import { state, byKey } from "../../../shared/store/state.ts";
import { ensureTerm } from "../../terminal/store/session.ts";
import { leave } from "../../groups/store/split.ts";
import { selectGroup } from "../../groups/store/tabs.ts";
import { firstVisible } from "../../groups/store/groups.ts";

// One group per linked device. The protocol gives a flat session list per
// machine, not that machine's own grouping, so inventing nested groups here
// would be showing something we do not actually know.
export function syncDevices(): void {
  const live = new Set((state.net?.devices || []).filter(d => d.linked).map(d => d.pin));

  for (const d of state.net?.devices || []) {
    if (!d.linked) continue;
    let g = state.groups.find(x => x.device === d.pin);
    if (!g) {
      state.groups.push({ name: d.name, device: d.pin, tabs: [] });
      g = state.groups[state.groups.length - 1];
    } else g.name = d.name;

    // Sessions already running there, including ones we started before a
    // disconnect: they reappear as tabs rather than being lost.
    for (const s of d.sessions || []) {
      const key = `R${d.pin}:${s.sid}`;
      if (byKey.value.has(key)) continue;
      g.tabs.push({ id: key, device: d.pin, sid: s.sid, name: s.name || "shell",
                    cwd: shortCwd(s.cwd), state: s.state || "idle", attached: Date.now() });
      const added = g.tabs[g.tabs.length - 1];   // the reactive proxy, not the raw object
      if (!noSession(added)) ensureTerm(added);
    }
  }

  // A device that went away takes its tabs off screen. The shells keep running
  // on that machine; nothing is being killed here.
  for (const g of state.groups.filter(x => x.device !== undefined && !live.has(x.device))) {
    for (const tab of g.tabs) Terminals.dispose(keyOf(tab));
    state.groups.splice(state.groups.indexOf(g), 1);
    leave([g], null);
  }
  if (!state.currentGroup) selectGroup(firstVisible());
}
