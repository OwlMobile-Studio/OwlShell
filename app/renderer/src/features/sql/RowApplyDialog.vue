<script setup lang="ts">
import { computed, ref } from "vue";
import BackupFields from "./BackupFields.vue";
import SavedSql from "./SavedSql.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeRowApply, groupAt, nameAt, openRowApply, rowTarget, runRowApply, saveRowApply, sqlOf, stopRowApply, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { RowOp } from "../../../../types/db.ts";

// Making the rows of one side like the other: which kinds of change, a copy of the
// table before it, and how its SQL looks.
const x = computed(() => ui.rowApplying), plan = computed(() => x.value?.plan || null), run = computed(() => x.value?.running || null);
const OPS: [RowOp, string][] = [["update", "Update"], ["add", "Add"], ["remove", "Delete"]];
const count = (n: number) => `${n.toLocaleString("en")} row${n === 1 ? "" : "s"}`;
const place = (into: "here" | "there") => { const v = x.value!; return nameAt(rowTarget(v.group, v.tab, into), v.tab.one?.[into]); };
const other = computed(() => (x.value?.into === "there" ? "here" : "there"));
const pg = computed(() => (x.value ? sqlOf(groupAt(rowTarget(x.value.group, x.value.tab, x.value.into)))?.engine === "postgres" : false));
const rows = computed(() => (plan.value ? x.value!.ops.reduce((s, o) => s + plan.value!.ops[o].rows, 0) : 0));
// In the order that they run.
const sql = computed(() => (plan.value ? [...(x.value!.copy.length ? [plan.value.backup.sql.map(s => `${s};`).join("\n")] : []), ...(["remove", "update", "add"] as const).filter(o => x.value!.ops.includes(o)).map(o => {
  const { sql, rows } = plan.value!.ops[o];
  return `${sql}${rows > 3 ? `\n-- \u2026 and so on, for ${count(rows)}` : ""}`;
})].join("\n\n") : ""));
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.split("\n"), pg.value ? "pgsql" : "sql").join("\n"));
const turn = () => { if (x.value) openRowApply(x.value.group, x.value.tab, other.value); };
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value) n.value++; else closeRowApply(); }
</script>

<template>
  <BaseDialog :key="n" id="rowapply" keep label="Apply rows" :open="!!x" @close="close">
    <form v-if="x" method="dialog" @submit.prevent="runRowApply">
      <div class="dhead"><h2>Apply rows of {{ x.tab.one?.here }}</h2></div>
      <div class="dbody">
        <p class="saysum">Changes the {{ x.into === "there" ? "destination" : "source" }}, <b>{{ place(x.into) }}</b>, to have the rows of <b>{{ place(other) }}</b>.
          <button type="button" class="link" :disabled="!!run || x.over" @click="turn">Change the {{ x.into === "there" ? "source" : "destination" }} instead</button></p>
        <p v-if="!plan && !x.bad" class="dim" role="status">Working out what to do&hellip;</p>
        <template v-if="plan">
          <p v-if="plan.no" class="small brerr saysum" role="status">{{ plan.no }}</p>
          <fieldset :disabled="!!run || x.over">
            <div class="matchlist">
              <label v-for="[o, l] in OPS" :key="o" class="cb" :class="{ no: plan.ops[o].no }"><input type="checkbox" v-model="x.ops" :value="o" :disabled="!plan.ops[o].rows || !!plan.ops[o].no">
                <span>{{ l }} <b>{{ count(plan.ops[o].rows) }}</b><small v-if="plan.ops[o].no" class="brerr">{{ plan.ops[o].no }}</small><small v-else-if="o === 'remove' && plan.ops.remove.rows" class="dim">These are only in the {{ x.into === "there" ? "destination" : "source" }}.</small></span></label>
            </div>
            <BackupFields v-model="x.copy" :list="[plan.backup]" :pg="pg" :warn="x.ops.some(o => o !== 'add') ? 'This writes over or deletes rows, and the table is not backed up. It cannot be undone.' : ''" />
          </fieldset>
          <p class="dim small saysum">How the SQL looks, with the first rows of each. Saved to a file it has all of them, as they are when you save.</p>
          <pre v-if="sql" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql dim">Nothing is chosen.</pre>
          <ul v-if="plan.notes.length" class="copysay"><li v-for="s in plan.notes" :key="s">{{ s }}</li></ul>
          <p v-if="!plan.no && x.ops.length" class="small shapesay">It runs in one go: if a row fails, or the rows have changed since you compared them, nothing is changed.</p>
        </template>
        <p v-if="run" class="small dim" role="status">{{ run.stopping ? "Stopping\u2026" : !run.step ? (run.what === "save" ? "Choosing a file\u2026" : "Starting\u2026") : `${run.step.doing === "read" ? "Reading both tables" : "Writing"}\u2026 ${count(run.step.rows)}` }}</p>
        <SavedSql :file="x.saved" />
        <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre>
          <template v-if="x.left.length"><p>The backup may still be there, and can be removed with:</p><pre>{{ x.left.map(s => `${s};`).join("\n") }}</pre></template></div>
        <div class="acts">
          <button v-if="run" type="button" class="plain" :disabled="run.stopping" @click="stopRowApply">Stop</button>
          <button type="button" class="plain" autofocus :disabled="!!run" @click="close">{{ x.over || x.saved ? "Close" : "Cancel" }}</button>
          <button type="button" class="plain" :disabled="!plan || !!run || !x.ops.length" @click="saveRowApply">Save SQL&hellip;</button>
          <button v-if="!x.over" class="solid" :disabled="!plan || !!plan.no || !!run || !x.ops.length">{{ run?.what === "apply" ? "Running\u2026" : `${x.copy.length ? "Back up and apply" : "Apply"} ${count(rows)}` }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
