// What is kept of all this between runs, and when it is written.
import { saveGroup } from "../../features/groups/workspace.ts";
import { state, plain, type Prefs } from "./state.ts";

// Remote groups are a view of another machine, not settings of ours.
let restoring = 0;                // how many are being opened: launch, or a hidden group
export const hold = () => { restoring++; };
export const release = () => { restoring--; };
export const persist = () => {
  if (restoring) return;          // the workspace is half open; see start()
  if (state.lock.locked) return;  // refused anyway, and done on unlocking
  const mine = state.groups.filter(g => g.device === undefined);
  window.owl.settings.set({
    groups: mine.map(g => saveGroup(g, plain)),
    workspaces: plain(state.spaces),
    activeWorkspace: state.space,
  });
};

// A tab's folder changes as you cd, which is worth keeping and not worth a
// write every time the poller notices one.
let soon: ReturnType<typeof setTimeout> | null = null;
export const persistSoon = () => {
  if (soon) return;
  soon = setTimeout(() => { soon = null; persist(); }, 5000);
};

export const savePrefs = (patch: Partial<Prefs>) => {
  Object.assign(state.prefs, patch);
  window.owl.settings.set(patch);
};

// The size of a panel that is dragged: on screen with every move, and written
// down once it is let go.
export const setEdge = (which: "dbListWidth" | "agentWidth" | "agentHeight" | "scratchHeight" | "besideWidth", px: number, done: boolean) => {
  if (done) savePrefs({ [which]: px });
  else state.prefs[which] = px;
};

// Showing and hiding the sidebar. The terminal is refitted by whoever owns the
// transition, not here: the pane has not changed size yet when this returns.
export const toggleSidebar = () => savePrefs({ sidebar: !state.prefs.sidebar });
