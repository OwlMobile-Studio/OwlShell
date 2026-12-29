<script setup lang="ts">
import { computed, ref } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeDocMatch, docTarget, nameAt, openDocMatch, runDocMatch, stopDocMatch, ui, whyNoDocMatch } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DocMatchStep } from "../../../../types/db.ts";

// Making one side of a comparison like the other: what is done, and its commands. The
// counterpart of MatchDialog.
const m = computed(() => ui.docMatching);
const other = computed(() => (m.value?.into === "there" ? "here" : "there"));
const target = computed(() => (m.value ? docTarget(m.value) : null)), model = computed(() => (m.value ? docTarget({ ...m.value, into: other.value }) : null));
const steps = computed(() => m.value?.plan?.steps || []), chosen = computed(() => m.value?.on.filter(Boolean).length || 0);
const WORD: Record<DocMatchStep["what"], string> = { rules: "Change the rules", add: "Add the index", change: "Make the index again:", remove: "Remove the index" };
const sql = computed(() => steps.value.flatMap((s, i) => (m.value?.on[i] ? s.commands : [])).join("\n"));
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.split("\n"), "javascript").join("\n"));
const whyOther = computed(() => (m.value ? whyNoDocMatch(m.value.group, m.value.tab, other.value) : ""));
const turn = () => { if (m.value && !whyOther.value) openDocMatch(m.value.group, m.value.tab, other.value); };
const n = ref(0);                    // while it runs there is an answer to wait for, so Escape brings it back
function close() { if (m.value?.running) n.value++; else closeDocMatch(); }
</script>

<template>
  <BaseDialog :key="n" id="docmatch" keep label="Apply differences" :open="!!m" @close="close">
    <form v-if="m && target" method="dialog" @submit.prevent="runDocMatch">
      <div class="dhead"><h2>Apply differences{{ m.tab.on || m.tab.one ? ` of ${m.tab.on || m.tab.one?.here}` : "" }}</h2></div>
      <div class="dbody">
        <p class="saysum">Changes the {{ m.into === "there" ? "destination" : "source" }}, <b>{{ nameAt(target, m.tab.one?.[m.into]) }}</b>, to be made like <b>{{ nameAt(model!, m.tab.one?.[other]) }}</b>.
          <button type="button" class="link" :disabled="!!m.running || m.over || !!whyOther" :title="whyOther" @click="turn">Change the {{ m.into === "there" ? "source" : "destination" }} instead</button></p>
        <p v-if="!m.plan && !m.bad" class="dim" role="status">Looking what it means for the documents there&hellip;</p>
        <template v-if="m.plan">
          <fieldset :disabled="!!m.running || m.over">
            <div class="matchlist">
              <p v-if="!steps.length" class="dim small">There is nothing here that OwlShell can apply.</p>
              <label v-for="(s, i) in steps" :key="i" class="cb" :class="{ no: s.no }">
                <input type="checkbox" v-model="m.on[i]" :disabled="!!s.no">
                <span><b class="mono">{{ s.collection }}</b> {{ WORD[s.what] }} <span v-if="s.name" class="mono">{{ s.name }}</span>
                  <small v-if="s.no" class="brerr">{{ s.no }}</small><small v-for="x in s.notes" :key="x" class="dim">{{ x }}</small></span>
              </label>
              <div v-for="(c, i) in m.plan.cannot" :key="`no ${i}`" class="cannot dim"><span><b class="mono">{{ c.collection }}</b> Not possible here. {{ c.what }}</span></div>
            </div>
          </fieldset>
          <p class="dim small saysum">Commands that will run on <b>{{ nameAt(target) }}</b></p>
          <pre v-if="sql" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql dim">Nothing is chosen.</pre>
          <p v-if="chosen" class="small shapesay">Each step stays as it runs, so if one fails, the ones before it are kept.</p>
        </template>
        <p v-if="m.running" class="dim small" role="status">{{ m.running.stopping ? "Stopping\u2026" : `Step ${m.running.nth + 1} of ${m.running.of}\u2026` }}</p>
        <div v-if="m.bad" class="dbbad shapesay" role="alert">{{ m.bad.error }}<pre v-if="m.bad.detail">{{ m.bad.detail }}</pre></div>
        <div class="acts">
          <button v-if="m.running" type="button" class="plain" :disabled="m.running.stopping" @click="stopDocMatch">Stop</button>
          <button type="button" class="plain" autofocus :disabled="!!m.running" @click="close">{{ m.over ? "Close" : "Cancel" }}</button>
          <button v-if="!m.over" class="solid" :disabled="!chosen || !!m.running">{{ m.running ? "Running\u2026" : `Apply ${chosen === 1 ? "1 change" : `${chosen} changes`}` }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
