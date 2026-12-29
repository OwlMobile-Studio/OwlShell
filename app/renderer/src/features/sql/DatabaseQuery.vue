<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import AgentButton from "../database/AgentButton.vue";
import Icon from "../../shared/Icon.vue";
import DatabaseResult from "./DatabaseResult.vue";
import PaneAgent from "../database/PaneAgent.vue";
import SqlEditor from "../database/SqlEditor.vue";
import { state, ui, cancelRun, exportQuery, undoAgent, sqlOf, moveQuery, openSql, runSql, saveSql, suggestIn, typeSql } from "../../store.ts";
import type { LocalGroup, QueryTab } from "../../../../types/state.ts";

const props = defineProps<{ group: LocalGroup; tab: QueryTab }>();
const db = computed(() => sqlOf(props.group));
const live = computed(() => !!db.value?.link?.open && db.value.databases.includes(props.tab.database));
const move = (e: Event) => moveQuery(props.group, props.tab, (e.target as HTMLSelectElement).value);
const view = computed(() => ui.results[props.tab.id] || null);
const sql = computed({ get: () => props.tab.sql, set: v => typeSql(props.group, props.tab, v) });
const editor = ref<InstanceType<typeof SqlEditor> | null>(null);
const height = ref(230);
const box = ref<HTMLElement | null>(null);
const grow = (px: number) => { height.value = Math.round(Math.max(60, Math.min(px, (box.value?.clientHeight || 600) * 0.75))); };
// What an agent put there is not in the field's own history, so this is.
function undo(e: KeyboardEvent) {
  if (!props.tab.by || e.shiftKey) return;
  e.preventDefault();
  undoAgent(props.group, props.tab);
}
// Not beside the side you are in, which would take the keyboard from there.
onMounted(async () => { await nextTick(); if (state.current === props.tab) editor.value?.focus(); });
</script>

<template>
  <div class="qsplit">
  <div class="dbtable" ref="box">
    <div class="dbtools">
      <button v-if="view?.busy" class="plain withicon" :disabled="view.stopping" @click="cancelRun(group, tab)"><Icon name="stop" />Cancel</button>
      <button v-else class="solid withicon" :disabled="!live || !tab.sql.trim()" @click="editor?.run()"><Icon name="play" />Run</button>
      <kbd>Ctrl Enter</kbd>
      <label class="dbin small dim">in <select class="field" :value="tab.database" aria-label="The database it runs in" :disabled="!!view?.busy" @change="move">
        <option v-if="!db?.databases.includes(tab.database)" :value="tab.database" disabled>{{ tab.database ? `${tab.database} (not shown)` : "Choose one" }}</option>
        <option v-for="d in db?.databases" :key="d" :value="d">{{ d }}</option></select></label>
      <span class="dim small cut grow1">Runs the selected text, or everything</span>
      <span v-if="state.own ? tab.sql.trim() && tab.sql !== tab.filed : tab.lost" class="dim small cut" :title="state.own ? 'Save it as a file to keep it.' : tab.lost || ''">{{ state.own ? "Not kept when this window closes" : "Not kept after a restart" }}</span>
      <button class="icon" title="Open a .sql file in a new tab" aria-label="Open a .sql file in a new tab" @click="openSql(group, tab.database)"><Icon name="serverfiles" /></button>
      <button class="plain withicon" title="Save as a .sql file" :disabled="!tab.sql.trim()" @click="saveSql(tab)"><Icon name="save" />Save&hellip;</button>
      <button class="plain withicon" title="Write the rows it gives to a file, without running it here" :disabled="!live || !tab.sql.trim()"
              @click="exportQuery(group, tab, editor?.pick() || tab.sql)"><Icon name="download" />Export&hellip;</button>
      <AgentButton :group="group" :tab="tab" :live="live" what="the SQL" />
    </div>
    <SqlEditor v-if="db" ref="editor" v-model="sql" :engine="db.engine" :height="height" :suggest="(text, at, asked) => suggestIn(group, tab.database, text, at, asked)" @height="grow" @run="live && runSql(group, tab, $event)"
               @keydown.ctrl.z="undo" />
    <DatabaseResult v-if="view" :group="group" :tab="tab" :view="view" :live="live" />
    <div v-else class="dbnone dim">{{ tab.by ? "Not run yet. Read it, then press Run." : "Results show here, and are never written to disk." }}</div>
  </div>
  <PaneAgent v-if="tab.agent" :group="group" :tab="tab" :agent="tab.agent" :key="tab.agent.id" />
  </div>
</template>
