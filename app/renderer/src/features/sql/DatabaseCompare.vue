<script setup lang="ts">
import { computed, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import RowCompare from "./RowCompare.vue";
import RowList from "./RowList.vue";
import { databaseOf, openDocMatch, whyNoDocMatch, lockedSide, openMatch, whyNoMatch, compareOf, connectDatabase, groupAt, isLive, nameAt, rowListOf, rowsOf, runCompare, stopCompare } from "../../store.ts";
import type { CompareItem } from "../../shared/store/state.ts";
import type { CompareTab, LocalGroup } from "../../../../types/state.ts";

// Two schemas side by side: every table with how much of it differs, and one of
// them with each column and index.
const props = defineProps<{ group: LocalGroup; tab: CompareTab }>();
const here = computed(() => ({ group: props.group.id, database: props.tab.database, schema: props.tab.schema }));
const view = computed(() => compareOf(props.tab));
const live = computed(() => isLive(here.value) && isLive(props.tab.there));
const other = computed(() => groupAt(props.tab.there));
// Asked only for their rows, how they are made is not read by itself.
watch(live, on => { if (on && !view.value && props.tab.what !== "rows") runCompare(props.group, props.tab); }, { immediate: true });

// The same page for collections of MongoDB, which have rules in the place of columns.
const docs = computed(() => databaseOf(props.group)?.engine === "mongodb"), noMatch = (into: "there" | "here") => (docs.value ? whyNoDocMatch(props.group, props.tab, into) : whyNoMatch(props.group, props.tab));
const why = computed(() => { const a = noMatch("there"); return a && noMatch("here"); });
const apply = () => (docs.value ? openDocMatch : openMatch)(props.group, props.tab, noMatch("there") || (!docs.value && lockedSide(props.group, props.tab, "there") && !lockedSide(props.group, props.tab, "here")) ? "here" : "there");
const HEAD = computed(() => (docs.value ? ["collection or view", "indexes that differ", "other differences", ""] : ["table or view", "columns that differ", "indexes that differ", ""]));
const rows = computed(() => (props.tab.one && !docs.value ? rowsOf(props.tab) : null)), atRows = computed(() => !docs.value && props.tab.side === "rows");
const found = computed(() => { const s = rows.value?.step; return s ? s.changed + s.here + s.there : 0; });
const tables = computed(() => (props.tab.one ? 0 : rowListOf(props.tab)?.items.filter(i => i.here === null || i.there === null || (i.step && i.step.changed + i.step.here + i.step.there)).length || 0));
const nameOf = (i: CompareItem) => i.here ?? i.there ?? "";
const items = computed(() => view.value?.items || []);
const one = computed(() => (props.tab.one ? items.value[0] : items.value.find(i => nameOf(i) === props.tab.on)) || null);
const off = (i: CompareItem) => i.parts?.filter(p => !p.same).length || 0;
const only = (i: CompareItem) => i.here === null || i.there === null;
const differs = (i: CompareItem) => only(i) || !!i.error || off(i) > 0;
const read = computed(() => items.value.filter(i => only(i) || i.parts || i.error).length);
const wrong = computed(() => items.value.filter(differs).length);
const shown = computed(() => (props.tab.all ? items.value : items.value.filter(differs)));
const parts = computed(() => (one.value?.parts || []).filter(p => props.tab.all || !p.same));
const count = (i: CompareItem, kind: "column" | "index" | "other") => i.parts?.filter(p => (kind === "other" ? p.kind !== "index" && p.kind !== "kind" : p.kind === kind) && !p.same).length || "";
const more = (i: CompareItem) => (i.error ? i.error : !i.parts ? "\u2026" : i.parts.some(p => p.kind === "kind") ? (docs.value ? "of another kind on each side" : "a table on one side, a view on the other") : i.parts.some(p => p.kind === "query" && !p.same) ? "the query differs" : off(i) ? "" : "same");
const foot = computed(() => {
  if (one.value) return one.value.parts ? (off(one.value) ? `${off(one.value)} difference${off(one.value) === 1 ? "" : "s"}` : "No differences") : "";
  const n = items.value.length;
  return view.value?.busy ? `${read.value} of ${n} read` : read.value < n ? `Stopped after ${read.value} of ${n}` : wrong.value ? `${wrong.value} of ${n} differ` : `All ${n} are the same`;
});
</script>

<template>
  <div class="dbtable">
    <div class="dbtools">
      <button v-if="one && !tab.one && !atRows" class="plain" @click="tab.on = null">{{ docs ? "All collections" : "All tables" }}</button>
      <b v-if="(one && !atRows) || tab.one">{{ one ? nameOf(one) : tab.one?.here }}</b>
      <div v-if="!docs && (tab.one || !one || atRows)" class="segmented" role="group" aria-label="What is compared">
        <button class="seg" :class="{ on: !atRows }" :aria-pressed="!atRows" @click="tab.side = 'structure'">Structure{{ tab.one ? (one?.parts && off(one) ? ` (${off(one)})` : "") : wrong ? ` (${wrong})` : "" }}</button>
        <button class="seg" :class="{ on: atRows }" :aria-pressed="atRows" @click="tab.side = 'rows'">Rows{{ found || tables ? ` (${(found || tables).toLocaleString("en")})` : "" }}</button>
      </div>
      <template v-if="!atRows">
      <div class="segmented" role="group" aria-label="What to show">
        <button class="seg" :class="{ on: !tab.all }" :aria-pressed="!tab.all" @click="tab.all = false">Differences</button>
        <button class="seg" :class="{ on: tab.all }" :aria-pressed="tab.all" @click="tab.all = true">Everything</button>
      </div>
      <span class="grow1" />
      <button v-if="view && !view.busy && !view.error" class="plain" :disabled="!!why || !(one ? differs(one) : wrong)" :title="why" @click="apply">Apply&hellip;</button>
      <button v-if="view?.busy" class="plain withicon" @click="stopCompare(tab)"><Icon name="stop" />Stop</button>
      <button v-else class="icon" :disabled="!live" title="Compare again" aria-label="Compare again" @click="runCompare(group, tab)"><Icon name="rerun" /></button>
      </template>
    </div>
    <div class="dbtools dbchips small cmpsides"><span class="dim">Source</span><b class="mono">{{ nameAt(here, (atRows ? tab.one : one || tab.one)?.here) }}</b><span class="dim">&rarr; Destination</span><b class="mono">{{ nameAt(tab.there, (atRows ? tab.one : one || tab.one)?.there) }}</b></div>
    <div v-if="tab.said" class="dbtools dbchips small" role="status"><span class="dbsaved grow1 cmpsaid">{{ tab.said }}</span><button class="icon" title="Hide this" aria-label="Hide this" @click="tab.said = undefined"><Icon name="x" /></button></div>
    <RowCompare v-if="atRows && tab.one" :group="group" :tab="tab" :live="live" />
    <RowList v-else-if="atRows" :group="group" :tab="tab" :live="live" />
    <template v-else>

    <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
    <div v-else-if="!view && live && tab.what === 'rows'" class="dbnone"><div class="dbrun"><span class="dim">Only the rows were compared.</span><button class="solid" @click="runCompare(group, tab)">Compare structure</button></div></div>
    <div v-else-if="!view" class="dbnone"><div class="dbrun"><span class="dim">{{ other ? (isLive(tab.there) ? "Connect to compare again." : `${other.name} is not connected.`) : "The other group is gone." }}</span>
      <button v-if="other && !isLive(tab.there)" class="solid" @click="connectDatabase(other)">Connect to {{ other.name }}</button></div></div>
    <div v-else-if="one" class="gridbox" tabindex="0" :aria-label="`Differences of ${nameOf(one)}`">
      <p v-if="one.error" class="dbempty brerr" role="alert">{{ one.error }}</p>
      <p v-else-if="only(one)" class="dbempty dim">Only in the {{ one.here === null ? "destination" : "source" }}.</p>
      <p v-else-if="!one.parts" class="dbempty dim" role="status">Reading&hellip;</p>
      <p v-else-if="!parts.length" class="dbempty dim">Both are made the same.</p>
      <table v-else class="grid cmp">
        <thead><tr><th>what</th><th>name</th><th>Source<small class="dim">{{ nameAt(here, one.here) }}</small></th><th>Destination<small class="dim">{{ nameAt(tab.there, one.there) }}</small></th></tr></thead>
        <tbody>
          <tr v-for="p in parts" :key="`${p.kind} ${p.name}`" :class="{ new: p.here === null, gone: p.there === null }">
            <td>{{ p.kind }}</td><td>{{ p.name }}</td>
            <td :class="{ ch: !p.same && p.here !== null && p.there !== null }"><span v-if="p.here === null" class="null">not in source</span><template v-else>{{ p.here }}</template></td>
            <td :class="{ ch: !p.same && p.here !== null && p.there !== null }"><span v-if="p.there === null" class="null">not in destination</span><template v-else>{{ p.there }}</template></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="gridbox" tabindex="0" :aria-label="docs ? 'Collections that were compared' : 'Tables that were compared'">
      <p v-if="!shown.length" class="dbempty dim">{{ view.busy ? "Reading\u2026" : !items.length ? `There are no ${docs ? "collections" : "tables"} on either side.` : "No differences." }}</p>
      <table v-else class="grid made">
        <thead><tr><th v-for="h in HEAD" :key="h">{{ h }}</th></tr></thead>
        <tbody>
          <tr v-for="i in shown" :key="nameOf(i)" :class="{ new: i.here === null, gone: i.there === null }">
            <td><button v-if="i.parts" class="fk" title="See the differences" @click="tab.on = nameOf(i)">{{ nameOf(i) }}</button><template v-else>{{ nameOf(i) }}</template></td>
            <td class="digits">{{ count(i, docs ? "index" : "column") }}</td><td class="digits">{{ count(i, docs ? "other" : "index") }}</td>
            <td>{{ only(i) ? `only in ${i.here === null ? "destination" : "source"}` : more(i) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="view && !view.error" class="dbtools dbfoot small dim" role="status">{{ foot }}{{ foot ? " · " : "" }}only how they are made is compared{{ docs ? ", not their documents" : " here" }}</div>
    </template>
  </div>
</template>
