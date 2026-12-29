<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AgentButton from "../database/AgentButton.vue";
import PaneAgent from "../database/PaneAgent.vue";
import DocResults from "./DocResults.vue";
import Icon from "../../shared/Icon.vue";
import SqlEditor from "../database/SqlEditor.vue";
import { state, databaseOf, docViewOf, fieldsIn, moveQuery, openSql, openSteps, readDocSql, runDocSql, saveSql, sqlAsFilter, sqlDocs, stopDocs, suggestSqlDocs, typeSql, undoAgent } from "../../store.ts";
import { isCommand } from "../../../../db/rules.ts";
import type { DocSql, Typed } from "../../../../types/db.ts";
import type { LocalGroup, QueryTab } from "../../../../types/state.ts";

// A SELECT for MongoDB, or a find as mongosh has it. What it becomes is shown while you type, and that is what runs.
const props = defineProps<{ group: LocalGroup; tab: QueryTab }>();
const db = computed(() => databaseOf(props.group));
const live = computed(() => !!db.value?.link?.open && db.value.databases.includes(props.tab.database));
const docs = computed(() => sqlDocs(props.tab));
const view = computed(() => docViewOf(docs.value));
const sql = computed({ get: () => props.tab.sql, set: v => typeSql(props.group, props.tab, v) });
const script = computed(() => isCommand(props.tab.sql));
const move = (e: Event) => moveQuery(props.group, props.tab, (e.target as HTMLSelectElement).value);
const editor = ref<InstanceType<typeof SqlEditor> | null>(null);
const box = ref<HTMLElement | null>(null);
const height = ref(130);
const grow = (px: number) => { height.value = Math.round(Math.max(60, Math.min(px, (box.value?.clientHeight || 600) * 0.6))); };

// ---- what it becomes. A moment after the typing stops, and the last answer counts.
const made = ref<DocSql | null>(null), wrong = ref<{ error: string; typed?: Typed } | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined, turn = 0;
async function look() {
  const mine = ++turn, text = props.tab.sql;
  if (!live.value || !text.trim()) { made.value = null; wrong.value = null; return; }
  const r = await readDocSql(props.group, props.tab, text);
  if (mine !== turn || "locked" in r) return;
  if (r.error === undefined) { made.value = r; wrong.value = null; } else { made.value = null; wrong.value = r; }
}
watch([() => props.tab.sql, () => props.tab.database, live, () => docs.value.size], () => { turn++; clearTimeout(timer); timer = setTimeout(look, made.value || wrong.value ? 200 : 0); }, { immediate: true });
onBeforeUnmount(() => { turn++; clearTimeout(timer); });
const line = computed(() => { const at = wrong.value?.typed?.at ?? -1, before = props.tab.sql.slice(0, Math.max(0, at)).split("\n"); return at < 0 ? "" : `Line ${before.length}, character ${before.at(-1)!.length + 1}: `; });
const notes = computed(() => {
  const m = made.value, known = m?.asksId ? fieldsIn(props.group, props.tab.database, m.collection) : [];
  return [...(known.length && !known.some(f => f.path[0] === "id") ? ["No document that was seen has a field id. The key of a document is _id."] : []), ...m?.notes || []];
});
async function run(text: string) {
  if (!live.value) return;
  await runDocSql(props.group, props.tab, text);
  const at = view.value?.error?.typed?.at ?? -1;
  if (at >= 0 && text === props.tab.sql && editor.value?.has()) editor.value.mark(at);
}
// What an agent put there is not in the history of the field, so this is.
function undo(e: KeyboardEvent) {
  if (!props.tab.by || e.shiftKey) return;
  e.preventDefault();
  undoAgent(props.group, props.tab);
}
const copied = ref(false);
async function copy() {
  await navigator.clipboard.writeText(made.value!.command).catch(() => {});
  copied.value = true;
  setTimeout(() => { copied.value = false; }, 1500);
}
onMounted(async () => { await nextTick(); if (state.current === props.tab) editor.value?.focus(); });
</script>

<template>
  <div class="qsplit">
  <div class="dbtable docpane" ref="box">
    <div class="dbtools">
      <button v-if="view?.busy" class="plain withicon" :disabled="!live" @click="stopDocs(group, docs)"><Icon name="stop" />Cancel</button>
      <button v-else class="solid withicon" :disabled="!live || !tab.sql.trim()" @click="editor?.run()"><Icon name="play" />Run</button>
      <kbd>Ctrl Enter</kbd>
      <label class="dbin small dim">in <select class="field" :value="tab.database" aria-label="The database it runs in" :disabled="!!view?.busy" @change="move">
        <option v-if="!db?.databases.includes(tab.database)" :value="tab.database" disabled>{{ tab.database ? `${tab.database} (not shown)` : "Choose one" }}</option>
        <option v-for="d in db?.databases" :key="d" :value="d">{{ d }}</option></select></label>
      <span class="dim small cut grow1">SELECT &hellip;, db.users.find(&hellip;) or aggregate</span>
      <span v-if="state.own ? tab.sql.trim() && tab.sql !== tab.filed : tab.lost" class="dim small cut" :title="state.own ? 'Save it as a file to keep it.' : tab.lost || ''">{{ state.own ? "Not kept when this window closes" : "Not kept after a restart" }}</span>
      <button class="icon" title="Open a .sql file in a new tab" aria-label="Open a .sql file in a new tab" @click="openSql(group, tab.database)"><Icon name="serverfiles" /></button>
      <button class="icon" title="Save as a .sql file" aria-label="Save as a .sql file" :disabled="!tab.sql.trim()" @click="saveSql(tab)"><Icon name="save" /></button>
      <AgentButton :group="group" :tab="tab" :live="live" what="the query" />
    </div>
    <SqlEditor ref="editor" v-model="sql" engine="mariadb" :script="script" :height="height" :suggest="(text, at, asked) => suggestSqlDocs(group, tab, text, at, asked)" @height="grow" @run="run" @keydown.ctrl.z="undo" />
    <div class="docsay sqlsay small" aria-live="polite">
      <template v-if="made"><span class="dim">{{ script ? "runs" : "becomes" }}</span><code>{{ made.command }}</code>
        <button class="link" title="Copy it for mongosh" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
        <button v-if="made.steps" class="link" :disabled="!live" title="Go on from it step by step, in a tab of its own" @click="openSteps(group, tab.database, made.collection, made.steps)">Open as steps</button>
        <button v-else class="link" :disabled="!live" :title="`Go on from it in the tab of ${made.collection}${made.skip || made.limit ? '. How many to show stays behind' : ''}`" @click="sqlAsFilter(group, tab, made)">Open as a filter</button></template>
      <span v-else class="dim">{{ wrong ? line + wrong.error : live ? "What will run shows here." : "" }}</span>
      <p v-for="x in notes" :key="x" class="hot">{{ x }}</p>
      <p v-if="made?.nulls" class="dim">MongoDB puts null and missing first going up, and last going down.</p>
    </div>
    <DocResults v-if="view" :group="group" :tab="docs" sql :command="made?.command" />
    <div v-else class="dbnone dim">{{ tab.by ? "Not run yet. Read it, then press Run." : "Results show here, and are never written to disk." }}</div>
  </div>
  <PaneAgent v-if="tab.agent" :group="group" :tab="tab" :agent="tab.agent" :key="tab.agent.id" />
  </div>
</template>
