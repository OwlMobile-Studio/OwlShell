<script setup lang="ts">
import { computed, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { askChange, databaseOf, docMadeOf, loadMade } from "../../store.ts";
import { bytesOf, traits } from "./docmade.ts";
import type { DocTab, LocalGroup } from "../../../../types/state.ts";

// The indexes of a collection, and how much they are used.
const props = defineProps<{ group: LocalGroup; tab: DocTab }>();
const db = computed(() => databaseOf(props.group));
const live = computed(() => !!db.value?.link?.open);
const view = computed(() => docMadeOf(props.tab));
const made = computed(() => view.value?.made || null);
watch(() => (db.value?.link?.open ? db.value.link.since : null), since => { if (since !== null && view.value?.since !== since) loadMade(props.group, props.tab); }, { immediate: true });
const since = computed(() => { const all = made.value?.indexes.flatMap(i => (i.used?.since ? [i.used.since] : [])) || []; return all.length ? new Date(Math.min(...all)).toLocaleDateString() : ""; });
const add = () => askChange(props.group, props.tab.database, { do: "index", collection: props.tab.collection, keys: "", unique: false, expires: null, partial: "" });
const drop = (name: string) => askChange(props.group, props.tab.database, { do: "dropIndex", collection: props.tab.collection, name });
</script>

<template>
  <div class="dbtools dbchips">
    <span class="dim small grow1">{{ db?.readOnly ? "This group is read-only" : "Each change shows its command before it runs" }}</span>
    <button v-if="!db?.readOnly" class="plain" :disabled="!live" @click="add">Add index</button>
    <button class="icon" :disabled="!live" title="Load again" aria-label="Load again" @click="loadMade(group, tab)"><Icon name="rerun" /></button>
  </div>
  <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
  <div v-else-if="!made" class="dbnone dim" role="status">{{ live ? "Reading\u2026" : "" }}</div>
  <template v-else>
    <div class="gridbox" tabindex="0" aria-label="Indexes">
      <table class="grid made">
        <thead><tr><th>index</th><th>fields</th><th>properties</th><th>used</th><th>size</th><th v-if="!db?.readOnly" class="doh"><span class="sr">change</span></th></tr></thead>
        <tbody><tr v-for="i in made.indexes" :key="i.name">
          <td :title="i.name">{{ i.name }}</td><td class="mono" :title="i.keys">{{ i.keys }}</td>
          <td :title="i.partial || ''">{{ traits(i).join(", ") }}<template v-if="i.partial">{{ traits(i).length ? ", " : "" }}only for <span class="mono">{{ i.partial }}</span></template></td>
          <td>{{ i.used ? i.used.n.toLocaleString() : "" }}</td><td>{{ i.bytes === null ? "" : bytesOf(i.bytes) }}</td>
          <td v-if="!db?.readOnly" class="do"><button v-if="i.name !== '_id_'" class="icon" :disabled="!live" :title="`Remove ${i.name}`" :aria-label="`Remove index ${i.name}`" @click="drop(i.name)"><Icon name="x" /></button></td>
        </tr></tbody>
      </table>
    </div>
    <div class="dbtools dbfoot"><span class="dim small grow1">1 is up, -1 is down. The index on _id always stays.{{ since ? ` Used: how often on this server since ${since}, or since it started or the index was made.` : "" }}</span></div>
  </template>
</template>
