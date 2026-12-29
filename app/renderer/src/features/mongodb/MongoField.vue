<script setup lang="ts">
import { computed, ref } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import { highlightLines } from "../../shared/hl.ts";
import type { Offer } from "../../store.ts";

// A filter, a sort or fields: the editor on one line. It grows when what is in it
// has more, as what you paste can have. Enter runs it, and Shift+Enter begins a line.
const text = defineModel<string>({ required: true });
defineProps<{ label: string; hint: string; bad: boolean; suggest: (text: string, at: number, asked: boolean) => Offer }>();
const emit = defineEmits<{ run: [] }>();
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
const lines = computed(() => Math.min(10, text.value.split("\n").length));
const paint = (t: string) => highlightLines(t.split("\n"), "javascript").join("\n");
const enter = (e: KeyboardEvent) => { if (e.shiftKey || e.isComposing) return; e.preventDefault(); emit("run"); };
defineExpose({ mark: (at: number) => editor.value?.mark(at), has: () => !!editor.value?.has() });
</script>

<template>
  <div class="field askbox" :class="{ bad }" :style="{ height: `${lines * 20 + 10}px` }" @keydown.enter="enter">
    <CodeEditor ref="editor" v-model="text" :label="label" :hint="hint" :paint="paint" :suggest="suggest" pairs />
  </div>
</template>
