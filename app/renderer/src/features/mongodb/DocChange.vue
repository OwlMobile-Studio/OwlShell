<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import MongoField from "./MongoField.vue";
import { closeChange, databaseOf, fieldsIn, fullName, lookAt, runChange, showChange, stopChange, ui } from "../../store.ts";
import { ageOf, blocked, many, secondsOf, UNIT } from "./docmade.ts";
import { suggestMongo } from "./mongosuggest.ts";
import { highlightLines } from "../../shared/hl.ts";
import { hostName } from "../database/databases.ts";

// One change to a collection: a form where there is something to fill in, what it does
// to the documents that are there, and the command.
const x = computed(() => ui.docChange), w = computed(() => x.value!.wish), p = computed(() => x.value?.plan || null);
const every = ref<string | number>(""), unit = ref("day"), n = ref(0);
watch(() => x.value?.key, () => { every.value = ""; unit.value = "day"; }, { flush: "sync" });
watch([every, unit], () => { if (x.value?.wish.do === "index") x.value.wish.expires = secondsOf(every.value, unit.value); });
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => (x.value?.form ? JSON.stringify(x.value.wish) : null), s => { clearTimeout(timer); if (s === null || !x.value) return; x.value.plan = null; timer = setTimeout(showChange, 200); }, { immediate: true });
const suggest = (part: "sort" | "filter") => (text: string, at: number, asked: boolean) => ({ now: suggestMongo(text, at, part, x.value ? fieldsIn(x.value.group, x.value.database, x.value.wish.collection) : [], asked), later: null });
const empty = computed(() => { const v = w.value; return v.do === "create" ? !v.collection.trim() : v.do === "index" && !v.keys.trim(); });
const titles = computed(() => { const v = w.value, c = v.collection; return { create: `New collection in ${x.value!.database}`, index: `Add an index to ${c}`, dropIndex: `Remove the index ${v.do === "dropIndex" ? v.name : ""}?`, rules: `Save the rules of ${c}?`, empty: `Delete all documents in ${c}?`, drop: `Drop ${c}?` }[v.do]; });
const button = computed(() => {
  const v = w.value;
  if (x.value!.busy === "run") return "Working\u2026";
  if (x.value!.busy === "look") return "Looking\u2026";
  return { create: "Create collection", index: p.value?.goes ? "Add index and delete them" : p.value?.goes === null || p.value?.doubles === null ? "Add index anyway" : "Add index", dropIndex: "Remove index", rules: "Save rules", empty: "Delete all", drop: "Drop collection" }[v.do];
});
const go = () => { if (!x.value || empty.value || blocked(p.value)) return; if (p.value) runChange(); else lookAt(); };
const close = () => { if (x.value?.busy === "run") n.value++; else closeChange(); };
const coloured = computed(() => highlightLines((x.value?.shown || "").split("\n"), "javascript").join("\n"));
const guess = computed(() => (p.value?.guess ? "about " : ""));
</script>

<template>
  <BaseDialog :key="n" id="docchange" keep label="Change a collection" :open="!!x" @close="close">
    <form v-if="x" method="dialog" @submit.prevent="go">
      <div class="dhead"><h2>{{ titles }}</h2></div>
      <div class="dbody">
        <fieldset v-if="x.form && !x.over" class="chform" :disabled="!!x.busy">
          <template v-if="w.do === 'create'">
            <label class="fl">Name<input v-model="w.collection" class="field" autofocus autocomplete="off" spellcheck="false"></label>
            <label class="fl">Kind<select v-model="w.kind" class="field"><option value="collection">Ordinary</option><option value="capped">Capped: a fixed size</option><option value="timeseries">Time series</option></select></label>
            <template v-if="w.kind === 'capped'"><label class="fl">Size in MB<input v-model="w.mb" class="field" type="number" min="1" step="any"></label><p class="dim small">When it is full, the oldest documents go. An ordinary one cannot be made of it here later.</p></template>
            <template v-else-if="w.kind === 'timeseries'"><label class="fl">Field with the time<input v-model="w.time" class="field" autocomplete="off" spellcheck="false" placeholder="at"></label>
              <label class="fl">Field that says what it is of, if there is one<input v-model="w.meta" class="field" autocomplete="off" spellcheck="false" placeholder="sensor"></label><p class="dim small">Good for measurements. Neither can be changed later.</p></template>
            <p v-else class="dim small">It needs no columns. Each document brings its own fields.</p>
          </template>
          <template v-else-if="w.do === 'index'">
            <div class="fl"><span>Fields</span><MongoField v-model="w.keys" label="Fields" hint="{ status: 1, price: -1 }" :bad="false" :suggest="suggest('sort')" @run="go" /></div>
            <label class="cb"><input v-model="w.unique" type="checkbox"><span>Unique: no two documents may have the same value</span></label>
            <div class="fl"><span>Delete documents by age, if the field is a date</span><span class="chage"><input v-model="every" class="field" type="number" min="0" step="any" placeholder="never" aria-label="How long they stay"><select v-model="unit" class="field" aria-label="Unit"><option v-for="(_, u) in UNIT" :key="u" :value="u">{{ u }}s</option></select><span class="dim small">after the date in it</span></span></div>
            <div class="fl"><span>Only for documents that match, if not for all</span><MongoField v-model="w.partial" label="Only for documents that match" hint="{ status: &quot;open&quot; }" :bad="false" :suggest="suggest('filter')" @run="go" /></div>
          </template>
        </fieldset>
        <div v-if="p" class="saysum chsays">
          <p v-if="p.goes" class="dbbad">{{ many(p.goes) }} {{ p.goes === 1 ? "is" : "are" }} older than that already. The server deletes {{ p.goes === 1 ? "it" : "them" }} within minutes, and goes on doing so. This cannot be undone.</p>
          <p v-else-if="p.goes === null" class="dbbad">It took too long to count how many documents are older than that. The server deletes all of them within minutes. This cannot be undone.</p>
          <div v-if="p.doubles?.count" class="dbbad">{{ many(p.doubles.count, "value") }} {{ p.doubles.count === 1 ? "is" : "are" }} in more than one document, so it cannot be unique yet:<pre>{{ p.doubles.some.map(d => `${d.key}  in ${d.n.toLocaleString()} documents`).join("\n") }}{{ p.doubles.count > p.doubles.some.length ? "\nand more" : "" }}</pre></div>
          <p v-else-if="p.doubles === null">OwlShell could not look for values that are there twice. If there are any, the server refuses the index, and nothing changes.</p>
          <template v-if="w.do === 'dropIndex' && p.index">
            <p>{{ p.index.used?.n ? `It was used ${many(p.index.used.n, "time")} on this server since ${new Date(p.index.used.since).toLocaleDateString()}. Queries that use it get slower.` : "Queries that use it get slower." }}{{ p.index.unique ? " Two documents may have the same value after that." : "" }}{{ p.index.expires !== null ? ` Documents are not deleted ${ageOf(p.index.expires)} any more.` : "" }} The documents stay.</p></template>
          <template v-if="w.do === 'rules'">
            <div v-if="p.breaks?.count" class="dbbad">{{ many(p.breaks.count) }} here {{ p.breaks.count === 1 ? "breaks" : "break" }} these rules:<pre>{{ p.breaks.some.map(i => `_id: ${i}`).join("\n") }}{{ p.breaks.count > p.breaks.some.length ? "\nand more" : "" }}</pre>They stay as they are. {{ p.level === "strict" && w.action !== "warn" ? "Changing one is only accepted if it fits afterwards." : "" }}</div>
            <p v-else-if="p.breaks === null">It took too long to look for documents that break them. Those stay as they are.</p>
            <p v-else-if="w.text.trim()">Every document here fits these rules.</p><p v-else>Any document is accepted after that.</p></template>
          <p v-if="w.do === 'empty' || w.do === 'drop'" class="dbbad">{{ p.count == null ? (w.do === "drop" ? "It goes, and what is in it." : "All documents in it go.") : p.count === 0 ? "There are no documents in it." : `${guess}${many(p.count)} ${p.count === 1 ? "goes" : "go"}.` }}{{ w.do === "drop" && p.count != null ? " Its indexes and rules go too." : w.do === "empty" ? " Its indexes and rules stay." : "" }} This cannot be undone.<template v-if="p.views"> {{ p.views.join(", ") }} {{ p.views.length === 1 ? "reads" : "read" }} from it, and will show nothing of it.</template></p>
          <p class="dim small">It runs on <b>{{ fullName(x.group) }}</b> ({{ hostName(databaseOf(x.group)) }}), in {{ x.database }}.</p>
        </div>
        <div v-if="x.bad && !empty" class="dbbad saysum" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
        <pre v-if="x.shown && !x.over" class="savesql" v-html="coloured" />
        <p v-else-if="x.busy" class="dim" role="status">Looking&hellip;</p>
        <div class="acts">
          <button v-if="x.busy" type="button" class="plain" @click="stopChange">Stop</button>
          <button v-else type="button" class="plain" :autofocus="!x.form" @click="close">{{ x.over ? "Close" : "Cancel" }}</button>
          <button v-if="!x.over && (x.form || p)" class="solid" :disabled="!!x.busy || empty || blocked(p)">{{ button }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
