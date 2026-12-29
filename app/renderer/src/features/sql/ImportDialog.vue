<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { againImport, closeImport, sqlOf, nameAt, openTable, planImport, runImport, saveLeftOut, showExport, stopImport, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { ImportFresh, ImportWish, There } from "../../../../types/db.ts";

// How the file is written, which of its columns goes where, and then how far it is.
const x = computed(() => ui.importing), plan = computed(() => x.value?.plan || null);
// Null until you choose: main guesses, and says what it took.
const separator = ref<string | null>(null), nil = ref<string | null>(null), names = ref<boolean | null>(null), encoding = ref<ImportWish["encoding"]>(null), map = ref<ImportWish["map"]>(null), there = ref<There>("stop"), unfit = ref<ImportWish["bad"]>("stop");
// Of a new table: only what you changed, by the place of the column in the file.
type Own = NonNullable<ImportFresh["columns"]>[number];
const name = ref<string | null>(null), own = ref<Own[] | null>(null), key = ref<ImportFresh["key"]>("guess");
const UNTOUCHED: Own = { name: null, type: null, out: false };
const set = (i: number, over: Partial<Own>) => { own.value = (own.value || (plan.value?.columns || []).map(() => UNTOUCHED)).map((c, k) => (k === i ? { ...c, ...over } : c)); };
const keyed = computed({ get: () => plan.value?.fresh?.key ?? -1, set: (i: number) => { key.value = i < 0 ? null : i; } });
const isOut = (i: number) => !!own.value?.[i]?.out;
const text = (e: Event) => (e.target as HTMLInputElement).value;
const THERE = [["stop", "Import nothing"], ["skip", "Skip the row"], ["update", "Update it"]] as const;
const SEPARATORS = [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"], ["|", "Bar"]] as const, NILS = [["", "Nothing"], ["NULL", "NULL"], ["\\N", "\\N"]] as const;
const ENCODINGS = [["utf8", "UTF-8"], ["windows", "Windows-1252"], ["utf16", "UTF-16"]] as const;

const turn = ref(0);
watch(x, v => { if (!v) return; separator.value = nil.value = names.value = encoding.value = map.value = null; there.value = "stop"; unfit.value = "stop"; name.value = null; own.value = null; key.value = "guess"; turn.value++; });
const isNew = computed(() => x.value?.table === null), table = computed(() => x.value?.table ?? plan.value?.into ?? "");
const to = computed(() => (x.value ? { group: x.value.group.id, database: x.value.database, schema: x.value.schema } : null));
const wish = computed((): ImportWish | null => (!x.value || !to.value ? null : { to: to.value, table: x.value.table ?? name.value, fresh: isNew.value ? { columns: own.value, key: key.value } : null, separator: separator.value, nil: nil.value, names: names.value, encoding: encoding.value, map: map.value, there: there.value, bad: unfit.value }));
watch(() => `${turn.value}${JSON.stringify(wish.value)}`, () => { if (wish.value) planImport(wish.value); });
// Read in another way it can have other columns, so where they go is guessed again.
function read(how: Partial<Pick<ImportWish, "separator" | "names" | "encoding">>) {
  map.value = null;
  own.value = null;
  key.value = "guess";
  if (how.separator !== undefined) separator.value = how.separator;
  if (how.names !== undefined) names.value = how.names;
  if (how.encoding !== undefined) encoding.value = how.encoding;
}
function send(i: number, v: string) { if (plan.value) map.value = plan.value.columns.map((c, k) => (k === i ? v || null : c.into)); }
function again() { againImport(); turn.value++; }

const pg = computed(() => sqlOf(x.value?.group)?.engine === "postgres");
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines([plan.value?.sql || ""], pg.value ? "pgsql" : "sql").join("\n"));
const run = computed(() => x.value?.running || null), answer = computed(() => x.value?.answer || null);
const count = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const bytes = (n: number) => (n < 1024 ? count(n, "byte") : n < 1024 ** 2 ? `${Math.round(n / 1024).toLocaleString("en")} KB` : `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB`);
const title = computed(() => (!answer.value ? (run.value ? "Importing" : isNew.value ? "Import into a new table" : `Import into ${table.value}`) : "done" in answer.value ? "Imported" : "failed" in answer.value ? "Not imported" : "Perhaps imported"));
const unit = computed(() => (plan.value?.json ? "Row" : "Line"));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value) n.value++; else closeImport(); }
function show() { const v = x.value, t = table.value; closeImport(); if (v) openTable(v.group, v.database, v.schema, t); }
</script>

<template>
  <BaseDialog :key="n" id="importing" keep label="Import" :open="!!x" @close="close">
    <form v-if="x && to" method="dialog" @submit.prevent="runImport">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">File</dt><dd><b class="mono">{{ x.file }}</b> <span class="dim">{{ bytes(x.bytes) }}</span></dd><dt class="dim">Table</dt><dd><b v-if="!isNew || run || answer" class="mono">{{ nameAt(to, table) }}</b><template v-else>a new one in <b class="mono">{{ x.schema }}</b></template></dd></dl>
        <template v-if="run">
          <div class="prog" role="progressbar" :aria-valuenow="Math.round(run.part * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${run.part * 100}%` }"></i></div>
          <p class="small dim" role="status">{{ run.stopping ? "Stopping, and taking back what was done\u2026" : `${count(run.rows, "row")}${run.out ? `, ${run.out.toLocaleString("en")} left out` : ""}` }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopImport">Stop</button></div>
        </template>
        <template v-else-if="answer">
          <template v-if="'done' in answer">
          <p role="status">{{ count(answer.done.rows, "row") }} added{{ answer.done.updated !== undefined ? `, ${answer.done.updated.toLocaleString("en")} updated` : answer.done.skipped !== undefined ? `, ${answer.done.skipped.toLocaleString("en")} skipped` : "" }}{{ answer.done.out ? `, ${answer.done.out.count.toLocaleString("en")} left out` : "" }}.</p>
          <template v-if="answer.done.out">
            <p class="fl">{{ answer.done.out.count > answer.done.out.first.length ? `The first ${answer.done.out.first.length} that did not fit` : "What did not fit" }}</p>
            <ul class="scriptbad importout"><li v-for="r in answer.done.out.first" :key="r.line"><span class="dim">{{ unit }} {{ r.line.toLocaleString("en") }}</span><span>{{ r.why }}</span></li></ul>
            <p v-if="x.saved && x.saved !== 'saving'" class="small dim" role="status">Saved as <span class="mono exportpath">{{ x.saved.path }}</span></p>
            <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}</div>
          </template>
          </template>
          <div v-else class="dbbad" role="alert">
            <template v-if="'failed' in answer"><b v-if="answer.failed.line">{{ unit }} {{ answer.failed.line.toLocaleString("en") }} of the file: </b>{{ answer.failed.error }}<pre v-if="answer.failed.detail">{{ answer.failed.detail }}</pre>
              <p v-if="answer.partly">This table cannot take rows back, so some of them, up to about {{ unit.toLowerCase() }} {{ answer.partly.toLocaleString("en") }}, may be in it now.</p><template v-else-if="answer.left"><p>Nothing was imported, but the new table could not be removed. This SQL does that:</p><pre>{{ answer.left.join(";\n") }};</pre></template><p v-else>Nothing was imported{{ isNew ? ", and there is no new table." : ". The table is as it was." }}</p></template>
            <template v-else>The connection was cut while the rows were being kept, so OwlShell cannot tell whether they were. Look before you try again.{{ isNew ? ` The new table, ${table}, can be there without rows.` : "" }}<pre>{{ answer.unsure }}</pre></template>
          </div>
          <div class="acts"><button v-if="'done' in answer && answer.done.out && x.saved && x.saved !== 'saving'" type="button" class="plain" style="margin-right:auto" @click="showExport">Show in folder</button>
            <button v-else-if="'done' in answer && answer.done.out" type="button" class="plain" style="margin-right:auto" :disabled="x.saved === 'saving'" @click="saveLeftOut">Save those rows&hellip;</button>
            <button type="button" class="plain" @click="close">Close</button>
            <button v-if="'done' in answer" type="button" class="solid" autofocus @click="show">Open {{ table }}</button><button v-else-if="'failed' in answer && !answer.partly" type="button" class="plain" @click="again">Change the settings</button></div>
        </template>
        <template v-else>
          <p v-if="plan && (plan.json || plan.fresh?.rows)" class="dim small saysum">{{ count(plan.json?.rows ?? plan.fresh?.rows ?? 0, "row") }}</p>
          <div v-if="plan && !plan.json" class="importread">
            <label class="fl">Between values<select class="field" :value="plan.read.separator" @change="read({ separator: ($event.target as HTMLSelectElement).value })"><option v-for="[k, l] in SEPARATORS" :key="l" :value="k">{{ l }}</option></select></label>
            <label class="fl">NULL is written as<select class="field" :value="plan.read.nil" @change="nil = ($event.target as HTMLSelectElement).value"><option v-for="[k, l] in NILS" :key="l" :value="k">{{ l }}</option></select></label>
            <label class="fl">Encoding<select class="field" :value="plan.read.encoding" @change="read({ encoding: ($event.target as HTMLSelectElement).value as ImportWish['encoding'] })"><option v-for="[k, l] in ENCODINGS" :key="k" :value="k">{{ l }}</option></select></label>
          </div>
          <label v-if="plan && !plan.json" class="cb"><input type="checkbox" :checked="plan.read.names" @change="read({ names: ($event.target as HTMLInputElement).checked })"><span>The first row has the names of the columns</span></label>
          <div v-if="plan?.fresh" class="importname">
            <label class="fl">Name of the table<input class="field" :value="name ?? plan.into" autocomplete="off" spellcheck="false" @input="name = text($event)"></label>
            <label v-if="plan.columns.length" class="fl">Primary key<select class="field" v-model="keyed"><option :value="-1">None</option><template v-for="(c, i) in plan.fresh.columns" :key="i"><option v-if="!isOut(i)" :value="i">{{ c.name }}</option></template></select></label>
          </div>
          <div v-if="plan?.fresh && plan.columns.length" class="importmap importnew" :class="{ dim: x.planning }">
            <table><thead><tr><th><span class="sr">Import it</span></th><th>In the file</th><th>First values</th><th>Name</th><th>Type</th></tr></thead>
              <tbody><tr v-for="(c, i) in plan.columns" :key="i" :class="{ dim: isOut(i) }"><td><input type="checkbox" :checked="!isOut(i)" :aria-label="`Import ${c.name}`" @change="set(i, { out: !($event.target as HTMLInputElement).checked })"></td><td class="mono">{{ c.name }}</td>
                <td class="mono small vals"><template v-for="(v, k) in c.sample" :key="k"><span v-if="k" class="dim"> &middot; </span><span v-if="v === null" class="null">NULL</span><span v-else>{{ v === "" ? '""' : v }}</span></template></td>
                <td><input class="field" :value="own?.[i]?.name ?? plan.fresh.columns[i].name" :disabled="isOut(i)" :aria-label="`Name for ${c.name}`" autocomplete="off" spellcheck="false" @input="set(i, { name: text($event) })"></td>
                <td><input class="field" :value="own?.[i]?.type ?? plan.fresh.columns[i].type" :disabled="isOut(i)" :aria-label="`Type for ${c.name}`" list="importtypes" autocomplete="off" spellcheck="false" @input="set(i, { type: text($event) })"></td></tr></tbody></table>
            <datalist id="importtypes"><option v-for="t in plan.fresh.types" :key="t" :value="t" /></datalist>
          </div>
          <div v-if="plan?.columns.length && !plan.fresh" class="importmap" :class="{ dim: x.planning }">
            <table><thead><tr><th>In the file</th><th>First values</th><th>Goes to</th></tr></thead>
              <tbody><tr v-for="(c, i) in plan.columns" :key="i" :class="{ dim: !c.into }"><td class="mono">{{ c.name }}</td>
                <td class="mono small vals"><template v-for="(v, k) in c.sample" :key="k"><span v-if="k" class="dim"> &middot; </span><span v-if="v === null" class="null">NULL</span><span v-else>{{ v === "" ? '""' : v }}</span></template></td>
                <td><select class="field" :value="c.into || ''" :aria-label="`Where ${c.name} goes`" @change="send(i, ($event.target as HTMLSelectElement).value)"><option value="">Leave it out</option><option v-for="t in plan.table" :key="t.name" :value="t.name" :disabled="t.fixed">{{ t.name }} &nbsp;{{ t.fixed ? "worked out by the server" : t.type }}</option></select></td></tr></tbody></table>
          </div>
          <div v-if="plan" class="importname">
          <label v-if="plan.atomic" class="fl">If a row does not fit<select v-model="unfit" class="field"><option value="stop">Import nothing</option><option value="skip">Leave it out</option></select></label>
          <label v-if="plan.keys.length" class="fl">If a row with the same {{ plan.keys.join(", ") }} is there already<select v-model="there" class="field"><option v-for="[k, l] in THERE" :key="k" :value="k">{{ l }}</option></select></label>
          </div>
          <p v-if="plan?.no" class="small brerr" role="status">{{ plan.no }}</p>
          <p v-else-if="!plan && !x.bad" class="small dim" role="status">Reading the file&hellip;</p>
          <template v-if="plan && !plan.no">
            <p class="dim small saysum">SQL that will run, with the values of each row</p>
            <pre class="savesql" v-html="coloured"></pre>
            <ul v-if="plan.say.length" class="copysay"><li v-for="s in plan.say" :key="s">{{ s }}</li></ul>
            <p v-if="plan.atomic" class="dim small saysum">{{ there === "stop" && !isNew ? "The rows are added to those that are there. " : "" }}{{ unfit === "skip" ? "Those that do not fit are left out, and listed when it is done. If you stop it" : "If one does not fit, or you stop it" }}, nothing is imported{{ isNew ? ", and the new table is removed again" : "" }}.</p>
            <p v-else class="dbbad saysum">This table cannot take rows back. If one does not fit, or you stop it, those before it stay.</p>
          </template>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button v-if="x.bad && !plan && (separator !== null || encoding !== null)" type="button" class="plain" style="margin-right:auto" @click="read({ separator: null, encoding: null })">Undo that choice</button>
            <button type="button" class="plain" @click="close">Cancel</button><button class="solid" :disabled="!plan || !!plan.no || x.planning">Import</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
