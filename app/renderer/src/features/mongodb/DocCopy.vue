<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import TargetFields from "../database/TargetFields.vue";
import { againDocCopy, closeDocCopy, connectDatabase, groupAt, nameAt, openCollection, planDocCopy, runDocCopy, stopDocCopy, ui, unsavedDocs } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { usePick } from "../database/target.ts";
import type { DocCopyWish } from "../../../../types/db.ts";

// Where collections are copied to, what is done with those already there, and then how
// far it is. The counterpart of CopyDialog.
const x = computed(() => ui.docCopying), p = usePick(() => (x.value ? { group: x.value.group, database: x.value.database, schema: x.value.database } : null), { writable: true, docs: true });
const on = ref<string[]>([]), to = ref(""), what = ref<DocCopyWish["what"]>("both"), there = ref<"skip" | "add">("skip"), same = ref<DocCopyWish["same"]>("stop"), turn = ref(0);
const WHAT = [["both", "Everything"], ["made", "Indexes and rules"], ["docs", "Documents only"]] as const, THERE = [["skip", "Skip it"], ["add", "Add the documents"]] as const, SAME = [["stop", "Copy nothing"], ["skip", "Skip it"], ["replace", "Replace it"]] as const;
const from = computed(() => (x.value ? { group: x.value.group.id, database: x.value.database, schema: x.value.database } : null));
const one = computed(() => x.value?.collection ?? null), kind = computed(() => (one.value === null ? null : x.value?.list[0]?.kind || "collection"));
const old = computed(() => p.collections.find(o => o.name === to.value.trim()));

watch(x, v => { if (!v) return; on.value = v.list.map(o => o.name); what.value = "both"; there.value = "skip"; same.value = "stop"; });
// A name that is free, when it stays in its own database.
watch([x, () => p.collections], () => {
  const n = one.value;
  if (n === null) return;
  let name = n;
  if (p.itself) for (let i = 1; p.collections.some(o => o.name === name); i++) name = `${n}_copy${i > 1 ? i : ""}`;
  to.value = name;
});
const wish = computed((): DocCopyWish | null => (!x.value || !from.value || !p.at ? null : {
  from: { group: from.value.group, database: from.value.database }, to: { group: p.at.group, database: p.at.database }, fresh: p.isNew, what: what.value,
  items: one.value !== null ? [{ from: one.value, to: to.value.trim() }] : on.value.map(n => ({ from: n, to: n })), there: one.value !== null ? "stop" : there.value, same: same.value }));
// A view has no documents of its own, and in a new database there is nothing to add them to.
const kinds = computed(() => (kind.value === "view" ? [] : WHAT.filter(([k]) => k !== "docs" || !p.isNew)));
watch(() => p.isNew, v => { if (v && what.value === "docs") what.value = "both"; });
// Only what differs is worth asking for again, and not with every letter.
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => JSON.stringify([wish.value, turn.value]), () => { clearTimeout(timer); if (!x.value || x.value.running || x.value.answer) return; planDocCopy(null); timer = setTimeout(() => planDocCopy(wish.value), 200); });

const plan = computed(() => x.value?.plan || null), work = computed(() => plan.value?.items.filter(i => i.as !== "skip") || []);
const count = (n: number, w = "document") => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const noteOf = (n: string) => { const i = plan.value?.items.find(v => v.from === n); return !i ? "" : i.as === "new" && i.about !== null ? `about ${count(i.about)}` : i.note; };
const say = computed(() => [...(plan.value?.say || []), ...(x.value && what.value !== "made" && unsavedDocs(x.value.group, x.value.database, work.value.map(i => i.from)) ? ["Your changes that are not saved are not copied."] : [])]);
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines((plan.value?.commands || "").split("\n"), "javascript").join("\n"));
const all = computed({ get: () => on.value.length === x.value?.list.length, set: v => { on.value = v ? x.value!.list.map(o => o.name) : []; } });

const run = computed(() => x.value?.running || null), answer = computed(() => x.value?.answer || null);
// How many there are is a guess of the server's, so it never gets to the end by itself.
const part = computed(() => { const r = run.value; return r ? Math.min(100, (r.nth + (r.doing === "indexes" ? 0.98 : r.about ? Math.min(0.98, r.docs / r.about) * (r.doing === "check" ? 0 : 1) : 0)) / Math.max(1, r.of) * 100) : 0; });
const far = computed(() => {
  const r = run.value;
  if (!r) return "";
  if (r.stopping) return "Stopping, and removing what is new\u2026";
  const nth = r.of > 1 ? `, ${r.nth + 1} of ${r.of}` : "";
  return !r.name ? "Starting\u2026" : r.doing === "check" ? `Looking which are there already: ${count(r.docs)}\u2026` : r.doing === "indexes" ? `Making the indexes of ${r.name}${nth}\u2026` : `${count(r.docs)}${r.about ? ` of about ${r.about.toLocaleString("en")}` : ""} of ${r.name}${nth}`;
});
const title = computed(() => (answer.value ? ("done" in answer.value ? "Copied" : answer.value.left.length || answer.value.stays.length ? "Partly copied" : "Not copied") : run.value ? "Copying" : one.value !== null ? `Copy ${one.value} to` : "Copy collections to"));
const wishTo = computed(() => { const t = x.value?.wish?.to; return t ? { ...t, schema: t.database } : p.at; });
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value) n.value++; else closeDocCopy(); }
function again() { againDocCopy(); turn.value++; }
function show() {
  const at = wishTo.value, g = at && groupAt(at), name = to.value.trim();
  closeDocCopy();
  if (at && g) openCollection(g, at.database, name);
}
</script>

<template>
  <BaseDialog :key="n" id="doccopy" keep label="Copy collections" :open="!!x" @close="close">
    <form v-if="x && from" method="dialog" @submit.prevent="runDocCopy">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ nameAt(from, one) }}</b></dd><dt class="dim">Destination</dt><dd><b v-if="wishTo" class="mono">{{ nameAt(wishTo, one !== null ? to.trim() : null) }}</b></dd></dl>
        <template v-if="run">
          <div class="prog" role="progressbar" :aria-valuenow="Math.round(part)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${part}%` }"></i></div>
          <p class="small dim" role="status">{{ far }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopDocCopy">Stop</button></div>
        </template>
        <template v-else-if="answer">
          <p v-if="'done' in answer" role="status">{{ what === "made" ? `${count(answer.done.made, "collection")} made, without documents.` : `${count(answer.done.added)} added${answer.done.replaced ? `, ${answer.done.replaced.toLocaleString("en")} replaced` : ""}${answer.done.skipped ? `, ${answer.done.skipped.toLocaleString("en")} skipped` : ""}${one === null ? `, in ${count(answer.done.made + answer.done.into, "collection")}` : ""}.` }}</p>
          <div v-else class="dbbad" role="alert">{{ answer.failed.error }}<pre v-if="answer.failed.detail">{{ answer.failed.detail }}</pre>
            <p v-for="l in answer.left" :key="l.name">{{ count(l.docs) }} {{ l.docs === 1 ? "is" : "are" }} in {{ l.name }} now, and {{ l.docs === 1 ? "stays" : "stay" }} there.</p>
            <p v-if="answer.unsure">The connection was cut. {{ work.some(i => i.as === "add") ? "Up to 1,000 documents more can be in. " : "" }}Look before you try again.</p>
            <p v-if="answer.stays.length">OwlShell could not tidy up. {{ answer.stays.length === 1 ? "This new collection" : "These new collections" }} may still be there, with a part of the documents: <b class="mono">{{ answer.stays.join(", ") }}</b></p>
            <p v-else-if="!answer.left.length && !answer.unsure">Nothing was copied. The destination is as it was.</p>
          </div>
          <div class="acts"><button type="button" class="plain" @click="close">Close</button><button v-if="one !== null && 'done' in answer" type="button" class="solid" autofocus @click="show">Open {{ to.trim() }}</button><button v-else-if="'failed' in answer" type="button" class="plain" @click="again">Change the settings</button></div>
        </template>
        <template v-else>
          <div v-if="one === null" class="matchlist">
            <label class="cb"><input type="checkbox" v-model="all" :indeterminate="on.length > 0 && !all"><span><b>All collections and views</b></span><small class="dim">{{ on.length }} of {{ x.list.length }}</small></label>
            <label v-for="o in x.list" :key="o.name" class="cb"><input type="checkbox" v-model="on" :value="o.name"><span class="mono">{{ o.name }}</span><small class="dim">{{ on.includes(o.name) ? noteOf(o.name) : "" }}</small></label>
          </div>
          <TargetFields :pick="p"><label v-if="one !== null" class="fl wide">{{ kind === "view" ? "View name" : "Collection name" }}<input class="field" v-model="to" autocomplete="off" spellcheck="false"></label></TargetFields>
          <template v-if="p.since !== null">
            <template v-if="kinds.length"><span class="fl">What to copy</span>
              <div class="segmented" role="group" aria-label="What to copy"><button v-for="[k, l] in kinds" :key="k" type="button" class="seg" :class="{ on: what === k }" :aria-pressed="what === k" @click="what = k">{{ l }}</button></div></template>
            <template v-if="one !== null && what === 'docs' && old && old.kind === 'collection'">
              <span class="fl">If an _id is already there <span v-if="plan?.old != null" class="dim">&middot; {{ to.trim() }} has about {{ count(plan.old) }}</span></span>
              <div class="segmented" role="group" aria-label="If an _id is already there"><button v-for="[k, l] in SAME" :key="k" type="button" class="seg" :class="{ on: same === k }" :aria-pressed="same === k" @click="same = k">{{ l }}</button></div>
            </template>
            <template v-if="one === null && what !== 'made' && !p.isNew">
              <span class="fl">If a collection is already there</span>
              <div class="segmented" role="group" aria-label="If a collection is already there"><button v-for="[k, l] in THERE" :key="k" type="button" class="seg" :class="{ on: there === k }" :aria-pressed="there === k" @click="there = k">{{ l }}</button></div>
            </template>
            <p v-if="plan?.no" class="small brerr" role="status">{{ plan.no }}</p>
            <p v-else-if="!plan && !x.bad" class="small dim" role="status">{{ p.busy || x.planning || wish ? "Looking at both sides\u2026" : p.isNew ? "Give the new database a name." : !p.database ? "No database is chosen for that group yet." : "" }}</p>
            <template v-if="plan && !plan.no">
              <p class="dim small saysum">Commands that will run on <b>{{ wishTo ? nameAt(wishTo) : "" }}</b></p>
              <pre class="savesql" v-html="coloured"></pre>
              <ul v-if="say.length" class="copysay"><li v-for="s in say" :key="s">{{ s }}</li></ul>
            </template>
          </template>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts">
            <button type="button" class="plain" @click="close">Cancel</button>
            <button v-if="p.since === null && p.other" type="button" class="solid withicon" :disabled="p.link?.busy" @click="connectDatabase(p.other)"><Icon :name="p.link?.busy ? 'running' : 'plug'" :class="{ spins: p.link?.busy }" />{{ p.link?.busy ? "Connecting\u2026" : "Connect" }}</button>
            <button v-else class="solid" :disabled="!plan || !!plan.no || x.planning">Copy{{ one === null && work.length ? ` ${count(work.length, "collection")}` : "" }}</button>
          </div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
