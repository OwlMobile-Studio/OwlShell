<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { compareAllRows, connectDatabase, groupAt, isLive, openRowsOf, rowListOf, stopRowList } from "../../store.ts";
import type { RowListItem } from "../../shared/store/state.ts";
import type { CompareTab, LocalGroup } from "../../../../types/state.ts";

// All tables of two schemas, with how many of their rows differ.
const props = defineProps<{ group: LocalGroup; tab: CompareTab; live: boolean }>();
const view = computed(() => rowListOf(props.tab)), items = computed(() => view.value?.items || []), n = (x: number) => x.toLocaleString("en");
const other = computed(() => groupAt(props.tab.there));
const only = (i: RowListItem) => i.here === null || i.there === null;
const off = (i: RowListItem) => (i.step ? i.step.changed + i.step.here + i.step.there : 0);
const differs = (i: RowListItem) => only(i) || off(i) > 0;
const now = (i: RowListItem) => view.value?.at !== null && items.value[view.value!.at!] === i;
// What could not be compared is never hidden: it would look the same.
const shown = computed(() => items.value.filter(i => props.tab.all || differs(i) || i.no || now(i) || (!!view.value?.stopped && !i.done)));
const say = (i: RowListItem) => (only(i) ? `only in ${i.here === null ? "destination" : "source"}` : i.no ? i.no : i.done ? (off(i) ? "" : "same") : now(i) ? `reading\u2026 ${n(Math.max(...(i.step?.read || [0])))} rows` : view.value?.stopped ? (i.step ? "not read to its end" : "not read") : "waiting");
const num = (x: number | undefined) => (x ? n(x) : "");
const foot = computed(() => {
  const pairs = items.value.filter(i => !only(i)), read = pairs.filter(i => i.done || i.no).length, wrong = items.value.filter(differs).length, no = pairs.filter(i => i.no).length;
  if (view.value?.busy) return `${read} of ${pairs.length} tables read`;
  return [view.value?.stopped ? `Stopped after ${read} of ${pairs.length} tables` : "", wrong ? `${wrong} of ${items.value.length} differ` : view.value?.stopped ? "" : no ? "No differences in the others" : items.value.length ? `The rows of all ${items.value.length} are the same` : "", no ? `${no} could not be compared` : ""].filter(Boolean).join(" \u00b7 ");
});
const go = () => compareAllRows(props.group, props.tab);
</script>

<template>
  <div v-if="!view || view.error" class="dbnone">
    <div v-if="view?.error" class="dbrun"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div><button v-if="live" class="plain" @click="go">Compare again</button></div>
    <div v-else-if="!live" class="dbrun"><span class="dim">{{ !other ? "The other group is gone." : isLive(tab.there) ? "Connect to compare again." : `${other.name} is not connected.` }}</span>
      <button v-if="other && !isLive(tab.there)" class="solid" @click="connectDatabase(other)">Connect to {{ other.name }}</button></div>
    <div v-else class="dbrun"><span class="dim">Reads all rows of every table on both sides, one table after another. It changes nothing.</span><button class="solid" @click="go">Compare rows</button></div>
  </div>
  <template v-else>
    <div class="dbtools">
      <div class="segmented" role="group" aria-label="What to show">
        <button class="seg" :class="{ on: !tab.all }" :aria-pressed="!tab.all" @click="tab.all = false">Differences</button>
        <button class="seg" :class="{ on: tab.all }" :aria-pressed="tab.all" @click="tab.all = true">Everything</button>
      </div>
      <span class="grow1" />
      <button v-if="view.busy" class="plain" :disabled="view.stopped" @click="stopRowList(tab)">{{ view.stopped ? "Stopping\u2026" : "Stop" }}</button>
      <button v-else class="icon" :disabled="!live" title="Compare again" aria-label="Compare again" @click="go"><Icon name="rerun" /></button>
    </div>
    <div class="gridbox" tabindex="0" aria-label="Tables whose rows were compared">
      <p v-if="!shown.length" class="dbempty dim">{{ view.busy ? "Reading\u2026" : !items.length ? "There are no tables on either side." : "No differences." }}</p>
      <table v-else class="grid made rowlist">
        <thead><tr><th>table</th><th class="digits">changed</th><th class="digits">only in source</th><th class="digits">only in destination</th><th></th></tr></thead>
        <tbody>
          <tr v-for="i in shown" :key="i.here ?? i.there ?? ''" :class="{ new: i.here === null, gone: i.there === null }">
            <td><button v-if="i.done && off(i)" class="fk" title="See the rows" @click="openRowsOf(group, tab, i)">{{ i.here }}</button><template v-else>{{ i.here ?? i.there }}</template></td>
            <td class="digits">{{ num(i.step?.changed) }}</td><td class="digits">{{ num(i.step?.here) }}</td><td class="digits">{{ num(i.step?.there) }}</td>
            <td :class="{ brerr: i.bad, dim: !i.bad }">{{ say(i) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="dbtools dbfoot small dim" role="status">{{ foot }}</div>
  </template>
</template>
