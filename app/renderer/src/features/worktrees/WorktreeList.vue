<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { size } from "../../shared/util.ts";
import { ui, deleteTree, removeTree } from "../../store.ts";
import type { WorktreeRow } from "../../../../types/ipc.ts";

// Every worktree of a repository, with what it takes. Only those that OwlShell
// made can be deleted here.
const on = computed(() => ui.worktrees);
const rows = ref<WorktreeRow[] | null>(null);
const sizes = reactive<Record<string, number>>({});
const error = ref("");
const busy = ref(false);

async function read() {
  const g = on.value;
  if (!g) return;
  const r = await window.owl.worktree.list(g.id);
  if (on.value !== g) return;
  if (r.error !== undefined) { error.value = r.error; return; }
  rows.value = r.rows;
  for (const { dir, state } of r.rows) {
    if (!state || state.missing || on.value !== g) continue;
    const s = await window.owl.worktree.size(g.id, dir);
    if (s.error === undefined) sizes[dir] = s.size;
  }
}
watch(on, () => { rows.value = null; error.value = ""; busy.value = false; for (const d of Object.keys(sizes)) delete sizes[d]; void read(); });
// One was deleted, or left, after being asked about.
watch(() => ui.treeGone || ui.treeMerge, now => { if (!now && on.value) void read(); });

const free = computed(() => (rows.value || []).filter(r => r.state?.clean && !r.state.busy?.length));
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
function says(r: WorktreeRow): string {
  const s = r.state;
  if (r.error) return r.error;
  if (!s) return "Not made by OwlShell";
  const parts = [
    s.busy?.length ? `${s.busy.join(", ")} is running` : "",
    s.missing ? "Its folder is gone" : "",
    s.fileCount ? `${many(s.fileCount, "file")} not committed` : "",
    s.commitCount ? (s.same ? `In ${s.into} already` : `${many(s.commitCount, "commit")} not in ${s.into}`) : "",
    s.loose ? `${many(s.loose, "commit")} on no branch` : "",
  ].filter(Boolean);
  return parts.join(", ") || `Nothing that ${s.into} does not have`;
}
async function one(r: WorktreeRow) {
  if (!on.value || !r.state || busy.value) return;
  busy.value = true;
  try { await deleteTree(on.value, r.state); } finally { busy.value = false; }
  if (!ui.treeGone) await read();
}
function look(r: WorktreeRow) {
  if (on.value && r.state) ui.treeMerge = { group: on.value, dir: r.dir, branch: r.state.branch };
}
async function all() {
  const g = on.value;
  if (!g || busy.value) return;
  busy.value = true; error.value = "";
  for (const r of free.value) { const wrong = await removeTree(g, r.state!, "clean"); if (wrong) { error.value = `${r.branch}: ${wrong}`; break; } }
  busy.value = false;
  await read();
}
const close = () => { ui.worktrees = null; };
</script>

<template>
  <BaseDialog id="treelist" label="Worktrees" :open="!!on" @close="close">
    <div class="dhead"><h2>Worktrees</h2></div>
    <div class="dbody">
      <p v-if="!rows && !error" class="dim small" role="status">Looking&hellip;</p>
      <p v-if="rows && !rows.length" class="dim">This repository has none.</p>
      <div v-for="r in rows || []" :key="r.dir" class="wtrow">
        <div class="grow1">
          <div class="cut"><span class="mono">{{ r.branch || "no branch" }}</span> <span v-if="sizes[r.dir] !== undefined" class="dim small">{{ size(sizes[r.dir]) }}</span></div>
          <div class="dim small">{{ says(r) }}</div>
          <div class="dim small cut" :title="r.dir">{{ r.dir }}</div>
        </div>
        <button v-if="r.state && (r.state.commitCount || r.state.fileCount)" type="button" class="plain" :disabled="busy" :aria-label="`Changes in ${r.branch}`" @click="look(r)">Changes&hellip;</button>
        <button v-if="r.state" type="button" class="plain" :disabled="busy || !!r.state.busy?.length" :aria-label="`Delete ${r.branch}`" @click="one(r)">Delete{{ r.state.clean ? "" : "\u2026" }}</button>
      </div>
      <p v-if="error" class="brerr" role="alert">{{ error }}</p>
      <div class="acts">
        <button v-if="free.length > 1" type="button" class="plain" :disabled="busy" title="Those with nothing that would be lost" @click="all">Delete {{ free.length }} with nothing to lose</button>
        <button type="button" class="solid" @click="close">Close</button>
      </div>
    </div>
  </BaseDialog>
</template>
