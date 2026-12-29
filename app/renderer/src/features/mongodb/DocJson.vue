<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import { keepJson, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";

// A document as text, for what has no editor of its own, and for a new one.
const paint = (t: string) => highlightLines(t.split("\n"), "javascript").join("\n");
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
watch(() => ui.docJson && ui.docJson.key, async k => { if (k !== null || ui.docJson) { await nextTick(); await nextTick(); editor.value?.focus(); } });
</script>

<template>
  <BaseDialog id="docjson" keep :label="ui.docJson?.title || 'Document'" :open="!!ui.docJson" @close="ui.docJson = null">
    <form v-if="ui.docJson" method="dialog" @submit.prevent="keepJson">
      <div class="dhead"><h2>{{ ui.docJson.title }}</h2></div>
      <div class="dbody">
        <div class="docjson"><CodeEditor ref="editor" v-model="ui.docJson.text" label="Document" numbers pairs :paint="paint" @keydown.ctrl.enter.prevent="keepJson" /></div>
        <p class="small dim saysum">Types are kept: write <code>NumberLong("5")</code>, <code>ISODate("2026-12-24")</code> or <code>ObjectId("…")</code>.
          {{ ui.docJson.key === null ? "Without an _id, it gets a new one." : "The _id cannot change." }} Nothing is written until you click Save in the tab.</p>
        <div v-if="ui.docJson.bad" class="dbbad saysum" role="alert">{{ ui.docJson.bad }}</div>
        <div class="acts">
          <button type="button" class="plain" @click="ui.docJson = null">Cancel</button>
          <button class="solid" :disabled="ui.docJson.busy">{{ ui.docJson.key === null ? "Add document" : "Keep changes" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
