<script setup lang="ts">
import { computed, ref } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { databaseOf, fullName, stopDocs, sqlDocs, ui, writeSteps } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { hostName } from "../database/databases.ts";

// Steps that write: what is replaced is named before anything runs.
const w = computed(() => ui.writing);
const t = computed(() => w.value?.target || null);
const where = computed(() => (!t.value ? "" : t.value.database === w.value!.tab.database ? t.value.collection : `${t.value.database}.${t.value.collection}`));
const many = computed(() => (t.value?.count == null ? "What is" : `The ~${t.value.count.toLocaleString()} ${t.value.count === 1 ? "document" : "documents"}`));
const MATCHED: Record<string, string> = { merge: "One with the same key gets the new fields, and keeps its others.", replace: "One with the same key is replaced.", keepExisting: "One with the same key stays as it is.", fail: "It ends at the first with the same key. What was written before that stays.", steps: "One with the same key is changed by the steps in whenMatched." };
const coloured = computed(() => (t.value ? highlightLines(t.value.command.split("\n"), "javascript").join("\n") : ""));
const n = ref(0);
function close() { if (w.value?.busy && t.value) n.value++; else ui.writing = null; }
</script>

<template>
  <BaseDialog :key="n" id="writesteps" keep label="Write to a collection" :open="!!w" @close="close">
    <form v-if="w" method="dialog" @submit.prevent="writeSteps">
      <div class="dhead"><h2>{{ t ? `Write the result to ${where}?` : "Write the result" }}</h2></div>
      <div class="dbody">
        <template v-if="t && !w.over">
          <p v-if="!t.there" class="saysum">This makes the collection <b>{{ where }}</b>. It runs on <b>{{ fullName(w.group) }}</b> ({{ hostName(databaseOf(w.group)) }}).</p>
          <p v-else-if="t.how === 'replace'" class="dbbad saysum">{{ many }} in <b>{{ where }}</b> {{ t.count === 1 ? "is" : t.count == null ? "is" : "are" }} replaced. This cannot be undone. It runs on <b>{{ fullName(w.group) }}</b> ({{ hostName(databaseOf(w.group)) }}).</p>
          <p v-else class="dbbad saysum">This writes into <b>{{ where }}</b>, which is there already. {{ MATCHED[t.matched] || "" }} This cannot be undone. It runs on <b>{{ fullName(w.group) }}</b> ({{ hostName(databaseOf(w.group)) }}).</p>
        </template>
        <div v-if="w.bad" class="dbbad saysum" role="alert">{{ w.bad.error }}<pre v-if="w.bad.detail">{{ w.bad.detail }}</pre></div>
        <pre v-if="t && !w.over" class="savesql" v-html="coloured"></pre>
        <p v-else-if="w.busy" class="dim" role="status">Reading&hellip;</p>
        <div class="acts">
          <button v-if="w.busy && t" type="button" class="plain withicon" @click="stopDocs(w.group, sqlDocs(w.tab))"><Icon name="stop" />Stop</button>
          <button v-else type="button" class="plain" autofocus @click="close">{{ w.over || !t ? "Close" : "Cancel" }}</button>
          <button v-if="t && !w.over" class="solid" :disabled="w.busy">{{ w.busy ? "Writing\u2026" : t.there && t.how === "replace" ? "Run and replace" : "Run and write" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
