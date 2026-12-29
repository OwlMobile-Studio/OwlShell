<script setup lang="ts">
import { ref } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import { highlightLines } from "../../shared/hl.ts";
import { handlerOf } from "../../shared/drag.ts";
import type { Offer } from "../../store.ts";
import type { SqlEngine } from "../../../../types/settings.ts";

// SQL, or with `script` a command of MongoDB, with the edge below it to drag. Ctrl+Enter runs what is selected, or
// everything.
defineOptions({ inheritAttrs: false });
const text = defineModel<string>({ required: true });
const props = defineProps<{ engine: SqlEngine; script?: boolean; height: number; suggest?: (sql: string, at: number, asked: boolean) => Offer }>();
const emit = defineEmits<{ run: [sql: string]; height: [px: number] }>();
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
const paint = (t: string) => highlightLines(t.split("\n"), props.script ? "javascript" : props.engine === "postgres" ? "pgsql" : "sql").join("\n");
const run = () => emit("run", editor.value?.selected().trim() || text.value);
defineExpose({ focus: () => editor.value?.focus(), run, pick: () => editor.value?.selected().trim() || text.value, mark: (at: number) => editor.value?.mark(at), has: () => !!editor.value?.has() });

let from = 0, start = 0;
const drag = (e: PointerEvent) => emit("height", start + e.clientY - from);
function grab(e: PointerEvent) {
  const edge = handlerOf(e);
  from = e.clientY; start = props.height;
  edge.setPointerCapture(e.pointerId);
  edge.addEventListener("pointermove", drag);
  edge.addEventListener("pointerup", () => edge.removeEventListener("pointermove", drag), { once: true });
}
const key = (e: KeyboardEvent) => {
  const by = e.key === "ArrowUp" ? -20 : e.key === "ArrowDown" ? 20 : 0;
  if (by) { e.preventDefault(); emit("height", props.height + by); }
};
</script>

<template>
  <div class="sqled" v-bind="$attrs" :style="{ height: height + 'px' }">
    <CodeEditor ref="editor" v-model="text" label="SQL" numbers :paint="paint" :suggest="suggest" @keydown.ctrl.enter.prevent="run" />
  </div>
  <div class="sqledge" role="separator" aria-orientation="horizontal" aria-label="Height of the SQL" tabindex="0" @pointerdown.prevent="grab" @keydown="key" />
</template>
