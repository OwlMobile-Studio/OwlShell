<script setup lang="ts">
import { computed, ref } from "vue";
import Icon from "../../shared/Icon.vue";
import { size } from "../../shared/util.ts";
import { childrenOf, partOf, toggle } from "./folders.ts";
import type { WorktreeDir } from "../../../../types/ipc.ts";

// The folders of a repository with a checkbox for each. `was`: those that were
// left out, and only they can be brought in.
defineOptions({ inheritAttrs: false });
const props = defineProps<{ dirs: WorktreeDir[]; was?: string[]; disabled?: boolean }>();
const without = defineModel<string[]>({ required: true });
const open = ref(new Set<string>());

const rows = computed(() => {
  const out: { d: WorktreeDir; depth: number; kids: boolean }[] = [];
  const go = (of: string, depth: number) => {
    for (const d of childrenOf(props.dirs, of)) {
      out.push({ d, depth, kids: childrenOf(props.dirs, d.dir).length > 0 });
      if (open.value.has(d.dir)) go(d.dir, depth + 1);
    }
  };
  go("", 0);
  return out;
});
const fixed = (dir: string) => !!props.disabled || (!!props.was && partOf(dir, props.was) === "in");
const nameOf = (dir: string) => dir.slice(dir.lastIndexOf("/") + 1);
function unfold(dir: string) { if (!open.value.delete(dir)) open.value.add(dir); }
</script>

<template>
  <div class="wtdirs" v-bind="$attrs" role="group" aria-label="Folders in it">
    <div v-for="{ d, depth, kids } in rows" :key="d.dir" class="wtdir" :style="{ paddingLeft: `${depth * 20}px` }">
      <button v-if="kids" type="button" class="icon" :class="{ open: open.has(d.dir) }" :aria-expanded="open.has(d.dir)" :aria-label="`Folders in ${nameOf(d.dir)}`" @click="unfold(d.dir)"><Icon name="down" /></button>
      <span v-else class="nokids" />
      <label class="cb"><input type="checkbox" :checked="partOf(d.dir, without) !== 'out'" :indeterminate="partOf(d.dir, without) === 'part'" :disabled="fixed(d.dir)" @change="without = toggle(d.dir, dirs, without)"><span class="cut">{{ nameOf(d.dir) }}</span></label>
      <span class="dim small">{{ size(d.size) }}</span>
    </div>
    <p v-if="!rows.length" class="dim small">It has no folders.</p>
  </div>
  <p v-if="rows.length" class="dim small" style="margin:-6px 0 12px">Files at the top are always in it, and so are those right inside a folder that is partly in.</p>
</template>
