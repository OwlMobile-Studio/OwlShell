<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import DatabaseGrid from "./DatabaseGrid.vue";
import DatabaseValue from "./DatabaseValue.vue";
import Icon from "../../shared/Icon.vue";
import { cancelRun, closeValue, copyCell, ui, exportResult, goTo, openValue, resultPage, resultSize, resultSort, setWidths, widthsOf } from "../../store.ts";
import { copyRow, menuOf } from "./cellmenu.ts";
import { SIZES } from "../../../../db/rules.ts";
import type { ResultView } from "../../shared/store/state.ts";
import type { Ran } from "../../../../types/db.ts";
import type { LocalGroup, QueryTab, TableTab } from "../../../../types/state.ts";

// What SQL of your own gave: rows, how many it changed, or what was wrong.
const props = defineProps<{ group: LocalGroup; tab: QueryTab | TableTab; view: ResultView; live: boolean }>();
const n = (x: number) => x.toLocaleString("en");
const rows = (r: Ran) => (r.rows === null ? r.command : `${r.command} ${n(r.rows)} row${r.rows === 1 ? "" : "s"}`);
const time = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

function menu(at: { x: number; y: number }, row: number, nth: number) {
  const { group, tab, view } = props, cell = view.page?.rows[row]?.[nth];
  if (cell !== undefined) ui.menu = { ...at, items: menuOf([[{ label: "Open in panel", key: "Space", action: () => openValue(group, tab) }], "sep",
    [{ label: "Copy", key: "Ctrl C", disabled: cell === null || (typeof cell === "object" && "bytes" in cell), action: () => copyCell(group, tab) }, { label: "Copy row as JSON", action: () => copyRow(group, tab, row, "json") }]]) };
}

const now = ref(Date.now());
const tick = setInterval(() => { now.value = Date.now(); }, 200);
onBeforeUnmount(() => clearInterval(tick));
const took = computed(() => (props.view.ran?.done || []).reduce((sum, r) => sum + r.ms, 0));
const failed = computed(() => props.view.ran?.failed || null);
const from = computed(() => props.view.shown.page * props.view.shown.size);
// By name for the grid, which a column that has another of its name gives up.
const sort = computed(() => {
  const s = props.view.shown.sort, c = s && props.view.page?.columns[s.column];
  return s && c ? { column: c.name, desc: s.desc } : null;
});
const summary = computed(() => {
  const v = props.view, p = v.page;
  if (!p) return "";
  if (!p.rows.length) return "0 rows";
  return `Rows ${n(from.value + 1)} to ${n(from.value + p.rows.length)} of ${v.ran?.capped ? `the first ${n(v.ran.total)}` : n(v.ran?.total || 0)}`;
});
</script>

<template>
  <div class="dbsplit">
    <div v-if="view.busy" class="dbnone" role="status">
      <div class="dbrun"><span class="dim">{{ view.stopping ? "Stopping\u2026" : `Running\u2026 ${time(now - view.began)}` }}</span>
        <button class="plain withicon" :disabled="view.stopping" @click="cancelRun(group, tab)"><Icon name="stop" />Cancel</button></div>
    </div>
    <div v-else-if="view.error || failed" class="dbnone">
      <div v-if="failed?.stopped" class="dim">Cancelled.</div>
      <div v-else class="dbbad" role="alert">{{ (failed || view.error)?.error }}<pre v-if="(failed || view.error)?.detail">{{ (failed || view.error)?.detail }}</pre>
        <p v-if="failed && failed.of > 1" class="small">In statement {{ failed.nth }} of {{ failed.of }}.{{ view.ran?.done.length ? ` Before it: ${view.ran.done.map(rows).join(", ")}.` : "" }}</p></div>
    </div>
    <div v-else-if="!view.page" class="dbnone"><span>{{ view.ran?.done.length ? `Done: ${view.ran.done.map(rows).join(", ")}.` : "There is nothing to run." }}</span></div>
    <div v-else-if="!view.page.rows.length" class="dbnone dim">No rows.</div>
    <DatabaseGrid v-else :columns="view.page.columns" :rows="view.page.rows" :first="from" :sort="sort" :at="view.at" :widths="widthsOf(tab)"
                  @sort="(_name, i) => live && resultSort(group, tab, i)" @go="(r, c) => goTo(group, tab, r, c)" @open="openValue(group, tab)"
                  @menu="menu" @close="closeValue(tab)" @copy="copyCell(group, tab)" @widths="setWidths(tab, $event)" />
    <DatabaseValue v-if="!view.busy && view.page?.rows.length && view.open && view.at" :group="group" :tab="tab" :view="view" />
  </div>
  <div v-if="view.page && !view.busy && !failed" class="dbtools dbfoot">
    <span class="dim small">{{ summary }}</span>
    <span class="dim small grow1">{{ time(took) }}{{ view.ran && view.ran.done.length > 1 ? `  \u00b7  ${view.ran.done.map(rows).join(", ")}` : "" }}{{ sort ? "  \u00b7  sorted here only, your SQL is unchanged" : "" }}{{ view.ran?.capped ? "  \u00b7  there are more: add a LIMIT or a WHERE to choose which" : "" }}</span>
    <button v-if="view.page.rows.length" class="plain" :disabled="!live" title="Write these rows to a file" @click="exportResult(group, tab)">Export&hellip;</button>
    <label class="dbsize dim small">Rows on a page
      <select class="field" :value="view.shown.size" :disabled="!live" @change="resultSize(group, tab, Number(($event.target as HTMLSelectElement).value))">
        <option v-for="s in SIZES" :key="s" :value="s">{{ n(s) }}</option>
      </select>
    </label>
    <button class="plain" :disabled="!live || !view.shown.page" @click="resultPage(group, tab, view.shown.page - 1)">Previous</button>
    <button class="plain" :disabled="!live || !view.page.more" @click="resultPage(group, tab, view.shown.page + 1)">Next</button>
  </div>
</template>
