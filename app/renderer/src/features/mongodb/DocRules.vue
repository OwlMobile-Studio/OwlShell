<script setup lang="ts">
import { computed, watch } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import Icon from "../../shared/Icon.vue";
import { askChange, databaseOf, docMadeOf, fieldsIn, loadMade, ruleOpen } from "../../store.ts";
import { ACTIONS, exampleRule } from "./docmade.ts";
import { typeName } from "./mongosuggest.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DocTab, LocalGroup } from "../../../../types/state.ts";

// The rules of a collection, to be typed. What breaks them now is counted before they are kept.
const props = defineProps<{ group: LocalGroup; tab: DocTab }>();
const db = computed(() => databaseOf(props.group));
const live = computed(() => !!db.value?.link?.open);
const view = computed(() => docMadeOf(props.tab));
const made = computed(() => view.value?.made?.rules || null);
const rule = computed(() => view.value?.rule || null);
const changed = computed(() => ruleOpen(props.tab.id));
watch(() => (db.value?.link?.open ? db.value.link.since : null), since => { if (since !== null && view.value?.since !== since) loadMade(props.group, props.tab); }, { immediate: true });
const paint = (t: string) => highlightLines(t.split("\n"), "javascript").join("\n");
const example = () => { if (rule.value) rule.value.text = exampleRule(fieldsIn(props.group, props.tab.database, props.tab.collection).map(f => ({ path: f.path, types: f.types.map(typeName) }))); };
const save = () => { const r = rule.value; if (r && changed.value && live.value && !db.value?.readOnly) askChange(props.group, props.tab.database, { do: "rules", collection: props.tab.collection, text: r.text, action: r.action, was: { ...r.was } }); };
const revert = () => { const r = rule.value; if (r) Object.assign(r, { text: r.was.text, action: r.was.action }); };
function again() { if (!changed.value || confirm("Read the rules again?\n\nWhat you typed is lost.")) loadMade(props.group, props.tab, true); }
</script>

<template>
  <div class="dbtools dbchips">
    <label class="dbin small dim grow1">When a document breaks the rules <select v-if="rule" v-model="rule.action" class="field" :disabled="db?.readOnly"><option v-for="(t, k) in ACTIONS" v-show="k !== 'errorAndLog' || made?.action === k" :key="k" :value="k">{{ t }}</option></select></label>
    <button class="icon" :disabled="!live" title="Read them again" aria-label="Read them again" @click="again"><Icon name="rerun" /></button>
  </div>
  <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
  <div v-else-if="!rule" class="dbnone dim" role="status">{{ live ? "Reading\u2026" : "" }}</div>
  <template v-else>
    <div class="docrules" @keydown.ctrl.s.prevent.stop="save">
      <CodeEditor v-if="!db?.readOnly" v-model="rule.text" label="Rules" hint="No rules. Any document is accepted." :paint="paint" pairs numbers />
      <pre v-else class="savesql" v-html="paint(rule.text || 'No rules. Any document is accepted.')" />
    </div>
    <div class="dbtools dbfoot">
      <span class="dim small grow1">{{ made?.filter ? "This is a filter: only documents that match it are accepted." : "A JSON Schema: which fields a document must have, and of which type." }}{{ made?.level === "moderate" ? " Documents that break it already may be changed freely." : made?.level === "off" ? " It is switched off now: the server checks nothing." : "" }}</span>
      <button v-if="!rule.text.trim() && !db?.readOnly && !made?.filter" class="plain" @click="example">Start with an example</button>
      <template v-if="!db?.readOnly"><button class="plain" :disabled="!changed" @click="revert">Revert</button><button class="solid withicon" :disabled="!changed || !live" @click="save"><Icon name="save" />Save&hellip;</button></template>
    </div>
  </template>
</template>
