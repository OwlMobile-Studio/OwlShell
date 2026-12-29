<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { size } from "../../shared/util.ts";
import { LEAVE, state, ui, agentName, choiceOf, keepChoice, openAgent, sayNotes } from "../../store.ts";
import FolderChoice from "./FolderChoice.vue";
import PrepareFields from "./PrepareFields.vue";
import { sayPrepare, sizeWithout } from "./folders.ts";
import type { Agent } from "../../../../types/settings.ts";
import type { WorktreePlan } from "../../../../types/ipc.ts";

// An agent in a folder and on a branch of its own. What that takes is said
// before anything is made.
const on = computed(() => ui.worktree);
const agent = ref<Agent | null>(null);
const name = ref("");
const plan = ref<WorktreePlan | null>(null);
const error = ref("");
const busy = ref("");
const seen = ref(false);                 // the choice for this repository was read

const without = ref<string[]>([]);
const always = ref(false);
const picking = ref(false);
const copy = ref<string[]>([]);
const run = ref("");
const preparing = ref(false);
const takes = computed(() => (plan.value ? sizeWithout(plan.value.size, plan.value.dirs, without.value) : 0));
const left = computed(() => (plan.value && plan.value.free !== null ? plan.value.free - takes.value : null));

async function look() {
  const t = on.value, a = agent.value;
  if (!t || !a) return;
  name.value = agentName(a);
  plan.value = null; error.value = ""; busy.value = "Looking at the repository\u2026";
  const mine = name.value, r = await window.owl.worktree.plan(t.group.id, mine);
  if (on.value !== t || name.value !== mine) return;         // closed, or another agent
  busy.value = "";
  if (r.error !== undefined) { error.value = r.error; return; }
  // Folders that are no longer in the repository are forgotten here.
  if (!seen.value) {
    const c = choiceOf(r.repo), there = new Set(r.dirs.map(d => d.dir));
    without.value = c.without.filter(d => there.has(d)); always.value = c.on; copy.value = c.copy; run.value = c.run; seen.value = true;
  }
  plan.value = r;
}
watch(on, t => { agent.value = t ? t.agent ?? state.prefs.agents[0] ?? null : null; busy.value = ""; seen.value = picking.value = preparing.value = false; if (t) look(); }, { immediate: true });

async function open() {
  const t = on.value, g = t?.group, a = agent.value;
  if (!g || !a || !plan.value || busy.value) return;
  error.value = ""; busy.value = "Making it\u2026";
  const r = await window.owl.worktree.add(g.id, name.value, [...without.value], [...copy.value]);
  busy.value = "";
  if (r.error !== undefined) { error.value = r.error; return; }
  keepChoice(plan.value.repo, { on: always.value, without: without.value, copy: copy.value, run: run.value });
  if (on.value === t) close();
  await openAgent(g, a, { name: name.value, ...r, first: run.value });
  sayNotes(r.notes);
}
const close = () => { if (busy.value !== "Making it\u2026") ui.worktree = null; };
</script>

<template>
  <BaseDialog id="worktreedlg" label="Open an agent in its own worktree" :open="!!on" @close="close">
    <form v-if="on" method="dialog" @submit.prevent="open">
      <div class="dhead"><h2>Open in its own worktree</h2></div>
      <div class="dbody">
        <p class="dim small" style="margin:0 0 12px">A copy of the project on a branch of its own, so what this agent writes stays apart from your folder and from other agents.</p>
        <div class="segmented" role="group" aria-label="Agent">
          <button v-for="a in state.prefs.agents" :key="a.name + a.command" type="button" class="seg withicon" :class="{ on: agent === a }"
                  :aria-pressed="agent === a" :disabled="!!busy && !!plan" @click="agent = a; look()"><Icon :name="`agent-${a.kind}`" />{{ a.name }}</button>
        </div>
        <dl v-if="plan" class="wtfacts">
          <dt>Branch</dt><dd class="mono">{{ plan.branch }}</dd>
          <dt>Folder</dt><dd class="mono">{{ plan.dir }}</dd>
          <dt>Begins at</dt><dd>{{ plan.from }}<span class="dim">, {{ plan.subject }}</span></dd>
          <dt>Takes</dt><dd>{{ size(takes) }}<span v-if="plan.free !== null" class="dim">, and {{ size(plan.free) }} is free</span></dd>
          <dt>Folders</dt><dd>{{ without.length ? `Without ${without.join(", ")}` : "All" }} <button type="button" class="wtchange" :aria-expanded="picking" @click="picking = !picking">{{ picking ? "Done" : "Change" }}</button></dd>
          <dt>Prepare</dt><dd>{{ sayPrepare({ copy, run }) }} <button type="button" class="wtchange" :aria-expanded="preparing" @click="preparing = !preparing">{{ preparing ? "Done" : "Change" }}</button></dd>
        </dl>
        <FolderChoice v-if="plan && picking" v-model="without" :dirs="plan.dirs" :disabled="!!busy" />
        <PrepareFields v-if="plan && preparing" v-model:copy="copy" v-model:run="run" :disabled="!!busy" />
        <p v-if="plan && without.length" class="dim small">A build or a test that needs a folder you left out fails there. You can bring one in later, from the tab's menu.</p>
        <p v-if="left !== null && left < 0" class="brerr" role="alert">There is not enough space for it.</p>
        <p v-else-if="left !== null && left < LEAVE" class="brerr" role="alert">Only {{ size(left) }} would be left. What is built in it takes more.</p>
        <p v-if="plan?.dirty" class="dim small">{{ plan.dirty === 1 ? "1 file in your folder is" : `${plan.dirty} files in your folder are` }} not committed, and will not be in it.</p>
        <p v-if="plan" class="dim small">Files that git ignores, such as .env and node_modules, are not in it either{{ copy.length || run ? ", but for what Prepare brings" : "" }}.</p>
        <label v-if="plan" class="cb"><input type="checkbox" v-model="always" :disabled="!!busy"><span>Always for this repository<br><span class="dim small">Then agents open in one without asking. You can change this in the group's settings.</span></span></label>
        <p v-if="error" class="brerr" role="alert">{{ error }}</p>
        <p v-if="busy" class="dim small" role="status">{{ busy }}</p>
        <div class="acts">
          <button type="button" class="plain" :disabled="!!busy && !!plan" @click="close">Cancel</button>
          <button class="solid" :disabled="!plan || !!busy || (left !== null && left < 0)">Open</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
