<script setup lang="ts">
import CellPicker from "./CellPicker.vue";
import Icon from "../../shared/Icon.vue";
import { computed, nextTick, ref, watch } from "vue";
import { brief, wantsRoom } from "./dbvalues.ts";
import { choicesOf, dateKind } from "./dbdates.ts";
import { asCell, idOf, likeBefore, meant, type Edits } from "./dbedits.ts";
import { MIN_WIDTH, allSized, cellRoom, clampWidth, rowNumWidth, withWidth, type Widths } from "./dbwidths.ts";
import type { DbCell, DbColumn, Looked, TableQuery } from "../../../../types/db.ts";

// Rows and columns, and the cell you are on. What a click means is up to
// whoever shows it.
const props = defineProps<{ columns: DbColumn[]; rows: DbCell[][]; first: number; sort: TableQuery["sort"]; at: { row: number; column: number } | null; widths: Widths | null;
  // Only for rows that can be changed. `start` is what a cell is edited from.
  can?: boolean; keys?: string[][]; edits?: Edits | null; start?: (row: number, column: number) => Promise<{ text: string | null; full?: string; unset?: true } | null>;
  look?: (column: DbColumn, text: string | null, typed: boolean) => Promise<Looked | { error: string }> }>();
const emit = defineEmits<{ sort: [column: string, nth: number]; go: [row: number, column: number]; open: []; close: []; copy: []; follow: [column: DbColumn, value: string]; widths: [Widths];
  type: [row: number, column: string, value: string | null, full?: string]; row: [row: number]; beside: [row: number, column: number]; menu: [at: { x: number; y: number }, row: number, column: number] }>();
const box = ref<HTMLElement | null>(null);

const sorted = (c: DbColumn) => (props.sort?.column === c.name ? (props.sort.desc ? "descending" : "ascending") : undefined);
const hint = (c: DbColumn) => (!sorted(c) ? `Sort by ${c.name}` : props.sort?.desc ? `Stop sorting by ${c.name}` : `Reverse the order of ${c.name}`);

// ---- how wide each column is ----------------------------------------------
// Until a column is dragged the browser sizes them by what is in them. The
// first drag writes down what they are, and from then on the table lays out by
// those numbers. Either way a last empty column takes whatever room is left over.
const measuring = ref(false);                 // for one frame, to see the content's own width
const drag = ref<{ name: string; x: number; from: number; was: Widths } | null>(null);
const fixed = computed(() => !measuring.value && allSized(props.columns, props.widths));
const rnw = computed(() => rowNumWidth(props.first + props.rows.length));
// A table lays out by its columns only when its own width is not left to the
// browser, so it is told the sum. Narrower than the box, the last empty column
// takes the rest.
const total = computed(() => rnw.value + props.columns.reduce((sum, c) => sum + (props.widths?.[c.name] || 0), 0));

// How wide a cell may get: long ones share what the others leave of the box.
const room = computed(() => cellRoom(props.columns, props.rows.map(r => r.map(v => brief(v).text.length)), rnw.value));

// What each column takes as the table is laid out at this moment.
function measure(): Widths {
  const ths = [...(box.value?.querySelectorAll<HTMLElement>("thead th") || [])].slice(1);
  const out: Widths = {};
  props.columns.forEach((c, i) => { out[c.name] = clampWidth(ths[i]?.getBoundingClientRect().width ?? MIN_WIDTH); });
  return out;
}
// The same, with the widths let go of first where they are already in force.
async function natural(): Promise<Widths> {
  if (!fixed.value) return measure();
  measuring.value = true;
  await nextTick();
  const out = measure();
  measuring.value = false;
  return out;
}
const sizes = (): Widths => (fixed.value && props.widths ? props.widths : measure());

function grab(c: DbColumn, e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();                         // no text selection, no focus moving
  e.stopPropagation();
  const was = sizes();
  if (!fixed.value) emit("widths", was);
  drag.value = { name: c.name, x: e.clientX, from: was[c.name], was };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  const d = drag.value;
  if (d) emit("widths", withWidth(d.was, d.name, d.from + (e.clientX - d.x)));
}
const stop = () => { drag.value = null; };
// As wide as what is in it, and the other columns as they were.
async function fit(c: DbColumn) {
  const all = await natural();
  emit("widths", { ...(allSized(props.columns, props.widths) && props.widths ? props.widths : all), [c.name]: all[c.name] });
}
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
function gripKey(c: DbColumn, e: KeyboardEvent) {
  const step = STEPS[e.key];
  if (step === undefined && e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  e.stopPropagation();                        // not the cell you are on
  if (step === undefined) return void fit(c);
  const was = sizes();
  emit("widths", withWidth(was, c.name, was[c.name] + step * (e.shiftKey ? 4 : 16)));
}

// ---- what was changed --------------------------------------------------------
const added = computed(() => props.edits?.added || []);
const edited = computed(() => props.rows.map((_r, i) => (props.keys && props.edits ? props.edits.rows[idOf(props.keys[i])] : undefined)));
const cellAt = (i: number, k: number): DbCell => {
  const set = edited.value[i]?.set, name = props.columns[k].name;
  return set && Object.hasOwn(set, name) ? asCell(set[name]) : props.rows[i][k];
};
const changed = (i: number, k: number) => { const set = edited.value[i]?.set; return !!set && Object.hasOwn(set, props.columns[k].name); };
const theirs = (i: number, k: number) => { const t = edited.value[i]?.theirs, n = props.columns[k].name; return t && Object.hasOwn(t, n) ? t[n] : undefined; };
const saysTheirs = (i: number, k: number) => { const t = theirs(i, k); return t === undefined ? undefined : `Somebody else changed this to ${brief(t).text.slice(0, 80)}. Saving puts yours in its place.`; };

interface Box { row: number; column: number; text: string; none: boolean; before: string | null; full?: string; touched: boolean; unset: boolean }
const editing = ref<Box | null>(null);
const field = ref<HTMLTextAreaElement[] | HTMLTextAreaElement | null>(null);
// Under the box, for a column that has something to pick from.
const picker = ref<InstanceType<typeof CellPicker> | null>(null);
const anchor = ref<HTMLElement | null>(null);
const typing = ref(false);           // and not just picked, so the list is of what fits
const theField = () => (Array.isArray(field.value) ? field.value[0] : field.value);
let turn = 0;
const isAt = (row: number, k: number) => editing.value?.row === row && editing.value.column === k;
// `inCell`: going through a row with Tab, which a panel would interrupt.
async function edit(row: number, column: number, inCell = false) {
  if (!props.can || !props.start || !props.columns[column] || edited.value[row]?.gone || isAt(row, column)) return;
  if (props.columns[column].kind === "binary") { if (!inCell) emit("beside", row, column); return; }
  const mine = ++turn, from = await props.start(row, column);
  if (mine !== turn || !from) return;
  finish(true, false);                        // the one before, if it is still open
  if (!inCell && wantsRoom(from.text, props.columns[column].kind)) return emit("beside", row, column);
  editing.value = { row, column, text: from.text ?? "", none: from.text === null && !from.unset, unset: !!from.unset, before: from.text, touched: false, ...(from.full !== undefined ? { full: from.full } : {}) };
  await nextTick();
  typing.value = false;
  const f = theField(), c = props.columns[column];
  f?.focus();
  f?.select();
  anchor.value = f && (dateKind(c) || choicesOf(c) || (c.fk && props.look)) ? f.parentElement : null;
}
function picked(value: string | null) {
  const e = editing.value;
  if (!e || (value === null ? e.none : !e.none && !e.unset && e.text === value)) return;
  Object.assign(e, { text: value ?? "", none: value === null, touched: true });
}
// Out of the box or the picker: to the other of the two, or away from both.
function left(to: EventTarget | null) {
  if (!editing.value) return;
  const f = theField();
  if (picker.value?.has(to) || (to && to === f)) return;
  if (to && to === anchor.value) return f?.focus();
  finish(true, false);
}
function finish(keep: boolean, back = true) {
  const e = editing.value;
  if (!e) return;
  editing.value = null;
  anchor.value = null;
  const c = props.columns[e.column];
  if (keep && e.touched && c) emit("type", e.row, c.name, e.none ? null : meant(likeBefore(e.text, e.before), c), e.full);
  if (back) box.value?.focus();
}
function toggleNull() {
  const e = editing.value;
  typing.value = false;
  if (e) Object.assign(e, { none: !e.none, touched: true, text: "" });
}
function boxKey(e: KeyboardEvent) {
  const at = editing.value;
  if (!at || e.isComposing) return;
  if (e.ctrlKey && e.key.toLowerCase() === "s") return finish(true);       // and on, to whoever saves
  e.stopPropagation();
  if (picker.value?.key(e)) return e.preventDefault();
  if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) { e.preventDefault(); finish(e.key === "Enter"); }
  else if (e.key === "Tab") {
    e.preventDefault();
    finish(true);
    const to = at.column + (e.shiftKey ? -1 : 1);
    if (props.columns[to]) { emit("go", at.row, to); edit(at.row, to, true); }
  }
}
// What is in the box so far goes along to the panel.
function toPanel() {
  const at = editing.value;
  if (!at) return;
  finish(true, false);
  emit("beside", at.row, at.column);
}
watch(() => props.rows, () => { turn++; editing.value = null; anchor.value = null; });

// One listener for all of them: a page can have ten thousand.
function place(e: MouseEvent): [number, number] | null {
  const td = (e.target as Element).closest<HTMLElement>("td[data-c]");
  return td ? [Number(td.parentElement?.dataset.r), Number(td.dataset.c)] : null;
}
function onClick(e: MouseEvent) {
  const mark = (e.target as Element).closest<HTMLElement>("[data-do=row]");
  if (mark) return emit("row", Number(mark.closest("tr")?.dataset.r));
  if ((e.target as Element).closest(".celledit")) return;
  const p = place(e);
  if (!p) return;
  const what = (e.target as Element).closest<HTMLElement>("[data-do]")?.dataset.do;
  emit("go", ...p);
  if (what === "open") emit("open");
  const v = p[0] < 0 ? null : cellAt(...p);
  if (what === "follow" && typeof v === "string") emit("follow", props.columns[p[1]], v);
}
function onDouble(e: MouseEvent) {
  const p = place(e);
  if (p && !(e.target as Element).closest("button, .celledit")) edit(...p);
}
// By the mouse, or with the key for it at the cell you are on.
function onMenu(e: MouseEvent) {
  if ((e.target as Element).closest(".celledit, thead")) return;
  const p = place(e) || (e.button === 2 || !props.at ? null : [props.at.row, props.at.column] as [number, number]);
  if (!p) return;
  e.preventDefault();
  finish(true, false);
  emit("go", ...p);
  const r = place(e) ? null : box.value?.querySelector("td.sel")?.getBoundingClientRect();
  emit("menu", r ? { x: r.left + 12, y: r.bottom } : { x: e.clientX, y: e.clientY }, ...p);
}
const STEP: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
function onKey(e: KeyboardEvent) {
  const at = props.at;
  if (e.key === "Escape") return emit("close");
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c" && at && !getSelection()?.toString()) { e.preventDefault(); return emit("copy"); }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const step = STEP[e.key];
  if (step) {
    e.preventDefault();
    if (!at) return emit("go", 0, 0);
    return emit("go", Math.max(-added.value.length, Math.min(at.row + step[0], props.rows.length - 1)), Math.max(0, Math.min(at.column + step[1], props.columns.length - 1)));
  }
  if (at && props.can && (e.key === "Enter" || e.key === "F2")) { e.preventDefault(); return void edit(at.row, at.column); }
  if (at && props.can && e.key === "Delete") { e.preventDefault(); return emit("row", at.row); }
  if (at && (e.key === " " || e.key === "Enter")) { e.preventDefault(); emit("open"); }
}
// In sight, beside the row numbers and under the names, which both stay.
watch(() => props.at, async at => {
  await nextTick();
  const td = at && box.value?.querySelector<HTMLElement>("td.sel"), b = box.value;
  if (!td || !b) return;
  const left = b.querySelector<HTMLElement>("th.rn")?.offsetWidth || 56, top = 34;
  if (td.offsetLeft - left < b.scrollLeft) b.scrollLeft = td.offsetLeft - left;
  else if (td.offsetLeft + td.offsetWidth > b.scrollLeft + b.clientWidth) b.scrollLeft = Math.min(td.offsetLeft - left, td.offsetLeft + td.offsetWidth - b.clientWidth);
  if (td.offsetTop - top < b.scrollTop) b.scrollTop = td.offsetTop - top;
  else if (td.offsetTop + td.offsetHeight > b.scrollTop + b.clientHeight) b.scrollTop = td.offsetTop + td.offsetHeight - b.clientHeight;
}, { deep: true });
defineExpose({ edit, focus: () => box.value?.focus(), top: () => { if (box.value) { box.value.scrollTop = 0; box.value.focus(); } } });
watch(() => props.rows, () => { if (box.value) box.value.scrollTop = 0; });
</script>

<template>
  <div class="gridbox" ref="box" :class="{ resizing: drag }" tabindex="0" aria-label="Rows" @click="onClick" @dblclick="onDouble" @contextmenu="onMenu" @keydown="onKey">
    <table class="grid" :class="{ fixed, ed: can }" :style="fixed ? { width: `${total}px` } : { '--cell': room }">
      <colgroup v-if="fixed">
        <col :style="{ width: `${rnw}px` }">
        <col v-for="(c, i) in columns" :key="i" :style="{ width: `${widths?.[c.name]}px` }">
        <col>
      </colgroup>
      <thead>
        <tr>
          <th class="rn" />
          <th v-for="(c, i) in columns" :key="i" :class="{ digits: c.kind === 'number' }" :aria-sort="sorted(c)">
            <button :title="hint(c)" @click.stop="emit('sort', c.name, i)">
              <Icon v-if="c.key" name="key" /><span>{{ c.name }}</span><small>{{ c.type }}</small>
              <Icon :name="!sorted(c) ? 'sort' : sort?.desc ? 'down' : 'up'" :class="{ hint: !sorted(c) }" />
            </button>
            <span class="grip" :class="{ on: drag?.name === c.name }" role="separator" aria-orientation="vertical" tabindex="0"
                  :aria-label="`Width of ${c.name}`" :title="`Drag to set the width of ${c.name}, or double-click to fit it`"
                  @pointerdown="grab(c, $event)" @pointermove="move" @pointerup="stop" @pointercancel="stop" @lostpointercapture="stop"
                  @dblclick.stop="fit(c)" @keydown="gripKey(c, $event)" />
          </th>
          <th class="fill" aria-hidden="true" />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(a, i) in added" :key="`new ${a.id}`" class="new touched" :data-r="i - added.length">
          <td class="rn"><button class="rowx" data-do="row" tabindex="-1" title="Remove this new row (Delete)" aria-label="Remove this new row"><Icon name="x" /></button></td>
          <td v-for="(c, k) in columns" :key="k" :data-c="k" :class="{ digits: c.kind === 'number', sel: at?.row === i - added.length && at.column === k, editing: isAt(i - added.length, k) }">
            <span v-if="!Object.hasOwn(a.set, c.name)" class="null">default</span>
            <span v-else :class="{ null: a.set[c.name] === null }">{{ brief(asCell(a.set[c.name])).text }}</span>
            <div v-if="editing && isAt(i - added.length, k)" class="celledit" :class="{ long: editing.text.length > 40 || editing.text.includes('\n'), stamp: dateKind(columns[k]) === 'datetime' }">
              <textarea ref="field" v-model="editing.text" rows="1" :aria-label="c.name" :placeholder="editing.none ? 'NULL' : editing.unset ? 'default' : ''" spellcheck="false"
                        @input="editing.none = false; editing.touched = true; typing = true" @keydown="boxKey" @blur="left($event.relatedTarget)" />
              <button v-if="c.nullable" type="button" tabindex="-1" :class="{ on: editing.none }" :aria-pressed="editing.none" @mousedown.prevent @click="toggleNull">NULL</button>
              <button type="button" class="roomy" tabindex="-1" title="Edit it in the panel" aria-label="Edit it in the panel" @mousedown.prevent @click="toPanel"><Icon name="more" /></button>
            </div>
          </td>
          <td class="fill" aria-hidden="true" />
        </tr>
        <tr v-for="(r, i) in rows" :key="first + i" :data-r="i" :class="{ del: edited[i]?.gone, touched: edited[i] }">
          <td class="rn"><span class="rnn">{{ first + i + 1 }}</span>
            <button v-if="can || edited[i]" class="rowx" data-do="row" tabindex="-1" :title="edited[i] ? 'Revert this row' : 'Delete this row (Delete)'"
                    :aria-label="`${edited[i] ? 'Revert' : 'Delete'} row ${first + i + 1}`"><Icon :name="edited[i] ? 'undo' : 'x'" /></button></td>
          <td v-for="(v, k) in r.map((_v, n) => cellAt(i, n))" :key="k" :data-c="k" :title="saysTheirs(i, k)"
              :class="{ digits: columns[k].kind === 'number', sel: at?.row === i && at.column === k, bigv: brief(v).more, ch: changed(i, k), clash: theirs(i, k) !== undefined, editing: isAt(i, k) }">
            <button v-if="columns[k].fk && typeof v === 'string'" class="fk" data-do="follow" :title="`Open in ${columns[k].fk?.table}`">{{ v }}</button>
            <span v-else :class="{ null: v === null, blob: v !== null && !brief(v).plain }">{{ brief(v).text }}</span>
            <button v-if="brief(v).more" class="valb" data-do="open" tabindex="-1" title="Show all of it (Space)" :aria-label="`Show all of ${columns[k].name}`"><Icon name="more" /></button>
            <div v-if="editing && isAt(i, k)" class="celledit" :class="{ long: editing.text.length > 40 || editing.text.includes('\n'), stamp: dateKind(columns[k]) === 'datetime' }">
              <textarea ref="field" v-model="editing.text" rows="1" :aria-label="columns[k].name" :placeholder="editing.none ? 'NULL' : ''" spellcheck="false"
                        @input="editing.none = false; editing.touched = true; typing = true" @keydown="boxKey" @blur="left($event.relatedTarget)" />
              <button v-if="columns[k].nullable" type="button" tabindex="-1" :class="{ on: editing.none }" :aria-pressed="editing.none" @mousedown.prevent @click="toggleNull">NULL</button>
              <button type="button" class="roomy" tabindex="-1" title="Edit it in the panel" aria-label="Edit it in the panel" @mousedown.prevent @click="toPanel"><Icon name="more" /></button>
            </div>
          </td>
          <td class="fill" aria-hidden="true" />
        </tr>
      </tbody>
    </table>
    <CellPicker v-if="editing && anchor" ref="picker" :key="`${editing.row} ${editing.column}`" :column="columns[editing.column]" :text="editing.text" :none="editing.none" :unset="editing.unset && !editing.touched"
                :typing="typing" :anchor="anchor" :look="look" @set="picked" @take="picked" @done="finish(true)" @leave="left" />
  </div>
</template>
