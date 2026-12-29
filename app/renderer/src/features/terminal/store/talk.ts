// ---- the conversation an agent tab is having ------------------------------
import { watch } from "vue";
import { isLocalTab } from "../../../shared/util.ts";
import { state, plain, allTabs } from "../../../shared/store/state.ts";
import { persist } from "../../../shared/store/saving.ts";
import type { Run, Talk } from "../../../../../types/settings.ts";
import type { LocalTab, Tab } from "../../../../../types/state.ts";

// Kept with the tab, so that a reopened one can go on with it. Only in a tab
// that was opened for the agent. See docs/resume.md.
const talks = (t: Tab): t is LocalTab => isLocalTab(t) && (t.run?.agent === "claude" || t.run?.agent === "codex" || t.run?.agent === "opencode") && !t.sandbox;

// Asked each time the agent says something else about itself, as /clear begins
// another conversation. One with nothing in it yet is not told of, and then the
// one before it stays. When a turn begins its file may not be there yet.
//
// Codex can only be asked as a turn ends: which file was written to then is how
// it is told. OpenCode says the ID as it begins one, and with several open in one
// tab it is the one you last asked something in.
const LATER_MS = 3000;
export async function readTalk(t: Tab, ended: boolean, again = true): Promise<void> {
  if (!talks(t) || !t.run || state.own || state.lock.locked) return;
  const { run } = t;
  if (run.agent === "codex" && !ended) return;
  const said = run.agent === "opencode" ? t.status?.task ?? null : null;
  if (run.agent === "opencode" && !said) return;
  const others = allTabs.value.flatMap(o => (o !== t && isLocalTab(o) && o.up && o.run?.talk?.id ? [o.run.talk.id] : []));
  const r = await window.owl.run.talk(t.sessionId, run.talk?.id ?? null, others, said).catch(() => null);
  if (!r || !("talk" in r)) return;
  if (r.talk) {
    if ((r.talk.agent ?? "claude") !== run.agent) return;      // another was started in this tab
    if (r.talk.id === run.talk?.id && r.talk.dir === run.talk.dir && r.talk.home === run.talk.home) return;
    run.talk = r.talk;
    persist();
  } else if (again && (ended || t.status?.state === "working")) setTimeout(() => { void readTalk(t, ended, false); }, LATER_MS);
}

// Main says nothing while locked, so what was missed is asked for afterwards.
export function watchTalks(): void {
  watch(() => state.lock.locked, locked => { if (!locked) for (const t of allTabs.value) if (isLocalTab(t) && t.up) void readTalk(t, false); });
}

// Whether the agent still has the conversation. Main looks.
export async function canResume(run: Run): Promise<boolean> {
  if (!run.talk) return false;
  const r = await window.owl.run.canResume(run.command, plain(run.talk)).catch(() => null);
  return !!r && "can" in r && r.can;
}

// The tab an agent is in that conversation in now.
export const tabInTalk = (talk: Talk | undefined): LocalTab | null =>
  (talk?.id && allTabs.value.filter(isLocalTab).find(t => t.up && t.run?.talk?.id === talk.id)) || null;
