<script setup lang="ts">
import { nextTick, onMounted, ref } from "vue";
import { TYPES, rawText, typeName } from "./docs.ts";
import type { DocNode } from "../../../../types/db.ts";

// One value while it is changed. What it is matters here as much as what it says, so
// the type stands beside it. Enter and leaving keep it, Escape does not.
const props = defineProps<{ node: DocNode; label: string; bad: string }>();
const emit = defineEmits<{ set: [type: string, text: string]; cancel: [] }>();
const type = ref(props.node.t), text = ref(rawText(props.node)), box = ref<HTMLElement | null>(null);
const input = () => box.value?.querySelector<HTMLElement>("textarea, input, select.v");
const begin = { type: type.value, text: text.value };
let over = false, tried = "";
onMounted(() => { const i = input() || box.value?.querySelector<HTMLElement>("select"); i?.focus(); if (i instanceof HTMLInputElement || i instanceof HTMLTextAreaElement) i.select(); });
function end(keep: boolean) {
  if (over) return;
  const now = JSON.stringify([type.value, text.value]);
  if (!keep || (type.value === begin.type && text.value === begin.text)) { over = true; emit("cancel"); return; }
  if (tried === now && props.bad) return;            // it was said already what is wrong with it
  tried = now;
  emit("set", type.value, text.value);
}
async function other() {
  if (type.value === "bool" && !/^(true|false)$/.test(text.value)) text.value = "false";
  await nextTick();
  input()?.focus();
}
const key = (e: KeyboardEvent) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
  else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); end(true); }
};
const out = (e: FocusEvent) => { if (!box.value?.contains(e.relatedTarget as Node | null)) end(true); };
</script>

<template>
  <span ref="box" class="docedit" @keydown="key" @focusout="out">
    <select v-model="type" class="field" :aria-label="`Type of ${label}`" @change="other"><option v-for="t in TYPES" :key="t" :value="t">{{ typeName(t) }}</option></select>
    <select v-if="type === 'bool'" v-model="text" class="field v" :aria-label="label"><option>true</option><option>false</option></select>
    <textarea v-else-if="type === 'string'" v-model="text" class="field mono" :rows="Math.min(8, text.split('\n').length)" :aria-label="label" title="Shift+Enter begins a new line" spellcheck="false" />
    <input v-else-if="type !== 'null'" v-model="text" class="field mono" :aria-label="label" :placeholder="type === 'date' ? '2026-12-24T09:00:00Z' : ''" autocomplete="off" spellcheck="false">
    <span v-if="bad" class="docbad small" role="alert">{{ bad }}</span>
  </span>
</template>
