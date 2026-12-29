<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { ui, removeTree } from "../../store.ts";

// A worktree with something in it that nothing else has. All of it is shown
// before there is a button that deletes it.
const on = computed(() => ui.treeGone);
const s = computed(() => on.value?.state ?? null);
const error = ref("");
const busy = ref(false);
watch(on, () => { error.value = ""; busy.value = false; });

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const lost = computed(() => !!s.value && (s.value.fileCount > 0 || s.value.loose > 0 || (s.value.commitCount > 0 && !s.value.same)));

async function go(how: "keep" | "all") {
  const t = on.value;
  if (!t || busy.value) return;
  busy.value = true; error.value = "";
  const wrong = await removeTree(t.group, t.state, how);
  busy.value = false;
  if (!wrong) { if (ui.treeGone === t) ui.treeGone = null; return; }
  error.value = wrong;
  // It is asked about again as it is now.
  const now = await window.owl.worktree.state(t.group.id, t.state.dir);
  if (now.error === undefined && ui.treeGone === t && now.seen !== t.state.seen) { ui.treeGone = { group: t.group, state: now }; setTimeout(() => { error.value = wrong; }); }
}
function look() {
  const t = on.value;
  if (!t || busy.value) return;
  ui.treeGone = null;
  ui.treeMerge = { group: t.group, dir: t.state.dir, branch: t.state.branch };
}
const close = () => { if (!busy.value) ui.treeGone = null; };
</script>

<template>
  <BaseDialog id="treegone" label="Delete worktree" :open="!!on" @close="close">
    <form v-if="s" method="dialog" @submit.prevent>
      <div class="dhead"><h2>Delete {{ s.branch }}?</h2></div>
      <div class="dbody">
        <p class="dim small mono" style="margin:0 0 12px;overflow-wrap:anywhere">{{ s.dir }}</p>
        <template v-if="s.fileCount">
          <p><b>{{ many(s.fileCount, "file") }} not committed.</b> Git cannot bring {{ s.fileCount === 1 ? "it" : "them" }} back.</p>
          <ul class="wtlist mono"><li v-for="f in s.files" :key="f">{{ f }}</li><li v-if="s.fileCount > s.files.length" class="dim">and {{ s.fileCount - s.files.length }} more</li></ul>
        </template>
        <template v-if="s.commitCount">
          <p v-if="s.same">{{ s.into }} has everything in its {{ many(s.commitCount, "commit") }} already, as other commits.</p>
          <p v-else><b>{{ many(s.commitCount, "commit") }} not in {{ s.into }}.</b></p>
          <ul v-if="!s.same" class="wtlist"><li v-for="c in s.commits" :key="c.short"><span class="mono dim">{{ c.short }}</span> {{ c.subject }} <span class="dim small">{{ c.when }}</span></li><li v-if="s.commitCount > s.commits.length" class="dim">and {{ s.commitCount - s.commits.length }} more</li></ul>
        </template>
        <p v-if="s.loose"><b>{{ many(s.loose, "commit") }} on no branch.</b> Nothing else holds {{ s.loose === 1 ? "it" : "them" }}, as in the middle of a rebase.</p>
        <template v-if="s.ignoredCount">
          <p>{{ many(s.ignoredCount, "file") }} that git ignores {{ s.ignoredCount === 1 ? "is" : "are" }} deleted too.</p>
          <ul class="wtlist mono"><li v-for="f in s.ignored" :key="f">{{ f }}</li><li v-if="s.ignoredCount > s.ignored.length" class="dim">and {{ s.ignoredCount - s.ignored.length }} more</li></ul>
        </template>
        <p v-if="error" class="brerr" role="alert">{{ error }}</p>
        <p v-if="busy" class="dim small" role="status">Deleting&hellip;</p>
        <div class="acts">
          <button type="button" class="plain" :class="{ danger: lost }" :disabled="busy" @click="go('all')">{{ lost ? "Delete anyway" : "Delete" }}</button>
          <button v-if="s.commitCount && !s.same" type="button" class="plain" :disabled="busy" @click="look">Merge&hellip;</button>
          <button type="button" class="plain" autofocus :disabled="busy" @click="close">Cancel</button>
          <button v-if="s.commitCount && !s.same && !s.loose" type="button" class="solid" :disabled="busy" :title="`The folder goes, and ${s.branch} stays`" @click="go('keep')">Keep the branch{{ s.fileCount ? " only" : "" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
