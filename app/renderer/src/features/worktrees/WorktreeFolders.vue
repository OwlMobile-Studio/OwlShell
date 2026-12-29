<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import FolderChoice from "./FolderChoice.vue";
import { size } from "../../shared/util.ts";
import { ui } from "../../store.ts";
import { sizeWithout } from "./folders.ts";
import type { WorktreeDir } from "../../../../types/ipc.ts";

// Folders that were left out of a worktree, brought in later.
const on = computed(() => ui.treeFolders);
const has = ref<{ dirs: WorktreeDir[]; without: string[]; free: number | null } | null>(null);
const without = ref<string[]>([]);
const error = ref("");
const busy = ref("");
const more = computed(() => (has.value ? sizeWithout(0, has.value.dirs, without.value) - sizeWithout(0, has.value.dirs, has.value.without) : 0));
const tight = computed(() => !!has.value && has.value.free !== null && more.value > has.value.free);

watch(on, async t => {
  has.value = null; error.value = busy.value = "";
  if (!t) return;
  const r = await window.owl.worktree.folders(t.group.id, t.dir);
  if (on.value !== t) return;
  if (r.error !== undefined) error.value = r.error; else { has.value = r; without.value = r.without; }
});
async function bring() {
  const t = on.value;
  if (!t || busy.value || !more.value) return;
  busy.value = "Bringing them in\u2026"; error.value = "";
  const r = await window.owl.worktree.bring(t.group.id, t.dir, [...without.value]);
  busy.value = "";
  if (r.error !== undefined) error.value = r.error; else if (on.value === t) ui.treeFolders = null;
}
const close = () => { if (!busy.value) ui.treeFolders = null; };
</script>

<template>
  <BaseDialog id="treefolders" label="Folders in the worktree" :open="!!on" @close="close">
    <form v-if="on" method="dialog" @submit.prevent="bring">
      <div class="dhead"><h2>Folders in {{ on.branch }}</h2></div>
      <div class="dbody">
        <p class="dim small" style="margin:0 0 12px">Tick one to bring it in. What is in already stays.</p>
        <FolderChoice v-if="has" v-model="without" :dirs="has.dirs" :was="has.without" :disabled="!!busy" />
        <p v-if="more" class="dim small">Takes {{ size(more) }} more<template v-if="has?.free != null">, and {{ size(has.free) }} is free</template>.</p>
        <p v-if="tight" class="brerr" role="alert">There is not enough space for it.</p>
        <p v-if="error" class="brerr" role="alert">{{ error }}</p>
        <p v-if="busy || (!has && !error)" class="dim small" role="status">{{ busy || "Looking\u2026" }}</p>
        <div class="acts">
          <button type="button" class="plain" :disabled="!!busy" @click="close">Cancel</button>
          <button class="solid" :disabled="!more || tight || !!busy">Bring in</button>
        </div>
      </div>
    </form>
  </BaseDialog>
  <BaseDialog id="treemaking" label="Making a worktree" :open="!!ui.treeMaking" @close="ui.treeMaking = null">
    <div class="dbody" style="padding-top:20px" role="status">Making {{ ui.treeMaking }}&hellip;</div>
  </BaseDialog>
</template>
