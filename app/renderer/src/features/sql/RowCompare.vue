<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { compareRows, connectDatabase, groupAt, isLive, openRowApply, rowsOf, seeRow, showRows, stopRows, whyNoRowApply, whyNoRows } from "../../store.ts";
import { brief } from "./dbvalues.ts";
import { ROW_PAGE } from "../../../../db/rules.ts";
import type { DbCell, RowDiff, RowKind } from "../../../../types/db.ts";
import type { CompareTab, LocalGroup } from "../../../../types/state.ts";

// The rows that differ between two tables. A value that changed shows both, the
// source first, and all of them open beside the rows.
const props = defineProps<{ group: LocalGroup; tab: CompareTab; live: boolean }>();
const KINDS: [RowKind, string][] = [["changed", "Changed"], ["here", "Only in source"], ["there", "Only in destination"]];
const view = computed(() => rowsOf(props.tab)), n = (x: number) => x.toLocaleString("en");
const other = computed(() => groupAt(props.tab.there));
const why = computed(() => (props.live ? whyNoRows({ group: props.group.id, database: props.tab.database, schema: props.tab.schema }, props.tab.there) : ""));
const page = computed(() => (view.value?.shown?.kind === props.tab.show ? view.value.shown.page : null));
const read = computed(() => view.value?.step.read.map(n).join(" and ") || "");
const done = computed(() => view.value?.done || null);

// Which columns: another choice needs the rows to be read again.
const choosing = ref(false);
const all = computed(() => done.value?.all || []);
const changed = computed(() => !!done.value && view.value!.without.join("\0") !== props.tab.without.join("\0"));
const flip = (c: string) => { const l = props.tab.without; props.tab.without = l.includes(c) ? l.filter(x => x !== c) : all.value.filter(x => x === c || l.includes(x)); };
const noApply = computed(() => whyNoRowApply(props.group, props.tab));
const go = () => compareRows(props.group, props.tab);

const cell = (r: RowDiff, i: number): { was: DbCell; now?: DbCell } => (r.off.includes(i) ? { was: r.here![i], now: r.there![i] } : { was: (r.here || r.there)![i] });
const dimmed = (c: DbCell) => (c === null ? "null" : brief(c).plain ? "" : "blob");
const say = computed(() => {
  const v = view.value;
  if (!v) return "";
  if (v.busy) return `Reading\u2026 ${read.value} rows so far`;
  const s = v.step;
  if (v.stopped) return `Stopped after ${read.value} rows, so there can be more`;
  return `${s.changed + s.here + s.there ? "" : "No differences \u00b7 "}${n(s.same)} the same \u00b7 ${read.value} rows read`;
});
const count = computed(() => view.value?.step[props.tab.show] || 0);
const range = computed(() => { const p = page.value, from = (view.value?.page || 0) * ROW_PAGE; return p?.rows.length ? `Rows ${n(from + 1)} to ${n(from + p.rows.length)} of ${count.value > p.kept && !view.value?.busy ? `the first ${n(p.kept)}` : n(count.value)}` : ""; });

const see = (row: number, column: number) => seeRow(props.tab, { row, column });
function key(e: KeyboardEvent) {
  const p = page.value, at = view.value?.at;
  if (!p?.rows.length) return;
  if (e.key === "Escape") { if (at) { seeRow(props.tab, null); e.preventDefault(); } return; }
  const by = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key];
  if (!by) return;
  e.preventDefault();
  const to = at ? { row: Math.max(0, Math.min(p.rows.length - 1, at.row + by[0])), column: Math.max(0, Math.min(p.columns.length - 1, at.column + by[1])) } : { row: 0, column: 0 };
  see(to.row, to.column);
  (e.currentTarget as HTMLElement).querySelectorAll("tbody tr")[to.row]?.children[to.column]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
const opened = computed(() => {
  const v = view.value, c = v?.at && page.value?.columns[v.at.column];
  if (!v?.at || !v.value || !c) return null;
  const sides = ([["Source", v.value.here], ["Destination", v.value.there]] as const).flatMap(([name, x]) => (x ? [{ name, ...x, left: x.size - (x.text?.length || 0) }] : []));
  const same = sides.length === 2 && !page.value!.rows[v.at.row]?.off.includes(v.at.column);
  if (same || sides.length < 2) return { c, sides: sides.slice(0, 1).map(x => ({ ...x, name: same ? "Both" : x.name, parts: [x.text || "", "", ""] })) };
  // What they begin and end with alike, so that the rest can be marked.
  const [a, b] = sides.map(x => x.text || ""), most = Math.min(a.length, b.length), cut = sides.some(x => x.left > 0);
  let head = 0, tail = 0;
  while (head < most && a[head] === b[head]) head++;
  while (!cut && tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { c, sides: sides.map((x, i) => { const t = [a, b][i]; return { ...x, parts: [t.slice(0, head), t.slice(head, t.length - tail), t.slice(t.length - tail)] }; }) };
});
const panel = ref<HTMLElement | null>(null);
watch(opened, async () => { await nextTick(); panel.value?.querySelectorAll("mark").forEach(m => m.scrollIntoView({ block: "nearest" })); });
</script>

<template>
  <div v-if="!view || view.error || view.no" class="dbnone">
    <div v-if="!live && !view" class="dbrun"><span class="dim">{{ !other ? "The other group is gone." : isLive(tab.there) ? "Connect to compare again." : `${other.name} is not connected.` }}</span>
      <button v-if="other && !isLive(tab.there)" class="solid" @click="connectDatabase(other)">Connect to {{ other.name }}</button></div>
    <div v-else-if="view?.error" class="dbrun"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div><button v-if="live" class="plain" @click="go">Compare again</button></div>
    <div v-else-if="view?.no" class="dbrun"><span role="status">{{ view.no }}</span><button v-if="live" class="plain" @click="go">Compare again</button></div>
    <div v-else-if="why" class="dbrun"><span class="dim">{{ why }}</span></div>
    <div v-else class="dbrun"><span class="dim">Reads all rows of both tables, and changes nothing.</span><button class="solid" @click="go">Compare rows</button></div>
  </div>
  <template v-else>
    <div class="dbtools">
      <div class="segmented" role="group" aria-label="Which rows">
        <button v-for="[k, l] in KINDS" :key="k" class="seg" :class="{ on: tab.show === k }" :aria-pressed="tab.show === k" @click="showRows(tab, k)">{{ l }} ({{ n(view.step[k]) }})</button>
      </div>
      <span class="grow1" />
      <button v-if="all.length" class="plain" :class="{ on: choosing }" :aria-expanded="choosing" @click="choosing = !choosing">Columns: {{ all.length - tab.without.length }} of {{ all.length }}</button>
      <button v-if="done && !view.busy" class="plain" :disabled="!!noApply" :title="noApply" @click="openRowApply(group, tab)">Apply&hellip;</button>
      <button v-if="view.busy" class="plain" :disabled="view.stopped" @click="stopRows(tab)">{{ view.stopped ? "Stopping\u2026" : "Stop" }}</button>
      <button v-else-if="changed" class="solid" :disabled="!live" @click="go">Compare again</button>
      <button v-else class="icon" :disabled="!live" title="Compare again" aria-label="Compare again" @click="go"><Icon name="rerun" /></button>
    </div>
    <div v-if="choosing && all.length" class="dbtools dbchips small">
      <span class="dim">Compare</span>
      <div class="exportcols rowcols" role="group" aria-label="Columns to compare"><button v-for="c in all" :key="c" class="seg" :class="{ on: !tab.without.includes(c) }" :aria-pressed="!tab.without.includes(c)" @click="flip(c)">{{ c }}</button></div>
    </div>
    <div v-if="done?.say.length" class="dbtools dbchips small dim"><span class="cmpsaid">{{ done.say.join(" ") }}</span></div>
    <div class="dbsplit">
      <div class="gridbox" tabindex="0" aria-label="Rows that differ" @keydown="key">
        <p v-if="!page?.rows.length" class="dbempty dim" role="status">{{ view.busy ? "None so far\u2026" : view.stopped ? "None were found before it was stopped." : "There are none." }}</p>
        <table v-else class="grid rowcmp">
          <thead><tr><th v-for="c in page.columns" :key="c.name" :class="{ digits: c.kind === 'number' }" :title="c.there ? `${c.type} in the source, ${c.there} in the destination` : c.type">{{ c.name }}<Icon v-if="c.key" name="key" class="hint" /></th></tr></thead>
          <tbody>
            <tr v-for="(r, i) in page.rows" :key="i">
              <td v-for="(c, j) in page.columns" :key="c.name" :class="{ digits: c.kind === 'number', ch: r.off.includes(j), sel: view.at?.row === i && view.at.column === j }" @click="see(i, j)">
                <template v-for="x in [cell(r, j)]" :key="0"><span :class="[dimmed(x.was), { was: x.now !== undefined, side: x.now !== undefined }]">{{ brief(x.was).text }}</span><template v-if="x.now !== undefined"><span class="dim" aria-label="became"> &rarr; </span><span class="side" :class="dimmed(x.now)">{{ brief(x.now).text }}</span></template></template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="opened" class="dbvalue" role="region" :aria-label="`Value of ${opened.c.name}`">
        <div class="dbtools"><b class="grow1">{{ opened.c.name }}</b><span class="dim small">{{ opened.c.type }}</span><button class="icon" title="Close" aria-label="Close" @click="seeRow(tab, null)"><Icon name="x" /></button></div>
        <div ref="panel" class="rowvals"><section v-for="x in opened.sides" :key="x.name"><h3 class="small dim">{{ x.name }}</h3><span v-if="x.text === null" class="null">NULL</span><span v-else-if="!x.text" class="dim small">Empty</span><pre v-else>{{ x.parts[0] }}<mark v-if="x.parts[1]">{{ x.parts[1] }}</mark>{{ x.parts[2] }}</pre>
          <p v-if="x.left > 0" class="dim small">{{ n(x.left) }} more characters are not shown. All of it was compared.</p></section></div>
      </div>
    </div>
    <div class="dbtools dbfoot small dim">
      <span class="grow1" role="status">{{ say }}</span><span v-if="range">{{ range }}</span>
      <template v-if="page && (view.page || page.kept > ROW_PAGE)">
        <button class="plain" :disabled="!view.page" @click="showRows(tab, tab.show, view.page - 1)">Previous</button>
        <button class="plain" :disabled="(view.page + 1) * ROW_PAGE >= page.kept" @click="showRows(tab, tab.show, view.page + 1)">Next</button>
      </template>
    </div>
  </template>
</template>
