<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { againDocImport, closeDocImport, openCollection, planDocImport, runDocImport, stopDocImport, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DocImportWish } from "../../../../types/db.ts";

// A file into a collection. All of it is looked at before anything is sent, and what
// was found is here: how many there are, what they look like, and which are there already.
const x = computed(() => ui.docImport), plan = computed(() => x.value?.plan || null), isNew = computed(() => x.value?.collection === null);
// Null until you choose: then it is as OwlShell sees it.
const separator = ref<string | null>(null), encoding = ref<DocImportWish["encoding"]>(null), names = ref<boolean | null>(null), types = ref<DocImportWish["types"]>(null), there = ref<DocImportWish["there"]>("stop"), wrong = ref<DocImportWish["bad"]>("stop"), name = ref("");
const SEPARATORS = [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"], ["|", "Bar"]] as const, ENCODINGS = [["utf8", "UTF-8"], ["windows", "Windows-1252"], ["utf16", "UTF-16"]] as const;
const TYPES = [["string", "Text"], ["number", "Number"], ["bool", "True or false"], ["date", "Date"], ["objectId", "ObjectId"], ["json", "JSON"]] as const;
const THERE = [["stop", "Import nothing"], ["skip", "Skip it"], ["replace", "Replace it"]] as const;
const text = (e: Event) => (e.target as HTMLInputElement).value;
watch(() => x.value?.file && x.value, v => { if (!v) return; separator.value = encoding.value = names.value = types.value = null; there.value = wrong.value = "stop"; name.value = v.file.replace(/(\.[a-z]+)(\.gz)?$/i, "").replace(/[$\0]/g, "_"); }, { flush: "sync" });
const into = computed(() => (isNew.value ? name.value.trim() : x.value?.collection || ""));
const wish = computed((): DocImportWish => ({ collection: into.value, fresh: isNew.value, separator: separator.value, encoding: encoding.value, names: names.value, types: types.value, there: there.value, bad: wrong.value }));
let timer: ReturnType<typeof setTimeout> | undefined;
const turn = ref(0);
watch(() => (x.value ? `${turn.value}${x.value.group.id}${x.value.database}${x.value.file}${JSON.stringify(wish.value)}` : null), (v, was) => { clearTimeout(timer); if (!v || !x.value) return; x.value.planning = true; timer = setTimeout(() => planDocImport(wish.value), was ? 200 : 0); }, { immediate: true });
// Read in another way it can have other columns.
function read(how: Partial<Pick<DocImportWish, "separator" | "encoding" | "names">>) {
  types.value = null;
  if (how.separator !== undefined) separator.value = how.separator;
  if (how.encoding !== undefined) encoding.value = how.encoding;
  if (how.names !== undefined) names.value = how.names;
}
type Own = NonNullable<DocImportWish["types"]>[number];
const set = (i: number, v: Own) => { types.value = (types.value || (plan.value?.columns || []).map((): Own => null)).map((t, k) => (k === i ? v : t)); };
function again() { againDocImport(); turn.value++; }

const count = (n: number, w = "document") => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`, unit = computed(() => (plan.value?.read ? "Line" : "Document"));
const bytes = (n: number) => (n < 1024 ? count(n, "byte") : n < 1024 ** 2 ? `${Math.round(n / 1024).toLocaleString("en")} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB` : `${(n / 1024 ** 3).toLocaleString("en", { maximumFractionDigits: 2 })} GB`);
const run = computed(() => x.value?.running || null), answer = computed(() => x.value?.answer || null);
const clashes = computed(() => !!plan.value && (plan.value.clashes.n > 0 || there.value !== "stop" || /_id/.test(plan.value.no || "")));
const title = computed(() => (!answer.value ? (run.value ? "Importing" : isNew.value ? "Import into a new collection" : `Import into ${into.value}`) : "done" in answer.value ? "Imported" : "failed" in answer.value ? (answer.value.left ? "Partly imported" : "Not imported") : "Perhaps imported"));
const coloured = computed(() => highlightLines((plan.value?.sample || []).join("\n").split("\n"), "javascript").join("\n"));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value) n.value++; else closeDocImport(); }
function show() { const v = x.value, c = into.value; closeDocImport(); if (v) openCollection(v.group, v.database, c); }
</script>

<template>
  <BaseDialog :key="n" id="docimport" keep label="Import documents" :open="!!x" @close="close">
    <form v-if="x" method="dialog" @submit.prevent="runDocImport(into)">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">File</dt><dd><b class="mono">{{ x.file }}</b> <span class="dim">{{ bytes(x.bytes) }}</span></dd><dt class="dim">Collection</dt><dd><b v-if="!isNew || run || answer" class="mono">{{ x.group.name }} / {{ x.database }} / {{ into }}</b><template v-else>a new one in <b class="mono">{{ x.group.name }} / {{ x.database }}</b></template></dd></dl>
        <template v-if="run">
          <div class="prog" role="progressbar" :aria-valuenow="Math.round(run.part * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${run.part * 100}%` }"></i></div>
          <p class="small dim" role="status">{{ run.stopping ? "Stopping\u2026" : `${count(run.docs)}${run.out ? `, ${run.out.toLocaleString("en")} left out` : ""}` }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopDocImport">Stop</button></div>
        </template>
        <template v-else-if="answer">
          <template v-if="'done' in answer">
            <p role="status">{{ count(answer.done.added) }} added{{ answer.done.replaced ? `, ${answer.done.replaced.toLocaleString("en")} replaced` : "" }}{{ answer.done.skipped ? `, ${answer.done.skipped.toLocaleString("en")} skipped` : "" }}{{ answer.done.out.count ? `, ${answer.done.out.count.toLocaleString("en")} left out` : "" }}.</p>
            <template v-if="answer.done.out.count">
              <p class="fl">{{ answer.done.out.count > answer.done.out.first.length ? `The first ${answer.done.out.first.length} that did not fit` : "What did not fit" }}</p>
              <ul class="scriptbad importout"><li v-for="r in answer.done.out.first" :key="r.line"><span class="dim">{{ unit }} {{ r.line.toLocaleString("en") }}</span><span>{{ r.why }}</span></li></ul>
            </template>
          </template>
          <div v-else class="dbbad" role="alert">
            <template v-if="'failed' in answer"><b v-if="answer.failed.line">{{ unit }} {{ answer.failed.line.toLocaleString("en") }} of the file: </b>{{ answer.failed.error }}<pre v-if="answer.failed.detail">{{ answer.failed.detail }}</pre>
              <p v-if="'stays' in answer && answer.stays">The new collection could not be removed. It has {{ count(answer.left) }} in it.</p>
              <p v-else-if="answer.left">{{ count(answer.left) }} of the file {{ answer.left === 1 ? "is" : "are" }} in the collection now, and {{ answer.left === 1 ? "stays" : "stay" }} there.</p>
              <p v-else>Nothing was imported{{ isNew ? ", and there is no new collection." : ". The collection is as it was." }}</p></template>
            <template v-else>The connection was cut. {{ count(answer.left) }} of the file {{ answer.left === 1 ? "is" : "are" }} in the collection for sure, and up to 1,000 more can be. Look before you try again.<pre>{{ answer.unsure }}</pre></template>
          </div>
          <div class="acts"><button type="button" class="plain" @click="close">Close</button>
            <button v-if="'done' in answer" type="button" class="solid" autofocus @click="show">Open {{ into }}</button><button v-else-if="'failed' in answer" type="button" class="plain" @click="again">Change the settings</button></div>
        </template>
        <template v-else>
          <label v-if="isNew" class="fl">Name of the collection<input v-model="name" class="field" autocomplete="off" spellcheck="false"></label>
          <template v-if="plan?.read">
            <div class="importread two">
              <label class="fl">Between values<select class="field" :value="plan.read.separator" @change="read({ separator: text($event) })"><option v-for="[k, l] in SEPARATORS" :key="l" :value="k">{{ l }}</option></select></label>
              <label class="fl">Encoding<select class="field" :value="plan.read.encoding" @change="read({ encoding: text($event) as DocImportWish['encoding'] })"><option v-for="[k, l] in ENCODINGS" :key="k" :value="k">{{ l }}</option></select></label>
            </div>
            <label class="cb"><input type="checkbox" :checked="plan.read.names" @change="read({ names: ($event.target as HTMLInputElement).checked })"><span>The first row has the names of the fields</span></label>
          </template>
          <div v-if="plan?.columns.length" class="importmap importnew" :class="{ dim: x.planning }">
            <table><thead><tr><th><span class="sr">Import it</span></th><th>Field</th><th>First values</th><th>Type</th></tr></thead>
              <tbody><tr v-for="(c, i) in plan.columns" :key="i" :class="{ dim: c.out }"><td><input type="checkbox" :checked="!c.out" :aria-label="`Import ${c.name}`" @change="set(i, c.out ? null : 'out')"></td><td class="mono">{{ c.name }}</td>
                <td class="mono small vals"><template v-for="(v, k) in c.sample" :key="k"><span v-if="k" class="dim"> &middot; </span><span v-if="v === null" class="null">empty</span><span v-else>{{ v === "" ? '""' : v }}</span></template></td>
                <td><select class="field" :value="c.type" :disabled="c.out" :aria-label="`Type of ${c.name}`" @change="set(i, text($event) as Own)"><option v-for="[k, l] in TYPES" :key="k" :value="k">{{ l }}</option></select></td></tr></tbody></table>
          </div>
          <p v-if="!plan && !x.bad" class="small dim" role="status">Reading all of the file&hellip;</p>
          <template v-if="plan">
            <template v-if="plan.sample.length"><span class="fl">What it becomes <span class="dim">&middot; {{ count(plan.docs) }} in the file</span></span>
              <pre class="savesql docsample" :class="{ dim: x.planning }" v-html="coloured"></pre></template>
            <div class="importname">
              <label v-if="clashes" class="fl">If a document with the same _id is there<select v-model="there" class="field"><option v-for="[k, l] in THERE" :key="k" :value="k">{{ l }}</option></select></label>
              <label class="fl">If a document does not fit<select v-model="wrong" class="field"><option value="stop">Stop there</option><option value="skip">Leave it out</option></select></label>
            </div>
            <p v-if="plan.no" class="small brerr" role="status">{{ plan.no }}</p>
            <ul v-if="plan.say.length && !plan.no" class="copysay"><li v-for="s in plan.say" :key="s">{{ s }}</li></ul>
            <p v-if="!plan.no" class="dim small saysum">{{ isNew ? "If something fails, or you stop it, the new collection is removed again." : "MongoDB cannot take an import back. If something fails, or you stop it, the documents before that stay, and OwlShell says how many." }}</p>
          </template>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button v-if="x.bad && !plan && (separator !== null || encoding !== null)" type="button" class="plain" style="margin-right:auto" @click="read({ separator: null, encoding: null })">Undo that choice</button>
            <button type="button" class="plain" @click="close">Cancel</button><button class="solid" :disabled="!plan || !!plan.no || x.planning">{{ x.planning && plan ? "Looking\u2026" : "Import" }}</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
