<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { ui, groupOf } from "../../store.ts";
import { isLocalTab } from "../../shared/util.ts";
import * as Terminals from "../terminal/terminals.ts";
import { changesOf, deleteTreeOf, foldersOf, treeAt, treeOf } from "../worktrees/store/worktrees.ts";
import { many, saysOf } from "../worktrees/says.ts";
import type { WorktreeState } from "../../../../types/ipc.ts";
import type { Run } from "../../../../types/settings.ts";
import type { Tab } from "../../../../types/state.ts";

// Where an agent is writing, and what it has written, said the whole time --
// as the server bar says which machine you are on, and for the same reason.
// Reading over what an agent did is why this app has git in it at all, and the
// tab you read it in is this one.
//
// Two kinds of agent tab, one bar. One in a worktree of its own writes to
// another folder on another branch, and the explorer beside it shows neither,
// since git there is run in the group's folder. One in the group's folder
// writes where the explorer is already looking -- but that is another tab, and
// not the one you are reading.
//
// Nothing on this bar touches the session: an agent tab has no Reload and no
// Stop, and this does not give it any.
const props = defineProps<{ tab: Tab | null }>();

const runOf = (t: Tab | null): Run | null =>
  isLocalTab(t) ? t.run ?? null
  : t?.kind === "asleep" && t.sleep.kind === "agent" ? t.sleep.run
  : null;

const tree = computed(() => (props.tab ? treeOf(props.tab) : null));
// Only an agent. A shell tab has the explorer for this, and a bar on every tab
// would be a line of chrome for a line of output.
const mine = computed(() => !!tree.value || !!runOf(props.tab)?.agent);
// Its group, if it is one on this computer: a tab of another machine's is
// shown here, and git only ever runs in a folder of this one.
const group = computed(() => {
  const g = props.tab ? groupOf(props.tab) : null;
  return g && g.device === undefined ? g : null;
});

interface Folder { branch: string; dirty: number; nested: boolean }
const s = ref<WorktreeState | null>(null);        // it has a worktree of its own
const here = ref<Folder | null>(null);            // it writes in the group's folder
const why = ref("");                              // the worktree could not be read
const busy = ref(false);

// Reading this runs git in a folder an agent may be writing to by the
// thousand, so it is never on a timer: it happens when the tab is shown, when
// the agent stops, when git changed elsewhere, and when asked. It takes no
// lock either -- run() sets GIT_OPTIONAL_LOCKS=0 -- so it cannot get in the
// way of git that the agent runs itself.
//
// What was read stays up while the next read is in flight, so that looking
// again does not blink the bar out and the terminal with it.
let asked = 0;
async function read() {
  const t = props.tab, g = group.value, mark = ++asked;
  const nothing = () => { s.value = here.value = null; why.value = ""; busy.value = false; };
  if (!t || !mine.value) return nothing();
  busy.value = true;

  if (tree.value) {
    const at = await treeAt(t);
    if (mark !== asked) return;
    busy.value = false; here.value = null;
    if (at && "s" in at) { s.value = at.s; why.value = ""; }
    else { s.value = null; why.value = at ? at.why : ""; }
    return;
  }

  // The group's own folder. Not a repository, or one git will not read -- a
  // sandboxed group is one -- and the bar is simply not there, as the branch
  // is not in the explorer either.
  if (!g) return nothing();
  const r = await window.owl.git.info(g.id);
  if (mark !== asked) return;
  busy.value = false; s.value = null; why.value = "";
  here.value = r.error === undefined && r.repo
    ? { branch: r.branch, dirty: r.dirty, nested: r.nested } : null;
}

// The agent went quiet: that is the moment its changes are worth counting.
const quiet = computed(() => {
  const st = isLocalTab(props.tab) ? props.tab.status?.state : null;
  return st === "done" || st === "error" || st === "idle";
});
// Another folder is in front of you: say nothing about it until it is read,
// rather than the last one's count under this one's name. Another tab of the
// same group is the same folder, so that one does not blink.
watch(() => [group.value?.id, tree.value?.dir].join("\u001f"),
      () => { s.value = here.value = null; why.value = ""; });
// Joined, so that the watcher compares one value and not a tuple.
watch(() => [props.tab?.id, tree.value?.dir, group.value?.id, quiet.value, ui.gitChanged].join("\u001f"),
      () => { void read(); }, { immediate: true });

const on = computed(() => mine.value && (!!s.value || !!here.value || !!why.value));
// The bar takes a line from the terminal, which only knows its size once the
// bar is really there or gone -- and that waits on git, so it is said here.
watch(on, () => Terminals.refit(), { flush: "post" });
const branch = computed(() => (tree.value ? tree.value.branch : here.value?.branch ?? ""));

// What it has done. In a worktree, the words the list of worktrees uses.
const says = computed(() => {
  if (s.value) return saysOf(s.value);
  if (why.value) return "Could not be read";
  if (here.value) return here.value.dirty ? `${many(here.value.dirty, "file")} not committed` : "No changes";
  return "";
});
const anything = computed(() => (s.value ? !s.value.missing && !s.value.clean : (here.value?.dirty ?? 0) > 0));

const title = computed(() => {
  const w = s.value;
  if (w) {
    return `In its own worktree, on ${w.branch}`
      + (w.missing ? "" : `, to go into ${w.into}`)
      + (w.busy?.length ? `  \u00b7  ${w.busy.join(", ")} is running in it` : "");
  }
  if (why.value) return why.value;
  if (!here.value) return "";
  return `In the group's folder, on ${here.value.branch}`
    + (here.value.nested ? ". That folder is inside a larger repository, so only what is under it is counted." : "");
});

// In a worktree: what it changed, and the button that merges it. Elsewhere:
// this folder's history, which opens on what is not committed.
function look() {
  const t = props.tab, g = group.value;
  if (!t) return;
  if (tree.value) return void changesOf(t);
  if (g && here.value) ui.history = { group: g.id, branch: here.value.branch };
}

function menu(e: MouseEvent) {
  const t = props.tab, g = group.value;
  if (!t) return;
  const again = { label: "Look again", icon: "rerun", action: () => { void read(); } };
  ui.menu = { x: e.clientX, y: e.clientY, items: tree.value ? [
    { label: "Changes and merge\u2026", icon: "branch", action: () => { void changesOf(t); } },
    ...(tree.value.part ? [{ label: "Folders\u2026", icon: "folder", action: () => { void foldersOf(t); } }] : []),
    { sep: true as const }, again, { sep: true as const },
    { label: "Delete worktree\u2026", icon: "branch", action: () => { void deleteTreeOf(t); } },
  ] : [
    { label: "History\u2026", icon: "branch", disabled: !here.value, action: look },
    { label: "Switch branch\u2026", icon: "branch", disabled: !g || !here.value,
      action: () => { if (g && here.value) ui.branches = { group: g.id, nested: here.value.nested }; } },
    { sep: true as const }, again,
  ] };
}
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <div v-if="on" class="gitbar" role="status" :title="title" @mousedown.prevent>
    <Icon name="branch" class="gbicon" />
    <span class="gbbranch cut">{{ branch }}</span>
    <span class="gbsays cut dim small" :class="{ gone: s?.missing }">{{ says }}</span>
    <span class="grow1" />
    <button class="runact gbact" :class="{ start: anything }"
            :title="tree ? 'What this agent changed, and the button that merges it'
                         : 'What is not committed in this folder, and its history'"
            @click="look">
      <Icon name="compare" /><span>Changes</span>
    </button>
    <button class="icon" title="More for this folder" aria-label="More for this folder" aria-haspopup="menu"
            @click="menu">
      <Icon name="dots" />
    </button>
  </div>
</template>
