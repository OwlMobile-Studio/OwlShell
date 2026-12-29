<script setup lang="ts">
import { computed, ref } from "vue";
import BackupFields from "./BackupFields.vue";
import SavedSql from "./SavedSql.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeMatch, copies, sqlOf, groupAt, nameAt, lockedSide, openMatch, runMatch, saveMatch, sqlOfMatch, stopMatch, targetOf, touched, ui, whyNoMatch } from "../../store.ts";
import type { Todo } from "./dbcompare.ts";
import { highlightLines } from "../../shared/hl.ts";

// Making one side of a comparison like the other: what is done, what is copied
// before it, and the SQL of both.
const m = computed(() => ui.matching);
const target = computed(() => (m.value ? targetOf(m.value) : null));
const model = computed(() => (m.value ? targetOf({ ...m.value, into: other.value }) : null));
const db = computed(() => sqlOf(target.value && groupAt(target.value)));
const pg = computed(() => db.value?.engine === "postgres");
const steps = computed(() => m.value?.plan?.steps || []);
const chosen = computed(() => m.value?.on.filter(Boolean).length || 0);
const WORD: Record<Todo["what"], string> = { create: "Create the table", add: "Add", change: "Change", remove: "Remove", drop: "Drop the table" };
const say = (t: Todo) => `${WORD[t.what]}${t.name ? ` ${t.name}` : ""}`;
const loses = computed(() => m.value?.todos.some((t, i) => m.value!.on[i] && t.loses) || false);
const saved = computed(() => (m.value ? copies(m.value) : []));
const mayCopy = computed(() => { const t = m.value ? touched(m.value) : []; return m.value?.plan?.backups.filter(b => t.includes(b.table)) || []; });
const sql = computed(() => {
  const all = (m.value ? sqlOfMatch(m.value) : []).map(x => `${x};`);
  return (all.length && pg.value ? ["BEGIN;", ...all, "COMMIT;"] : all).join("\n");
});
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.split("\n"), pg.value ? "pgsql" : "sql").join("\n"));
const other = computed(() => (m.value?.into === "there" ? "here" : "there"));
const whyOther = computed(() => (m.value && other.value ? whyNoMatch(m.value.group, m.value.tab) : ""));
const locked = computed(() => !!m.value && lockedSide(m.value.group, m.value.tab, m.value.into));
const turn = () => { if (m.value && !whyOther.value) openMatch(m.value.group, m.value.tab, other.value); };
const n = ref(0);                    // while it runs there is an answer to wait for, so Escape brings it back
function close() { if (m.value?.busy) n.value++; else closeMatch(); }
</script>

<template>
  <BaseDialog :key="n" id="matchwith" keep label="Apply differences" :open="!!m" @close="close">
    <form v-if="m && target" method="dialog" @submit.prevent="runMatch">
      <div class="dhead"><h2>Apply differences{{ m.tab.on || m.tab.one ? ` of ${m.tab.on || m.tab.one?.here}` : "" }}</h2></div>
      <div class="dbody">
        <p class="saysum">Changes the {{ m.into === "there" ? "destination" : "source" }}, <b>{{ nameAt(target) }}</b>, to be made like <b>{{ nameAt(model!) }}</b>.
          <button type="button" class="link" :disabled="m.busy || m.over || !!whyOther" :title="whyOther" @click="turn">Change the {{ m.into === "there" ? "source" : "destination" }} instead</button></p>
        <p v-if="!m.plan && !m.bad" class="dim" role="status">Working out what to do&hellip;</p>
        <template v-if="m.plan">
          <p v-if="locked" class="small brerr saysum" role="status">That group is read-only, so nothing can be applied here. The SQL can still be saved.</p>
          <fieldset :disabled="m.busy || m.over">
            <div class="matchlist">
              <p v-if="!m.todos.length" class="dim small">There is nothing here that OwlShell can apply.</p>
              <label v-for="(t, i) in m.todos" :key="i" class="cb" :class="{ no: steps[i].no }">
                <input type="checkbox" v-model="m.on[i]" :disabled="!!steps[i].no || !steps[i].sql.length">
                <span><b class="mono">{{ t.table }}</b> {{ say(t) }}<em v-if="t.what === 'remove' || t.what === 'drop'">{{ t.loses ? " · its values are deleted" : "" }}</em>
                  <small v-if="steps[i].no" class="brerr">{{ steps[i].no }}</small><small v-for="x in [...t.notes, ...(steps[i].no ? [] : steps[i].notes)]" :key="x" class="dim">{{ x }}</small></span>
              </label>
              <div v-for="(t, i) in m.cannot" :key="`no ${i}`" class="cannot dim"><span><b class="mono">{{ t.table }}</b> {{ say(t) }}: not possible here. {{ t.why }}</span></div>
            </div>
            <BackupFields v-model="m.copy" :list="mayCopy" :pg="pg" :warn="loses ? 'This can delete or cut values, and not all of these tables are backed up. It cannot be undone.' : ''" />
          </fieldset>
          <p class="dim small saysum">SQL {{ locked ? "for" : "that will run on" }} <b>{{ nameAt(target) }}</b></p>
          <pre v-if="sql" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql dim">Nothing is chosen.</pre>
          <p v-if="chosen && !locked" class="small shapesay">{{ pg ? "It runs in one go: if a step fails, nothing is changed." : "Each step stays as it runs, so if one fails, the ones before it are kept." }}</p>
        </template>
        <SavedSql :file="m.saved" />
        <div v-if="m.bad" class="dbbad shapesay" role="alert">{{ m.bad.error }}<pre v-if="m.bad.detail">{{ m.bad.detail }}</pre><p v-if="m.over && saved.length" class="small">Look for the copies: {{ saved.map(b => b.as).join(", ") }}</p></div>
        <div class="acts">
          <button v-if="m.busy" type="button" class="plain" @click="stopMatch">Stop</button>
          <button type="button" class="plain" autofocus :disabled="m.busy" @click="close">{{ m.over ? "Close" : "Cancel" }}</button>
          <button type="button" class="plain" :disabled="!chosen || m.busy || m.saving" @click="saveMatch">Save SQL&hellip;</button>
          <button v-if="!m.over" class="solid" :disabled="!chosen || m.busy || m.saving || locked">{{ m.busy ? "Running\u2026" : `${saved.length ? "Back up and apply" : "Apply"} ${chosen === 1 ? "1 change" : `${chosen} changes`}` }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
