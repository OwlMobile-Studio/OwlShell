// ---- how much of each agent account's limits is used ----------------------
import { watch } from "vue";
import { isLocalTab, noSession } from "../../../shared/util.ts";
import { state, allTabs } from "../../../shared/store/state.ts";
import type { UsageAccount } from "../../../../../types/ipc.ts";
import type { LocalTab, Tab } from "../../../../../types/state.ts";

// Main does the asking and the timing. This says which tabs have an agent at
// work, and asks whose account the tab on screen is on.
const here = (t: Tab | null | undefined): t is LocalTab => isLocalTab(t) && !t.sandbox;
export function watchUsage(): void {
  const show = (list: UsageAccount[]) => { state.usage = list; };
  window.owl.usage.onChanged(show);
  watch(() => JSON.stringify([state.prefs.usage, state.prefs.agents]),
        () => window.owl.usage.start().then(list => { if (Array.isArray(list)) show(list); }).catch(() => {}), { immediate: true });
  watch(() => allTabs.value.filter(here).filter(t => t.status?.state === "working").map(t => t.sessionId).join(" "),
        ids => window.owl.usage.working(ids ? ids.split(" ") : []), { immediate: true });
  // The status and the state are what change when an agent starts or leaves.
  const shown = () => (here(state.current) ? state.current.sessionId : null);
  watch(() => { const t = state.current; return [shown(), t?.state, noSession(t) ? null : t?.status?.state, state.lock.locked]; },
        async () => {
          const id = shown();
          const who = id ? await window.owl.usage.of(id).catch(() => null) : null;
          if (id === shown()) state.account = typeof who === "string" ? who : null;
        }, { immediate: true });
}
