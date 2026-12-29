<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import AgentButton from "../database/AgentButton.vue";
import PaneAgent from "../database/PaneAgent.vue";
import DocResults from "./DocResults.vue";
import Icon from "../../shared/Icon.vue";
import { askWrite, copySteps, databaseOf, docsOf, docViewOf, fieldsIn, loadCollections, moveQuery, runSteps, sampleSteps, setSteps, sqlDocs, state, stopDocs } from "../../store.ts";
import { changeOp, isWrite, MORE, newStep, nodeText, noteOf, readBody, STAGES } from "./steps.ts";
import { fieldsSeen } from "./mongosuggest.ts";
import { suggestStep } from "./mongostepsuggest.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DocNode, DocPage, DocSample, DocStep } from "../../../../types/db.ts";
import type { LocalGroup, QueryTab } from "../../../../types/state.ts";

// An aggregation, step by step, with what comes out of each beside it.
const props = defineProps<{ group: LocalGroup; tab: QueryTab }>();
const db = computed(() => databaseOf(props.group));
const live = computed(() => !!db.value?.link?.open && db.value.databases.includes(props.tab.database));
const docs = computed(() => sqlDocs(props.tab));
const view = computed(() => docViewOf(docs.value));
const body = computed(() => readBody(props.tab.sql));
const steps = computed(() => body.value.steps);
const side = ref<"steps" | "result">("steps");
// What an agent wrote is to be read, and not what the steps before it gave.
watch(() => props.tab.by, by => { if (by) side.value = "steps"; });
const have = computed(() => docsOf(props.group)?.in[props.tab.database]?.list || null);
watch([live, () => props.tab.database], () => { if (live.value && !have.value) loadCollections(props.group, props.tab.database); }, { immediate: true });
const writer = computed(() => { const l = steps.value.findLast(s => !s.off); return !!l && isWrite(l.op); });
const ops = (all: Record<string, unknown>) => Object.keys(all).filter(o => !isWrite(o) || !db.value?.readOnly);
const known = [...Object.keys(STAGES), ...Object.keys(MORE)];

const keep = (all: DocStep[]) => setSteps(props.group, props.tab, { ...body.value, steps: all });
const change = (i: number, s: DocStep) => keep(steps.value.map((x, k) => (k === i ? s : x)));
const from = (e: Event) => setSteps(props.group, props.tab, { ...body.value, collection: (e.target as HTMLSelectElement).value });
const box = ref<HTMLElement | null>(null);
async function add(op: string) {
  keep([...steps.value, newStep(op)]);
  await nextTick();
  box.value?.scrollTo(0, box.value.scrollHeight);
  const t = box.value?.querySelector<HTMLTextAreaElement>(".step:nth-last-child(2) textarea");
  t?.focus();
  // Where something has to be typed first.
  const at = t ? /"\$?"|\{ {2}\}/.exec(t.value) : null;
  if (t && at) { const p = at.index + (at[0].startsWith("{") ? 2 : at[0].length - 1); t.setSelectionRange(p, p); }
}
function move(i: number, by: number) { const all = [...steps.value]; [all[i], all[i + by]] = [all[i + by]!, all[i]!]; keep(all); }
function toggle(i: number) { const { off, ...s } = steps.value[i]!; change(i, off ? s : { ...s, off: true }); }
const cut = (i: number) => keep(steps.value.filter((_, k) => k !== i));

// ---- the samples. A moment after the typing stops, and the last answer counts. Each
// belongs to the text it was made of.
const sampling = ref(true), start = ref<DocNode[]>([]), out = ref<DocSample[]>([]), said = ref(""), busy = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined, turn = 0;
async function look() {
  const mine = ++turn;
  if (!live.value || !sampling.value || !body.value.collection) return;
  busy.value = true;
  const r = await sampleSteps(props.group, props.tab);
  if (mine !== turn) return;
  busy.value = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { said.value = r.error === "Stopped." ? "" : r.error; out.value = []; return; }
  said.value = ""; out.value = r.steps; start.value = r.start;
}
watch([() => props.tab.sql, () => props.tab.database, live, sampling], () => { turn++; busy.value = false; clearTimeout(timer); timer = setTimeout(look, 600); }, { immediate: true });
onBeforeUnmount(() => { turn++; clearTimeout(timer); });
const asPage = (d: DocNode[]) => ({ docs: d }) as DocPage;
function fieldsFor(i: number) {
  for (let k = i - 1; k >= 0; k--) { const o = out.value[k]; if (o && "docs" in o && !steps.value[k]?.off) return fieldsSeen(asPage(o.docs), []); }
  const seen = fieldsIn(props.group, props.tab.database, body.value.collection), ids = new Set(seen.map(f => JSON.stringify(f.path)));
  return [...seen, ...fieldsSeen(asPage(start.value), []).filter(f => !ids.has(JSON.stringify(f.path)))];
}
const suggest = (i: number) => (text: string, at: number, asked: boolean) => ({ now: suggestStep(steps.value[i]!.op, text, at, fieldsFor(i), have.value || [], asked), later: null });
const placeOf = (i: number, at: number) => { if (at < 0) return ""; const b = steps.value[i]!.text.slice(0, at).split("\n"); return `Line ${b.length}, character ${b.at(-1)!.length + 1}: `; };

const paint = (t: string) => highlightLines(t.split("\n"), "javascript").join("\n");
const rows = (t: string) => Math.max(1, Math.min(14, t.split("\n").length));
function run() {
  if (!live.value || !body.value.collection || view.value?.busy) return;
  if (writer.value) { askWrite(props.group, props.tab); return; }
  side.value = "result";
  runSteps(props.group, props.tab);
}
const copied = ref(false);
async function copy() { await copySteps(props.group, props.tab); copied.value = true; setTimeout(() => { copied.value = false; }, 1500); }
onMounted(async () => { await nextTick(); if (state.current === props.tab) box.value?.querySelector<HTMLElement>("textarea, .chips button")?.focus(); });
</script>

<template>
  <div class="qsplit">
  <div class="dbtable docpane" @keydown.ctrl.enter.prevent="run">
    <div class="dbtools">
      <button v-if="view?.busy" class="plain withicon" :disabled="!live" @click="stopDocs(group, docs)"><Icon name="stop" />Cancel</button>
      <button v-else class="solid withicon" :disabled="!live || !body.collection || (writer && db?.readOnly)" @click="run"><Icon name="play" />{{ writer ? "Run and write\u2026" : "Run" }}</button>
      <kbd>Ctrl Enter</kbd>
      <div v-if="view" class="segmented" role="group" aria-label="What to show">
        <button class="seg" :class="{ on: side === 'steps' }" :aria-pressed="side === 'steps'" @click="side = 'steps'">Steps</button>
        <button class="seg" :class="{ on: side === 'result' }" :aria-pressed="side === 'result'" @click="side = 'result'">Result</button>
      </div>
      <label class="dbin small dim">in <select class="field" :value="tab.database" aria-label="The database it runs in" :disabled="!!view?.busy" @change="moveQuery(group, tab, ($event.target as HTMLSelectElement).value)">
        <option v-if="!db?.databases.includes(tab.database)" :value="tab.database" disabled>{{ tab.database || "Choose one" }}</option>
        <option v-for="d in db?.databases" :key="d" :value="d">{{ d }}</option></select></label>
      <label class="dbin small dim">starts with <select class="field" :value="body.collection" aria-label="The collection it starts with" @change="from">
        <option v-if="!have?.some(c => c.name === body.collection)" :value="body.collection">{{ body.collection || "Choose one" }}</option>
        <option v-for="c in have" :key="c.name" :value="c.name">{{ c.name }}</option></select></label>
      <span class="grow1" />
      <span v-if="state.own || tab.lost" class="dim small cut" :title="tab.lost || ''">{{ state.own ? "Not kept when this window closes" : "Not kept after a restart" }}</span>
      <button class="plain" :disabled="!live" title="Copy it for mongosh" @click="copy">{{ copied ? "Copied" : "Copy" }}</button>
      <AgentButton :group="group" :tab="tab" :live="live" what="the steps" />
    </div>
    <template v-if="side === 'result' && view"><DocResults :group="group" :tab="docs" sql /></template>
    <template v-else>
      <div ref="box" class="docbox stepsbox">
        <section v-for="(s, i) in steps" :key="i" class="step" :class="{ off: s.off }">
          <div class="stepin">
            <div class="stephead"><b class="dim">{{ i + 1 }}</b>
              <select class="field mono" :value="s.op" :aria-label="`What step ${i + 1} does`" @change="change(i, changeOp(s, ($event.target as HTMLSelectElement).value))">
                <option v-if="!known.includes(s.op) || (isWrite(s.op) && db?.readOnly)">{{ s.op }}</option>
                <option v-for="o in ops(STAGES)" :key="o">{{ o }}</option><optgroup label="More"><option v-for="o in ops(MORE)" :key="o">{{ o }}</option></optgroup></select>
              <span class="small dim grow1 cut">{{ noteOf(s.op) }}</span>
              <button class="icon" :disabled="!i" title="Move up" :aria-label="`Move step ${i + 1} up`" @click="move(i, -1)"><Icon name="up" /></button>
              <button class="icon" :disabled="i === steps.length - 1" title="Move down" :aria-label="`Move step ${i + 1} down`" @click="move(i, 1)"><Icon name="down" /></button>
              <label class="cb small" :title="s.off ? 'It is left out' : 'Take the tick away to leave it out'"><input type="checkbox" :checked="!s.off" :aria-label="`Use step ${i + 1}`" @change="toggle(i)">On</label>
              <button class="icon" title="Remove" :aria-label="`Remove step ${i + 1}`" @click="cut(i)"><Icon name="x" /></button>
            </div>
            <div class="field askbox stepbox" :class="{ bad: !s.off && out[i] && 'error' in out[i]! }" :style="{ height: `${rows(s.text) * 20 + 10}px` }">
              <CodeEditor :model-value="s.text" :label="`Step ${i + 1}, ${s.op}`" :paint="paint" pairs :suggest="suggest(i)" @update:model-value="(t: string) => { if (t !== s.text) change(i, { ...s, text: t }); }" />
            </div>
          </div>
          <div v-if="sampling" class="stepout small" aria-live="polite">
            <p v-if="s.off" class="dim">Left out</p>
            <template v-else-if="out[i]">
              <p v-if="'wait' in out[i]!" class="dim">Waits for the step above</p>
              <p v-else-if="'writes' in out[i]!" class="dim">Writes only when you run it</p>
              <p v-else-if="'error' in out[i]!" class="stepbad">{{ placeOf(i, (out[i] as { at: number }).at) }}{{ (out[i] as { error: string }).error }}</p>
              <template v-else-if="'docs' in out[i]!">
                <p v-if="!(out[i] as { docs: DocNode[] }).docs.length" class="dim">Nothing comes out</p>
                <pre v-for="(d, k) in (out[i] as { docs: DocNode[] }).docs" :key="k" v-html="paint(nodeText(d))" />
                <p v-if="(out[i] as { more: boolean }).more" class="dim">and more</p>
              </template>
            </template>
            <p v-else class="dim">{{ busy ? "Reading\u2026" : "" }}</p>
          </div>
        </section>
        <div class="addstep"><span class="small dim">{{ steps.length ? "Add a step" : "Choose the first step" }}</span>
          <span class="chips"><button v-for="o in ops(STAGES)" :key="o" class="plain small mono" :title="noteOf(o)" @click="add(o)">{{ o }}</button></span></div>
      </div>
      <div class="dbtools dbfoot">
        <label class="cb small"><input v-model="sampling" type="checkbox">Show what comes out of each step</label>
        <span class="grow1 dim small">{{ said || (sampling ? "From the first 1,000 documents, so totals here are not the real ones. Run uses them all." : "") }}</span>
      </div>
    </template>
  </div>
  <PaneAgent v-if="tab.agent" :group="group" :tab="tab" :agent="tab.agent" :key="tab.agent.id" />
  </div>
</template>
