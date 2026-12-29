// ---- the master PIN -----------------------------------------------------
import { watch } from "vue";
import * as Terminals from "../../terminal/terminals.ts";
import { applyTheme } from "../theme.ts";
import { keyOf, noSession } from "../../../shared/util.ts";
import { state, ui } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import { keepNow } from "../../sql/store/queries.ts";
import { onResize } from "../../terminal/store/session.ts";
import { sides, tellShown } from "../../groups/store/sides.ts";
import type { Done, LockStatus } from "../../../../../types/ipc.ts";

// Main refuses every request while locked; this only covers the page and, once
// it is open again, sends what was refused in the meantime.
let resetting = false;
let started = false;
export const nowStarted = () => { started = true; };
export function lockChanged({ theme, accent, ...now }: LockStatus): void {
  if (resetting) return;               // stays covered until the page is new
  const was = state.lock.locked;
  Object.assign(state.lock, now, { at: Date.now() });
  if (now.locked && !was) ui.menu = null;
  if (!was || now.locked || !started) return;
  tellShown();
  for (const { tab: t } of sides.value) if (t && !noSession(t)) {
    onResize(keyOf(t), ...Terminals.sizeOf(keyOf(t)));
  }
  persist();
  keepNow();
}

// SQL that was just typed goes first: without the key it could not be kept.
export const lockNow = async (): Promise<void> => { if (state.lock.on) { await keepNow(); window.owl.lock.now(); } };

export async function resetLock(): Promise<Done> {
  resetting = true;
  const r = await window.owl.lock.reset();   // the page is loaded again
  if (r.error !== undefined) resetting = false;
  return r;
}

// Before anything is asked of main, and before any shell is opened.
export async function whenUnlocked(): Promise<void> {
  const s = await window.owl.lock.status();
  applyTheme({ theme: s.theme || "system", accent: s.accent || state.prefs.accent });
  lockChanged(s);
  if (!state.lock.locked) return;
  await new Promise<void>(done => {
    const stop = watch(() => state.lock.locked, on => { if (!on) { stop(); done(); } });
  });
}
