<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import DatabaseGrid from "./DatabaseGrid.vue";
import DatabaseValue from "./DatabaseValue.vue";
import DatabaseResult from "./DatabaseResult.vue";
import DatabaseStructure from "./DatabaseStructure.vue";
import Icon from "../../shared/Icon.vue";
import SqlEditor from "../database/SqlEditor.vue";
import { state, ui, openExport, openImport, savePrefs, backToTable, cancelRun, openQuery, runSql, sqlOf, isFresh, inOf, viewOf, loadTable, reload, setFilters, setSort, setPage, setSize, countRows, goTo, followKey, openValue,
         closeValue, copyCell, widthsOf, setWidths,
         editsOf, unsavedIn, whyNot, typeCell, deleteRow, revertRow, addRow, revertAll, reviewRows, refreshValue, textToEdit, showStructure, suggestIn, revertValue, lookUp, setNull, putFile, saveValue, isTyped, isGone } from "../../store.ts";
import { copyRow, menuOf } from "./cellmenu.ts";
import { kindOfBytes } from "./dbvalues.ts";
import { idOf, rowsNotSaved } from "./dbedits.ts";
import { FILTER_OPS, SIZES } from "../../../../db/rules.ts";
import type { DbCell, DbColumn, Filter, FilterOp } from "../../../../types/db.ts";
import type { LocalGroup, TableTab } from "../../../../types/state.ts";

const props = defineProps<{ group: LocalGroup; tab: TableTab }>();
const view = computed(() => viewOf(props.tab));
const page = computed(() => view.value?.page || null);
const db = computed(() => sqlOf(props.group));
const link = computed(() => sqlOf(props.group)?.link || null);
const live = computed(() => !!link.value?.open);
watch(() => (link.value?.open ? link.value.since : null), since => { if (since !== null && !isFresh(props.group, props.tab)) loadTable(props.group, props.tab); }, { immediate: true });

// All of its rows, whatever is filtered here. A view has none of its own.
const own = computed(() => inOf(props.group, props.tab.database)?.objects[props.tab.schema]?.find(o => o.name === props.tab.table && o.kind === "table") || null);
const exportIt = () => { if (own.value) openExport(props.group, props.tab.database, props.tab.schema, props.tab.table, [{ name: own.value.name, rows: own.value.rows ?? null }]); };

// ---- filters. The names stay while a page is on its way, or was refused.
const columns = ref<DbColumn[]>([]);
watch(page, p => { if (p) columns.value = p.columns; }, { immediate: true });
const column = ref("");
const op = ref<FilterOp>("contains");
const value = ref("");
const editing = ref<number | null>(null);
const input = ref<HTMLInputElement | null>(null);
watch(columns, c => { if (!c.some(x => x.name === column.value)) column.value = c[0]?.name || ""; }, { immediate: true });
const bare = computed(() => op.value === "is NULL" || op.value === "is not NULL");

function add() {
  if (!bare.value && !value.value) return input.value?.focus();
  const f: Filter = { column: column.value, op: op.value, value: bare.value ? "" : value.value }, all = [...props.tab.filters];
  if (editing.value === null) all.push(f); else all[editing.value] = f;
  editing.value = null;
  value.value = "";
  setFilters(props.group, props.tab, all);
  nextTick(() => input.value?.focus());
}
function edit(i: number) {
  if (editing.value === i) { editing.value = null; value.value = ""; return; }
  const f = props.tab.filters[i];
  editing.value = i; column.value = f.column; op.value = f.op; value.value = f.value;
  nextTick(() => input.value?.focus());
}
function drop(i: number) {
  editing.value = null;
  setFilters(props.group, props.tab, props.tab.filters.filter((_, k) => k !== i));
}

// ---- the SQL behind the rows. It follows them until you type in it.
const result = computed(() => ui.results[props.tab.id] || null);
const editor = ref<InstanceType<typeof SqlEditor> | null>(null);
const box = ref<HTMLElement | null>(null);
const height = ref(104);
const grow = (px: number) => { height.value = Math.round(Math.max(48, Math.min(px, (box.value?.clientHeight || 600) * 0.6))); };
const behind = ref("");
watch(page, p => { if (p?.sql) behind.value = p.sql; }, { immediate: true });
const sql = computed({ get: () => props.tab.own ?? behind.value, set: v => { props.tab.own = v; } });
function run(text: string) {
  if (!live.value) return;
  if (typeof props.tab.own !== "string" && text === behind.value) return void reload(props.group, props.tab);
  runSql(props.group, props.tab, text);
}
function toQuery() {
  const text = sql.value;
  if (typeof props.tab.own === "string" || result.value) backToTable(props.group, props.tab);
  openQuery(props.group, { name: `${props.tab.name} query`, database: props.tab.database, sql: text });
}

// ---- changing rows
const edits = computed(() => editsOf(props.tab));
const unsaved = computed(() => unsavedIn([props.tab]));
const why = computed(() => whyNot(props.group, props.tab));
const can = computed(() => live.value && !!page.value && !why.value && !(ui.saving?.busy && ui.saving.tab === props.tab));
const grid = ref<InstanceType<typeof DatabaseGrid> | null>(null);
function onType(row: number, name: string, value: string | null, full?: string) {
  typeCell(props.tab, row, name, value, full);
  refreshValue(props.group, props.tab);
}
// One button and one key: a row that was changed goes back, any other goes.
function onRow(row: number) {
  const key = page.value?.keys?.[row];
  if (row < 0 || (key && edits.value?.rows[idOf(key)])) revertRow(props.tab, row);
  else if (can.value) deleteRow(props.tab, row);
  refreshValue(props.group, props.tab);
}
// ---- one value beside the rows, to be changed there
const panel = ref<InstanceType<typeof DatabaseValue> | null>(null);
async function beside(row: number, column: number) {
  goTo(props.group, props.tab, row, column);
  openValue(props.group, props.tab);
  await nextTick();
  panel.value?.focus();
}
const fileName = (column: string, cell: DbCell | undefined) => `${column.replace(/[^\p{L}\p{N}._-]+/gu, "_")}.${cell && typeof cell === "object" && "head" in cell ? kindOfBytes(cell.head).ending : "bin"}`;
function menu(at: { x: number; y: number }, row: number, nth: number) {
  const { group, tab } = props, c = page.value?.columns[nth], cell = row < 0 ? undefined : page.value?.rows[row]?.[nth];
  if (!c) return;
  const typed = isTyped(tab, row, c.name), gone = isGone(tab, row), changed = !!edits.value?.rows[idOf(page.value?.keys?.[row] || [])], ed = can.value && !gone;
  // What is in the database: a value you typed is not there to be looked for yet.
  const v = typeof cell === "string" && !typed ? cell : null, isNull = cell === null && !typed;
  const then = (what: () => unknown) => () => { what(); grid.value?.focus(); };
  ui.menu = { ...at, items: menuOf([
    can.value && (c.kind === "binary" ? [{ label: "Replace with a file\u2026", disabled: !ed, action: then(() => putFile(group, tab, row, c.name)) }]
      : [{ label: "Edit", key: "Enter", disabled: !ed, action: () => grid.value?.edit(row, nth) }]),
    [{ label: "Open in panel", key: "Space", action: () => beside(row, nth) }], "sep",
    can.value && [{ label: c.nullable ? "Set NULL" : "Set NULL (this column does not allow it)", disabled: !ed || !c.nullable || isNull, action: then(() => setNull(group, tab, row, c.name)) },
      { label: row < 0 ? "Back to the default" : "Revert this value", disabled: !typed || gone, action: then(() => { revertValue(tab, row, c.name); refreshValue(group, tab); }) }], "sep",
    c.kind === "binary" && row >= 0 && [{ label: "Save as a file\u2026", disabled: !live.value || isNull || typed, action: () => saveValue(group, tab, fileName(c.name, cell)) }],
    [{ label: "Copy", key: "Ctrl C", disabled: isNull || c.kind === "binary", action: then(() => copyCell(group, tab)) },
      { label: "Copy row as JSON", action: then(() => copyRow(group, tab, row, "json")) }, { label: "Copy row as INSERT", action: then(() => copyRow(group, tab, row, "insert")) }], "sep",
    // Beside filters of which any is enough, one more would show more rows and not fewer.
    row >= 0 && [{ label: isNull ? "Show rows where this is NULL" : "Show rows with this value", disabled: !live.value || (!isNull && (v === null || c.kind === "json")),
                   action: () => setFilters(group, tab, [...(tab.any ? [] : tab.filters), { column: c.name, op: isNull ? "is NULL" : "=", value: v ?? "" }]) }],
    c.fk && v !== null && [{ label: `Open in ${c.fk.table}`, disabled: !live.value, action: () => follow(c, v) }], "sep",
    can.value && [{ label: row < 0 ? "Remove this new row" : changed ? "Revert this row" : "Delete row", key: "Delete", action: then(() => onRow(row)) }],
  ]) };
}
async function add1() {
  addRow(props.tab);
  await nextTick();
  grid.value?.top();
}
const save = () => { if (unsaved.value && can.value && !result.value && !props.tab.structure) reviewRows(props.group, props.tab); };

// ---- how many
const from = computed(() => props.tab.page * props.tab.size);
const guess = computed(() => (props.tab.filters.length ? null
  : inOf(props.group, props.tab.database)?.objects[props.tab.schema]?.find(o => o.name === props.tab.table)?.rows ?? null));
const n = (x: number) => x.toLocaleString("en");
const range = computed(() => {
  const p = page.value;
  if (!p) return "";
  if (!p.rows.length) return props.tab.page ? "No more rows" : "0 rows";
  const end = from.value + p.rows.length, count = view.value?.count ?? (p.more ? null : end);
  return `Rows ${n(from.value + 1)} to ${n(end)}${count !== null ? ` of ${n(count)}` : guess.value !== null && guess.value > end ? ` of about ${n(guess.value)}` : ""}`;
});
const follow = (c: DbColumn, v: string) => c.fk && followKey(props.group, props.tab, c.fk, v);
</script>

<template>
  <div class="dbtable" ref="box" @keydown.ctrl.s.prevent="save">
    <div class="dbtools">
      <div class="segmented" role="group" aria-label="What to show of it">
        <button class="seg" :class="{ on: !tab.structure }" :aria-pressed="!tab.structure" @click="showStructure(group, tab, false)">Rows</button>
        <button class="seg" :class="{ on: tab.structure }" :aria-pressed="!!tab.structure" @click="showStructure(group, tab, true)">Structure</button>
      </div>
      <template v-if="!tab.structure">
      <button class="plain" :class="{ on: state.prefs.sqlPane }" :aria-pressed="state.prefs.sqlPane" title="Show or hide the SQL behind these rows"
              @click="savePrefs({ sqlPane: !state.prefs.sqlPane })">SQL</button>
      <form v-if="!result" class="dbfilter" @submit.prevent="add">
        <select class="field" v-model="column" aria-label="Filter column"><option v-for="c in columns" :key="c.name">{{ c.name }}</option></select>
        <select class="field" v-model="op" aria-label="Filter rule"><option v-for="o in FILTER_OPS" :key="o">{{ o }}</option></select>
        <input v-if="!bare" class="field" ref="input" v-model="value" placeholder="Value" aria-label="Filter value" autocomplete="off" spellcheck="false">
        <button class="plain" :disabled="!live || !columns.length">{{ editing !== null ? "Change" : tab.filters.length ? "Add filter" : "Filter" }}</button>
      </form>
      <span class="grow1" />
      <span v-if="!result && why" class="dim small">{{ why }}</span>
      <button v-else-if="!result" class="plain" :disabled="!can" @click="add1">Add row</button>
      <button v-if="!result && own" class="plain" :disabled="!live" title="Write all of this table to a file" @click="exportIt">Export&hellip;</button>
      <button v-if="!result && own && !sqlOf(group)?.readOnly" class="plain" :disabled="!live" title="Add the rows of a CSV or JSON file" @click="openImport(group, tab.database, tab.schema, tab.table)">Import&hellip;</button>
      <button v-if="!result" class="icon" :disabled="!live" title="Load again" aria-label="Load again" @click="reload(group, tab)"><Icon name="rerun" /></button>
      </template>
    </div>
    <DatabaseStructure v-if="tab.structure" :group="group" :tab="tab" />
    <template v-else>
    <div v-if="tab.filters.length && !result" class="dbtools dbchips">
      <template v-if="tab.filters.length > 1">
        <span class="dim small">Rows that match</span>
        <div class="segmented" role="group" aria-label="How many filters have to match">
          <button class="seg" :class="{ on: !tab.any }" :aria-pressed="!tab.any" :disabled="!live" @click="setFilters(group, tab, tab.filters, false)">all</button>
          <button class="seg" :class="{ on: tab.any }" :aria-pressed="tab.any" :disabled="!live" @click="setFilters(group, tab, tab.filters, true)">any</button>
        </div>
      </template>
      <span v-else class="dim small">Rows where</span>
      <span v-for="(f, i) in tab.filters" :key="i" class="fchip" :class="{ on: editing === i }">
        <button class="cut" :disabled="!live" title="Change this filter" @click="edit(i)"><b>{{ f.column }}</b> {{ f.op }} <span class="mono">{{ f.value }}</span></button>
        <button class="icon" :disabled="!live" title="Remove this filter" :aria-label="`Remove the filter on ${f.column}`" @click="drop(i)"><Icon name="x" /></button>
      </span>
      <button class="small" :disabled="!live" @click="editing = null; setFilters(group, tab, [])">Clear all</button>
    </div>

    <template v-if="state.prefs.sqlPane && db">
      <div class="dbtools sqlbar">
        <button class="solid withicon" :disabled="!live || result?.busy" @click="editor?.run()"><Icon name="play" />Run</button><kbd>Ctrl Enter</kbd>
        <span class="dim small grow1">{{ typeof tab.own === "string" ? "Your own SQL" : "The SQL behind these rows. Edit it to run your own." }}</span>
        <button v-if="typeof tab.own === 'string' || result" class="plain" @click="backToTable(group, tab)">Back to the table</button>
        <button class="plain" @click="toQuery">Open in a query tab</button>
      </div>
      <SqlEditor ref="editor" v-model="sql" :engine="db.engine" :height="height" :suggest="(text, at, asked) => suggestIn(group, tab.database, text, at, asked)" @height="grow" @run="run" />
    </template>

    <template v-if="result">
      <DatabaseResult :group="group" :tab="tab" :view="result" :live="live" />
      <div v-if="unsaved" class="dbtools dbfoot pend"><span class="small">Your row changes are kept. Go back to the table to save them.</span></div>
    </template>
    <template v-else>
    <div class="dbsplit" :class="{ busy: view?.busy }">
      <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
      <div v-else-if="!page" class="dbnone dim" role="status">{{ live ? "Reading\u2026" : "" }}</div>
      <div v-else-if="!page.rows.length && !edits?.added.length" class="dbnone dim">{{ tab.filters.length ? "No rows match." : tab.page ? "There are no more rows." : "This table is empty." }}</div>
      <DatabaseGrid v-else ref="grid" :can="can" :keys="page.keys" :edits="edits" :start="(r, c) => textToEdit(group, tab, r, c)" :look="(c, text, typed) => lookUp(group, tab, c, text, typed)"
                    @type="onType" @row="onRow" @beside="beside" @menu="menu" :columns="page.columns" :rows="page.rows" :first="from" :sort="tab.sort" :at="view?.at || null" :widths="widthsOf(tab)"
                    @sort="live && setSort(group, tab, $event)" @go="(r, c) => goTo(group, tab, r, c)" @open="openValue(group, tab)"
                    @close="closeValue(tab)" @copy="copyCell(group, tab)" @follow="follow" @widths="setWidths(tab, $event)" />
      <DatabaseValue v-if="page && view?.open && view.at" ref="panel" :group="group" :tab="tab" :view="view" :can="can && !isGone(tab, view.at.row)" @back="grid?.focus()" />
    </div>

    <div class="dbtools dbfoot" :class="{ pend: unsaved }">
      <span class="dim small">{{ range }}</span>
      <button v-if="page?.more && view?.count === null" class="small dbcount" :disabled="!live" title="Reads every row, which can take a while" @click="countRows(group, tab)">Count</button>
      <button v-if="view?.busy && live" class="small dbcount withicon" @click="cancelRun(group, tab)"><Icon name="stop" />Cancel</button>
      <span class="grow1 dim small">{{ view?.busy ? "Reading\u2026" : page ? `${n(page.ms)} ms${can && !unsaved && !view?.saved ? "  \u00b7  double-click a cell to edit it" : ""}` : "" }}</span>
      <label class="dbsize dim small">Rows on a page
        <select class="field" :value="tab.size" :disabled="!live" @change="setSize(group, tab, Number(($event.target as HTMLSelectElement).value))">
          <option v-for="s in SIZES" :key="s" :value="s">{{ n(s) }}</option>
        </select>
      </label>
      <button class="plain" :disabled="!live || !tab.page" @click="setPage(group, tab, tab.page - 1)">Previous</button>
      <button class="plain" :disabled="!live || !page?.more" @click="setPage(group, tab, tab.page + 1)">Next</button>
      <template v-if="unsaved || (page && !why)">
        <span class="dbsep" />
        <span v-if="unsaved" class="small" role="status">{{ rowsNotSaved(unsaved) }}</span>
        <span v-else-if="view?.saved" class="small dbsaved" role="status">{{ view.saved }}</span>
        <button class="plain" :disabled="!unsaved" title="Put every row back as it was" @click="revertAll(tab)">Revert</button>
        <button class="solid withicon" :disabled="!unsaved || !can" title="Look at the SQL and save (Ctrl+S)" @click="save"><Icon name="save" />Save</button>
      </template>
    </div>
    </template>
    </template>
  </div>
</template>
