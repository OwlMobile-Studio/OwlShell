<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeDocExport, planDocExport, runDocExport, showExport, stopDocExport, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DocFormat } from "../../../../types/db.ts";

// Documents into a file: which kind, what is lost by it, and how the file begins.
const x = computed(() => ui.docExport), plan = computed(() => x.value?.plan || null);
const format = ref<DocFormat["format"]>("ejson"), lines = ref(true), separator = ref(","), names = ref(true), bom = ref(false), gzip = ref(false), out = ref<string[]>([]);
const FORMATS = [["ejson", "Extended JSON", "Every type is kept. For MongoDB, OwlShell and mongoimport."], ["json", "Plain JSON", "For other programs. Types that JSON does not have become text."], ["csv", "CSV", "For a spreadsheet, with a column for each field."]] as const;
const LINES = [[true, "One document per line"], [false, "One list"]] as const, SEPARATORS = [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"]] as const;
const key = (p: string[]) => JSON.stringify(p), fields = computed(() => plan.value?.fields || []);
watch(x, v => { if (v) out.value = []; }, { flush: "sync" });
const flip = (p: string[]) => { const k = key(p); out.value = out.value.includes(k) ? out.value.filter(o => o !== k) : [...out.value, k]; };
const as = computed((): DocFormat => ({ format: format.value, lines: lines.value, fields: format.value === "csv" && out.value.length ? fields.value.filter(p => !out.value.includes(key(p))) : null, separator: separator.value, names: names.value, bom: bom.value }));
watch(() => (x.value ? JSON.stringify([x.value.group.id, x.value.database, x.value.what, as.value, gzip.value]) : null), v => { if (v) planDocExport(as.value, gzip.value); }, { immediate: true });
const coloured = computed(() => highlightLines((plan.value?.sample || "").split("\n"), format.value === "csv" ? "" : "json").join("\n"));
const count = (n: number, w = "document") => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const bytes = (n: number) => (n < 1024 ? count(n, "byte") : n < 1024 ** 2 ? `${Math.round(n / 1024).toLocaleString("en")} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB` : `${(n / 1024 ** 3).toLocaleString("en", { maximumFractionDigits: 2 })} GB`);
const run = computed(() => x.value?.running || null), done = computed(() => x.value?.done || null), about = computed(() => plan.value?.about ?? null);
const part = computed(() => (run.value && about.value ? Math.min(98, run.value.docs / about.value * 100) : 0));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value || x.value?.asking) n.value++; else closeDocExport(); }
</script>

<template>
  <BaseDialog :key="n" id="docexport" keep label="Export documents" :open="!!x" @close="close">
    <form v-if="x" method="dialog" :class="{ small: run || done }" @submit.prevent="runDocExport">
      <div class="dhead"><h2>{{ done ? "Exported" : run ? "Exporting" : `Export ${x.collection}` }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ x.group.name }} / {{ x.database }} / {{ x.collection }}</b> <span v-if="x.part" class="dim">{{ "steps" in x.what ? "what the steps give" : "what you asked for, every page of it" }}</span></dd></dl>
        <template v-if="run">
          <div v-if="about" class="prog" role="progressbar" :aria-valuenow="Math.round(part)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${part}%` }"></i></div>
          <p class="small dim" role="status">{{ run.stopping ? "Stopping, and removing the unfinished file\u2026" : `${count(run.docs)}${about ? ` of about ${about.toLocaleString("en")}` : ""}` }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopDocExport">Stop</button></div>
        </template>
        <template v-else-if="done">
          <p role="status">{{ count(done.docs) }}, {{ bytes(done.bytes) }}. Saved to<br><b class="mono exportpath">{{ done.path }}</b></p>
          <ul v-if="done.say.length" class="copysay"><li v-for="s in done.say" :key="s">{{ s }}</li></ul>
          <div class="acts"><button type="button" class="plain" @click="showExport">Show in folder</button><button type="button" class="solid" autofocus @click="close">Close</button></div>
        </template>
        <template v-else>
          <div class="exportpanes">
            <div>
              <span class="fl">File type</span>
              <div class="segmented" role="group" aria-label="File type"><button v-for="[k, l] in FORMATS" :key="k" type="button" class="seg" :autofocus="format === k" :class="{ on: format === k }" :aria-pressed="format === k" @click="format = k">{{ l }}</button></div>
              <p class="dim small saysum">{{ FORMATS.find(f => f[0] === format)![2] }}</p>
              <template v-if="format !== 'csv'"><span class="fl">Written as</span>
                <div class="segmented" role="group" aria-label="Written as"><button v-for="[k, l] in LINES" :key="l" type="button" class="seg" :class="{ on: lines === k }" :aria-pressed="lines === k" @click="lines = k">{{ l }}</button></div></template>
              <template v-else>
                <template v-if="fields.length"><span class="fl">Columns</span>
                <div class="exportcols" role="group" aria-label="Columns"><button v-for="p in fields" :key="key(p)" type="button" class="seg" :class="{ on: !out.includes(key(p)) }" :aria-pressed="!out.includes(key(p))" @click="flip(p)">{{ p.join(".") }}</button></div></template>
                <span class="fl">Between values</span>
                <div class="segmented" role="group" aria-label="Between values"><button v-for="[k, l] in SEPARATORS" :key="l" type="button" class="seg" :class="{ on: separator === k }" :aria-pressed="separator === k" @click="separator = k">{{ l }}</button></div>
                <label class="cb"><input type="checkbox" v-model="names"><span>Names in the first row</span></label>
                <label class="cb"><input type="checkbox" v-model="bom"><span>Mark as UTF-8, so Excel shows accents</span></label>
              </template>
              <label class="cb"><input type="checkbox" v-model="gzip"><span>Compress (.gz)</span></label>
            </div>
            <div>
              <span class="fl">How it begins <span v-if="about !== null" class="dim">&middot; about {{ count(about) }}</span></span>
              <p v-if="!plan && !x.bad" class="small dim" role="status">Reading&hellip;</p>
              <p v-else-if="plan?.none" class="small dim">There are no documents.</p>
              <pre v-else-if="plan" class="savesql" :class="{ dim: x.planning }" v-html="coloured"></pre>
            </div>
          </div>
          <p v-if="plan?.no" class="small brerr" role="status">{{ plan.no }}</p>
          <ul v-if="plan && (plan.say.length || x.unsaved)" class="copysay"><li v-for="s in plan.say" :key="s">{{ s }}</li><li v-if="x.unsaved">Your changes that are not saved are not included.</li></ul>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button type="button" class="plain" @click="close">Cancel</button><button class="solid" :disabled="!plan || !!plan.no || x.planning || x.asking">Choose where to save&hellip;</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
