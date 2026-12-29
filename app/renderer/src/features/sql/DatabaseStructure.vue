<script setup lang="ts">
import { computed, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { askDrop, dropObject, openObject, sqlOf, loadStructure, openShape, structureOf, unsavedIn } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { StructureColumn } from "../../../../types/db.ts";
import type { LocalGroup, TableTab } from "../../../../types/state.ts";

// How a table is made: its columns and its indexes, or the query of a view.
const props = defineProps<{ group: LocalGroup; tab: TableTab }>();
const db = computed(() => sqlOf(props.group));
const view = computed(() => structureOf(props.tab));
const made = computed(() => view.value?.made || null);
const live = computed(() => !!db.value?.link?.open);
const may = computed(() => !!made.value && !made.value.view && !db.value?.readOnly);
const place = computed(() => ({ group: props.group, database: props.tab.database, schema: props.tab.schema }));
const unsaved = computed(() => unsavedIn([props.tab]));
const told = computed(() => made.value?.columns.some(c => c.comment));
// Safe as HTML: the highlighter escapes everything it was given.
const query = computed(() => (made.value?.definition ? highlightLines(made.value.definition.split("\n"), db.value?.engine === "postgres" ? "pgsql" : "sql").join("\n") : ""));
const keyOf = (c: StructureColumn) => (c.key ? "primary key" : c.fk ? `refers to ${c.fk.schema === props.tab.schema ? "" : `${c.fk.schema}.`}${c.fk.table}.${c.fk.column}` : "");
watch(() => (db.value?.link?.open ? db.value.link.since : null), since => { if (since !== null && view.value?.since !== since) loadStructure(props.group, props.tab); }, { immediate: true });
</script>

<template>
  <div class="dbtools dbchips">
    <span class="dim small grow1">{{ made?.view ? "The columns of a view are those of its query" : db?.readOnly ? "This group is read-only" : "Each change shows its SQL before it runs" }}</span>
    <button class="icon" :disabled="!live" title="Load again" aria-label="Load again" @click="loadStructure(group, tab)"><Icon name="rerun" /></button>
  </div>
  <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
  <div v-else-if="!made" class="dbnone dim" role="status">{{ live ? "Reading\u2026" : "" }}</div>
  <div v-else class="gridbox" tabindex="0" :aria-label="`Structure of ${tab.name}`">
    <template v-if="made.view">
      <div class="dbpart"><b>Definition</b><template v-if="!db?.readOnly">
        <button class="plain" :disabled="!live" @click="openObject(place, 'view', tab.table)">Edit view</button>
        <button class="plain" :disabled="!live" @click="dropObject(place, 'view', tab.table)">Remove view</button></template></div>
      <pre v-if="query" class="savesql dbdef" v-html="query"></pre>
      <p v-else class="dim small dbempty">You may not see the query of this view.</p>
    </template>
    <div class="dbpart"><b>Columns</b><button v-if="may" class="plain" :disabled="!live" @click="openShape(group, tab, 'column')">Add column</button></div>
    <table class="grid made">
      <thead><tr><th v-for="h in ['column', 'type', 'nullable', 'default', 'key', ...(told ? ['comment'] : [])]" :key="h">{{ h }}</th><th v-if="may" class="doh"><span class="sr">change</span></th></tr></thead>
      <tbody>
        <tr v-for="c in made.columns" :key="c.name">
          <td :title="c.name">{{ c.name }}</td><td :title="c.type">{{ c.type }}</td><td>{{ c.nullable ? "yes" : "no" }}</td>
          <td :title="c.default"><span v-if="c.auto" class="dim">numbered by itself</span><template v-else>{{ c.default }}</template></td><td :title="keyOf(c)">{{ keyOf(c) }}</td>
          <td v-if="told" :title="c.comment">{{ c.comment }}</td>
          <td v-if="may" class="do">
            <button class="icon" :disabled="!live || !!c.fixed" :title="c.fixed || `Edit ${c.name}`" :aria-label="`Edit column ${c.name}`" @click="openShape(group, tab, 'column', c.name)"><Icon name="pencil" /></button>
            <button class="icon" :disabled="!live || c.key" :title="c.key ? 'Part of the primary key' : `Remove ${c.name}`" :aria-label="`Remove column ${c.name}`" @click="askDrop(group, tab, 'column', c.name)"><Icon name="x" /></button>
          </td>
        </tr>
      </tbody>
    </table>
    <template v-if="!made.view">
      <div class="dbpart"><b>Indexes</b><button v-if="may" class="plain" :disabled="!live" @click="openShape(group, tab, 'index')">Add index</button></div>
      <p v-if="!made.indexes.length" class="dim small dbempty">No indexes yet.</p>
      <table v-else class="grid made">
        <thead><tr><th v-for="h in ['index', 'columns', 'kind']" :key="h">{{ h }}</th><th v-if="may" class="doh"><span class="sr">change</span></th></tr></thead>
        <tbody>
          <tr v-for="i in made.indexes" :key="i.name">
            <td :title="i.name">{{ i.name }}</td><td :title="i.shown">{{ i.shown }}</td><td>{{ i.key ? "primary key" : `${i.unique ? "unique, " : ""}${i.method}` }}</td>
            <td v-if="may" class="do"><template v-if="!i.key">
              <button class="icon" :disabled="!live" :title="`Edit ${i.name}`" :aria-label="`Edit index ${i.name}`" @click="openShape(group, tab, 'index', i.name)"><Icon name="pencil" /></button>
              <button class="icon" :disabled="!live" :title="`Remove ${i.name}`" :aria-label="`Remove index ${i.name}`" @click="askDrop(group, tab, 'index', i.name)"><Icon name="x" /></button>
            </template></td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
  <div v-if="unsaved" class="dbtools dbfoot pend"><span class="small">Your row changes are kept. Go back to the rows to save them.</span></div>
</template>
