<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import DocFields from "./DocFields.vue";
import DocIndexes from "./DocIndexes.vue";
import DocRules from "./DocRules.vue";
import AgentButton from "../database/AgentButton.vue";
import PaneAgent from "../database/PaneAgent.vue";
import DocResults from "./DocResults.vue";
import Icon from "../../shared/Icon.vue";
import MongoField from "./MongoField.vue";
import { databaseOf, docViewOf, findDocs, kindIn, ruleOpen, loadDocuments, openSteps, suggestDocs } from "../../store.ts";
import type { DocTab, LocalGroup } from "../../../../types/state.ts";

// A collection: what you ask of it, and its documents or its fields.
const props = defineProps<{ group: LocalGroup; tab: DocTab }>();
const view = computed(() => docViewOf(props.tab));
const link = computed(() => databaseOf(props.group)?.link || null);
const kind = computed(() => kindIn(props.group, props.tab.database, props.tab.collection));
const live = computed(() => !!link.value?.open);
watch(() => (link.value?.open ? link.value.since : null), since => { if (since !== null && view.value?.since !== since) loadDocuments(props.group, props.tab); }, { immediate: true });

const PARTS = [["filter", "Filter", "{ price: { $gt: 50 } }"], ["fields", "Fields", "{ name: 1 }"], ["sort", "Sort", "{ price: -1 }"]] as const;
const inputs = ref<InstanceType<typeof MongoField>[]>([]);
const changed = computed(() => PARTS.some(([p]) => props.tab.draft[p] !== props.tab[p]));
const results = ref<InstanceType<typeof DocResults> | null>(null);
const run = () => { if (live.value) findDocs(props.group, props.tab); };
const clear = () => findDocs(props.group, props.tab, { filter: "", fields: "", sort: "" });
// A mistake: to the sign it is about, if you are still there.
const typed = computed(() => view.value?.error?.typed || null);
watch(typed, async t => {
  await nextTick();
  const i = PARTS.findIndex(([p]) => p === t?.part), el = inputs.value[i];
  if (t && el && inputs.value.some(x => x.has())) el.mark(t.at);
});
</script>

<template>
  <div class="qsplit">
  <div class="dbtable docpane" @keydown.ctrl.s.prevent="results?.save()">
    <div class="dbtools docside">
      <div class="segmented" role="group" aria-label="What to show of it">
        <button class="seg" :class="{ on: tab.side === 'docs' }" :aria-pressed="tab.side === 'docs'" @click="tab.side = 'docs'">Documents</button>
        <button class="seg" :class="{ on: tab.side === 'fields' }" :aria-pressed="tab.side === 'fields'" @click="tab.side = 'fields'">Fields</button>
        <button v-if="kind !== 'view'" class="seg" :class="{ on: tab.side === 'indexes' }" :aria-pressed="tab.side === 'indexes'" @click="tab.side = 'indexes'">Indexes</button>
        <button v-if="kind !== 'view' && kind !== 'timeseries'" class="seg" :class="{ on: tab.side === 'rules' }" :aria-pressed="tab.side === 'rules'" @click="tab.side = 'rules'">Rules<span v-if="ruleOpen(tab.id)" class="unsaved" title="Not saved">&bull;</span></button>
      </div>
      <span class="grow1" />
      <button class="plain" title="Work something out of these documents, step by step" @click="openSteps(group, tab.database, tab.collection, tab.filter.trim() ? [{ op: '$match', text: tab.filter.trim() }] : [])">Aggregate</button>
      <AgentButton :group="group" :tab="tab" :live="live" what="the filter" />
    </div>
    <DocFields v-if="tab.side === 'fields'" :group="group" :tab="tab" />
    <DocIndexes v-else-if="tab.side === 'indexes'" :group="group" :tab="tab" />
    <DocRules v-else-if="tab.side === 'rules'" :group="group" :tab="tab" />
    <template v-else>
    <form class="docask" @submit.prevent="run">
      <div v-for="([p, title, eg]) in PARTS" :key="p" class="askpart" :class="p"><span aria-hidden="true">{{ title }}</span>
        <MongoField ref="inputs" v-model="tab.draft[p]" :label="title" :hint="eg" :bad="typed?.part === p" :suggest="(text, at, asked) => suggestDocs(tab, p, text, at, asked)" @run="run" />
      </div>
      <button class="solid withicon" :disabled="!live"><Icon name="search" />Find</button>
      <button v-if="tab.filter || tab.fields || tab.sort || changed" type="button" class="plain" :disabled="!live" @click="clear">Clear</button>
    </form>
    <DocResults ref="results" :group="group" :tab="tab" />
    </template>
  </div>
  <PaneAgent v-if="tab.agent" :group="group" :tab="tab" :agent="tab.agent" :key="tab.agent.id" />
  </div>
</template>
