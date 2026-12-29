<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import DiffView from "../git/DiffView.vue";
import { state, ui, deleteTree, savePrefs } from "../../store.ts";
import type { WorktreeChanges } from "../../../../types/ipc.ts";

// What an agent changed in its worktree, a file at a time, and the button that
// merges it. Main looks again before it merges.
const on = computed(() => ui.treeMerge);
const c = ref<WorktreeChanges | null>(null);
const file = ref("");
const text = ref("");
const error = ref("");
const busy = ref("");
const merged = ref(false);
const s = computed(() => c.value?.state ?? null);
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const ready = computed(() => !!c.value && !!s.value && !c.value.blocked && !c.value.merging && !s.value.fileCount && s.value.commitCount > 0 && !s.value.same);
const clash = computed(() => new Set(c.value?.conflicts || []));

async function read() {
  const t = on.value;
  if (!t) return;
  const r = await window.owl.worktree.changes(t.group.id, t.dir);
  if (on.value !== t) return;
  if (r.error !== undefined) { error.value = r.error; c.value = null; return; }
  c.value = r;
  const first = r.files.find(f => f.file === file.value) ?? r.files.find(f => clash.value.has(f.file)) ?? r.files[0];
  if (first) await pick(first.file); else { file.value = text.value = ""; }
}
async function pick(name: string) {
  const t = on.value;
  if (!t) return;
  file.value = name;
  const r = await window.owl.worktree.diff(t.group.id, t.dir, name);
  if (on.value !== t || file.value !== name) return;
  text.value = r.error === undefined ? r.text : "";
  if (r.error !== undefined) error.value = r.error;
}
watch(on, async t => {
  c.value = null; file.value = text.value = error.value = busy.value = ""; merged.value = false;
  if (t) await read();
}, { immediate: true });

async function merge() {
  const t = on.value;
  if (!t || !c.value || !ready.value || busy.value) return;
  busy.value = "Merging\u2026"; error.value = "";
  const r = await window.owl.worktree.merge(t.group.id, t.dir, c.value.seen);
  busy.value = "";
  ui.gitChanged = (ui.gitChanged || 0) + 1;     // the explorer reads it again
  if (on.value !== t) return;
  if (r.error !== undefined) error.value = r.error; else merged.value = !r.conflicts;
  await read();
}
async function back() {
  const t = on.value;
  if (!t || busy.value || !confirm(`Take the merge of ${t.branch} back?\n\nYour folder is then as it was before. What you did to solve the conflicts is lost.`)) return;
  busy.value = "Taking it back\u2026"; error.value = "";
  const r = await window.owl.worktree.takeBack(t.group.id, t.dir);
  busy.value = "";
  ui.gitChanged = (ui.gitChanged || 0) + 1;
  if (on.value !== t) return;
  if (r.error !== undefined) error.value = r.error;
  await read();
}
async function drop() {
  const t = on.value;
  if (!t || busy.value) return;
  const now = await window.owl.worktree.state(t.group.id, t.dir);
  if (now.error !== undefined) { error.value = now.error; return; }
  ui.treeMerge = null;
  await deleteTree(t.group, now);
}
const splitView = computed(() => state.prefs.diffSplit !== false);
const setSplit = (yes: boolean) => savePrefs({ diffSplit: yes });
const close = () => { if (!busy.value) ui.treeMerge = null; };
</script>

<template>
  <BaseDialog id="treemerge" label="Changes in the worktree" :open="!!on" @close="close">
    <form method="dialog" @submit.prevent>
      <div class="dhead">
        <h2 class="cut">Changes in {{ on?.branch }}</h2>
        <span v-if="s" class="pill">into {{ s.into }}</span>
        <span class="grow1" />
        <div class="segmented" role="group" aria-label="How to show the diff">
          <button type="button" class="seg" :class="{ on: splitView }" :aria-pressed="splitView" @click="setSplit(true)">Side by side</button>
          <button type="button" class="seg" :class="{ on: !splitView }" :aria-pressed="!splitView" @click="setSplit(false)">Unified</button>
        </div>
      </div>
      <div class="dbody gitbody">
        <div class="gitside">
          <button v-for="f in c?.files || []" :key="f.file" type="button" class="gitc" :class="{ on: file === f.file }" :title="f.file" @click="pick(f.file)">
            <span class="cut">{{ f.file }}</span>
            <span class="dim small">{{ f.code === "A" ? "New" : f.code === "D" ? "Deleted" : "Changed" }}<template v-if="f.loose">, not committed</template><b v-if="clash.has(f.file)" class="wtclash">, conflict</b></span>
          </button>
          <p v-if="c && c.fileCount > c.files.length" class="dim small pad">And {{ c.fileCount - c.files.length }} more.</p>
        </div>
        <div class="gitmain">
          <p v-if="!c && !error" class="msg dim">Looking&hellip;</p>
          <p v-else-if="merged" class="msg">Merged into {{ s?.into }}.</p>
          <p v-else-if="c && !c.files.length" class="msg dim">Nothing that {{ s?.into }} does not have.</p>
          <DiffView v-else-if="text.trim()" :text="text" :side="splitView" />
        </div>
      </div>
      <div v-if="c && s" class="wtsays small" role="status">
        <p v-if="c.blocked">{{ c.blocked }}</p>
        <template v-if="c.merging">
          <p v-if="clash.size"><b>The merge stopped at {{ many(clash.size, "conflict") }}.</b> Solve {{ clash.size === 1 ? "it" : "them" }} in your folder and commit, or take the merge back: {{ [...clash].join(", ") }}</p>
          <p v-else>The conflicts are solved. Commit in your folder to finish the merge.</p>
        </template>
        <p v-else-if="s.fileCount">{{ many(s.fileCount, "file") }} not committed, which would not come along. Ask the agent to commit first.</p>
        <p v-else-if="s.same">{{ s.into }} has all of it already, as other commits.</p>
        <template v-else-if="s.commitCount">
          <p>{{ many(s.commitCount, "commit") }}: {{ s.commits.slice(0, 3).map(x => x.subject).join(", ") }}{{ s.commitCount > 3 ? "\u2026" : "" }}</p>
          <p v-if="clash.size"><b>{{ many(clash.size, "file") }} would conflict:</b> {{ [...clash].join(", ") }}. You can also ask the agent to merge {{ s.into }} into its branch and solve that there.</p>
        </template>
        <p v-if="c.other">The worktree is on {{ c.other }} now, and what is there is not shown or merged here.</p>
      </div>
      <p v-if="error" class="brerr" style="margin:0 20px 10px;white-space:pre-wrap" role="alert">{{ error }}</p>
      <p v-if="busy" class="dim small" style="margin:0 20px 10px" role="status">{{ busy }}</p>
      <div class="acts">
        <button v-if="c?.merging" type="button" class="danger" :disabled="!!busy" @click="back">Take the merge back</button>
        <span class="grow1" />
        <button type="button" class="plain" :disabled="!!busy" @click="close">Close</button>
        <button v-if="merged" type="button" class="solid" :disabled="!!busy" @click="drop">Delete worktree</button>
        <button v-else-if="!c?.merging" type="button" class="solid" :disabled="!ready || !!busy" @click="merge">{{ clash.size ? "Merge with conflicts" : "Merge" }}</button>
      </div>
    </form>
  </BaseDialog>
</template>
