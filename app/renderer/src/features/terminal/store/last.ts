// ---- a shell's last command ----------------------------------------------
import * as Terminals from "../terminals.ts";
import { keyOf, isLocalTab } from "../../../shared/util.ts";
import type { LocalTab } from "../../../../../types/state.ts";
import { lastOf } from "../../groups/workspace.ts";
import { state, allTabs } from "../../../shared/store/state.ts";
import { persist, persistSoon, savePrefs } from "../../../shared/store/saving.ts";

// Kept with the tab, so that a reopened one can offer it. Linux only: main has
// to see where the new shell is to know whether to go to the folder first.
export const canRerun = (t: LocalTab): boolean => state.prefs.rerun && window.owl.platform === "linux" &&
                      !!t.mark && !t.run && !t.sandbox;

export function entered(t: LocalTab, command: string | null, spaced: boolean, dir: string | null): void {
  const { again } = t;
  t.again = null;
  t.offer = null;                   // you have moved on, or taken it
  if (!canRerun(t)) return;
  // Rerun may have put a cd in front. Kept as it was, or each restart would
  // put another in front of that.
  t.last = again && command?.endsWith(again.command) ? again : lastOf(command, spaced, dir);
  persistSoon();
}

export async function rerunLast(t: LocalTab): Promise<void> {
  const last = t.offer;
  if (!last || t.again) return;
  t.again = last;
  const r = await window.owl.run.again(t.sessionId, last.command, last.dir);
  if (r.error === undefined) return;
  t.again = null;
  alert(`Could not run "${last.command}".\n\n${r.error}`);
}

export function dropOffer(t: LocalTab): void {
  t.offer = t.last = null;
  persist();
  Terminals.show(keyOf(t));
}

export function setRerun(on: boolean): void {
  savePrefs({ rerun: on });
  // Off means not on disk either, and not only from now on.
  if (!on) {
    for (const t of allTabs.value) if (isLocalTab(t)) t.offer = t.last = null;
    for (const g of state.groups) {
      if (g.device !== undefined) continue;
      for (const s of g.waiting?.tabs || []) if (s && typeof s === "object") delete (s as { last?: unknown }).last;
    }
  }
  persist();
}
