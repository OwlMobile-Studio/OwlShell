<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { sqlOf, fullName, saveRights, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";

// The GRANT and REVOKE that save what was changed, before they run.
const s = computed(() => ui.granting), db = computed(() => sqlOf(s.value?.group)), pg = computed(() => db.value?.engine === "postgres");
const sql = computed(() => { const p = s.value?.plan; return p?.sql.length ? (pg.value ? ["BEGIN", ...p.sql, "COMMIT"] : p.sql).map(x => `${x};`) : []; });
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.join("\n").split("\n"), pg.value ? "pgsql" : "sql").join("\n"));
const go = ref<HTMLButtonElement | null>(null);
watch(() => s.value?.plan, async p => { if (p) { await nextTick(); go.value?.focus(); } });
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (s.value?.busy && s.value.plan) n.value++; else ui.granting = null; }
</script>

<template>
  <BaseDialog :key="n" id="saverights" keep label="Save rights" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="saveRights">
      <div class="dhead"><h2>Save what {{ s.tab.name }} may do?</h2></div>
      <div class="dbody">
        <p v-if="s.busy && !s.plan" class="dim" role="status">Reading&hellip;</p>
        <p v-if="s.plan?.no" class="dbbad saysum" role="alert">{{ s.plan.no }}</p>
        <template v-else-if="sql.length && !s.over">
          <p class="dim saysum">This SQL will run on <b>{{ fullName(s.group) }}</b> ({{ db?.host }}).<template v-if="pg"> If any part fails, nothing is changed.</template></p>
          <pre class="savesql" v-html="coloured"></pre>
          <p v-for="x in s.plan?.notes" :key="x" class="small shapesay">{{ x }}</p>
        </template>
        <p v-else-if="s.plan && !s.over" class="saysum">It is that way on the server already, so there is nothing to change.</p>
        <div v-if="s.bad" class="dbbad saysum" role="alert">{{ s.bad.error }}<pre v-if="s.bad.detail">{{ s.bad.detail }}</pre></div>
        <div class="acts">
          <button type="button" class="plain" :disabled="s.busy && !!s.plan" @click="close">{{ s.over || !sql.length ? "Close" : "Cancel" }}</button>
          <button v-if="sql.length && !s.plan?.no && !s.over" ref="go" class="solid withicon" :disabled="s.busy"><Icon name="play" />{{ s.busy ? "Saving\u2026" : "Run and save" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
