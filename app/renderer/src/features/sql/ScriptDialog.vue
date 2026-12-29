<script setup lang="ts">
import { computed, ref } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeScript, sqlOf, runScript, stopScript, ui } from "../../store.ts";

// What a .sql file holds, and then how far it is.
const x = computed(() => ui.scripting), plan = computed(() => x.value?.plan || null), busy = computed(() => x.value?.busy || null), answer = computed(() => x.value?.answer || null);
const num = (n: number) => n.toLocaleString("en"), count = (n: number, w: string) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;
const bytes = (n: number) => (n < 1024 ? count(n, "byte") : n < 1024 ** 2 ? `${num(Math.round(n / 1024))} KB` : `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB`);
const product = computed(() => { const l = sqlOf(x.value?.group)?.link; return l?.open ? l.product : "This server"; });
const title = computed(() => (busy.value ? (busy.value.is === "reading" ? "Reading the file" : "Importing") : !answer.value ? "Import SQL file" : "done" in answer.value ? "Imported" : "failed" in answer.value ? "Not imported" : "Perhaps imported"));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (busy.value) n.value++; else closeScript(); }
</script>

<template>
  <BaseDialog :key="n" id="scripting" keep label="Import SQL file" :open="!!x" @close="close">
    <form v-if="x" method="dialog" @submit.prevent="runScript">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">File</dt><dd><b class="mono">{{ x.file }}</b> <span class="dim">{{ bytes(x.bytes) }}</span></dd><dt class="dim">Database</dt><dd><b class="mono">{{ x.group.name }} / {{ x.database }}</b></dd></dl>
        <template v-if="busy">
          <div class="prog" role="progressbar" :aria-valuenow="Math.round(busy.part * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${busy.part * 100}%` }"></i></div>
          <p class="small dim" role="status">{{ busy.stopping ? "Stopping\u2026" : busy.is === "reading" ? `${count(busy.statements, "statement")} so far. Nothing runs yet.` : `${num(busy.statements)} of ${count(plan?.statements || 0, "statement")}` }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="busy.stopping" @click="stopScript">Stop</button></div>
        </template>
        <template v-else-if="answer">
          <p v-if="'done' in answer" role="status">{{ count(answer.done.statements, "statement") }} ran{{ answer.done.rows ? `, and ${count(answer.done.rows, "row")} were loaded` : "" }}.</p>
          <div v-else class="dbbad" role="alert">
            <template v-if="'failed' in answer"><b v-if="answer.failed.line">Line {{ num(answer.failed.line) }} of the file: </b>{{ answer.failed.error }}<pre v-if="answer.failed.text">{{ answer.failed.text }}</pre><pre v-if="answer.failed.detail">{{ answer.failed.detail }}</pre>
              <p v-if="answer.undo === 'all'">Nothing was kept. The database is as it was.</p>
              <p v-else-if="answer.undo === 'rows'">The rows were taken back, but for those in tables that cannot do that, such as MyISAM.</p>
              <p v-else>What ran before this line stays, as {{ product }} cannot take it back. Look at the database before you try again.</p></template>
            <template v-else>The connection was cut while it was being kept, so OwlShell cannot tell whether it was. Look before you try again.<pre>{{ answer.unsure }}</pre></template>
          </div>
          <div class="acts"><button type="button" :class="'done' in answer ? 'solid' : 'plain'" autofocus @click="close">Close</button></div>
        </template>
        <template v-else>
          <template v-if="plan">
            <p class="dim small saysum">{{ count(plan.statements, "statement") }}{{ plan.rows ? `, and ${count(plan.rows, "row")} to load` : "" }}</p>
            <ul class="scriptkinds"><li v-for="k in plan.kinds" :key="k.name"><span class="mono">{{ k.name }}</span> <span class="dim">{{ num(k.count) }}</span></li></ul>
            <div v-if="plan.dangerous" class="dbbad saysum"><b>{{ count(plan.dangerous, "statement") }} can take something away</b>
              <ul class="scriptbad"><li v-for="d in plan.dangers" :key="`${d.line} ${d.text}`"><span class="dim">Line {{ num(d.line) }}</span><span class="mono">{{ d.text }}<span v-if="d.what === 'all'" class="dim"> (every row)</span></span></li>
                <li v-if="plan.dangerous > plan.dangers.length" class="dim">and {{ num(plan.dangerous - plan.dangers.length) }} more</li></ul></div>
            <ul v-if="plan.say.length" class="copysay"><li v-for="s in plan.say" :key="s">{{ s }}</li></ul>
            <p v-if="plan.no" class="small brerr" role="status">{{ plan.no }}</p>
            <p v-else-if="plan.undo === 'all'" class="dim small saysum">All of it runs as one transaction. If a statement fails, or you stop it, nothing is kept.</p>
            <p v-else-if="plan.undo === 'rows'" class="dim small saysum">The file only changes rows, so it runs as one transaction. If a statement fails, or you stop it, they are taken back, but for those in tables that cannot do that, such as MyISAM.</p>
            <p v-else class="dbbad saysum">{{ product }} cannot take this back. If a statement fails, or you stop it, all that ran before it stays.</p>
          </template>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button type="button" class="plain" @click="close">{{ plan ? "Cancel" : "Close" }}</button><button v-if="plan" class="solid" :disabled="!!plan.no">Import</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
