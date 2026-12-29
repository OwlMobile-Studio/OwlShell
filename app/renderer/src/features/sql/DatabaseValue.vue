<script lang="ts">
import { ref as shared } from "vue";
// How wide it is, the same in every tab, until the app is closed.
const valueWidth = shared(440);
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import Icon from "../../shared/Icon.vue";
import { copyCell, saveValue, closeValue, editsOf, bytesIn, putFile, refreshValue, setNull, typeCell, viewOf } from "../../store.ts";
import { bytes, hexLines, jsonWrong, kindOfBytes, layOut, likeStored, mayBeJson, pictureOf } from "./dbvalues.ts";
import { idOf, likeBefore, meant } from "./dbedits.ts";
import { handlerOf } from "../../shared/drag.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { TablePage } from "../../../../types/db.ts";
import type { TableView } from "../../shared/store/state.ts";
import type { LocalGroup, QueryTab, TableTab } from "../../../../types/state.ts";

// The whole of one value, beside the rows. It goes along to other cells, and is
// changed here where the rows can be. Like in a cell, what you typed is kept
// when you leave it, and saved with the row.
const props = defineProps<{ group: LocalGroup; tab: TableTab | QueryTab; view: TableView; can?: boolean }>();
const emit = defineEmits<{ back: [] }>();
const raw = ref(false);
const column = computed(() => (props.view.at && props.view.page?.columns[props.view.at.column]) || null);
const text = computed(() => (props.view.value && "text" in props.view.value ? props.view.value : null));
const binary = computed(() => (props.view.value && "bytes" in props.view.value ? props.view.value : null));
const typed = computed(() => !!props.view.value && "typed" in props.view.value);
const none = computed(() => !!props.view.value && "none" in props.view.value);
const json = computed(() => (text.value && !text.value.cut && mayBeJson(column.value?.kind || "text") ? layOut(text.value.text) : null));
// Safe as HTML: the highlighter escapes everything it was given. A long one is
// shown as it is, which is as quick as it gets.
const paint = (t: string) => (looksJson.value && t.length < 128 * 1024 ? highlightLines(t.split("\n"), "json").join("\n") : null);
const coloured = computed(() => (json.value && !raw.value ? paint(json.value) : null));
const size = computed(() => {
  if (binary.value) return bytes(binary.value.bytes);
  const n = draft.value ? [...draft.value.text].length : text.value?.size;
  return n === undefined ? "" : `${n.toLocaleString("en")} character${n === 1 ? "" : "s"}`;
});
const save = () => {
  const b = binary.value, name = (column.value?.name || "value").replace(/[^\p{L}\p{N}._-]+/gu, "_");
  saveValue(props.group, props.tab, `${name}.${b ? kindOfBytes(b.head).ending : json.value ? "json" : "txt"}`);
};

// ---- a picture, or bytes to be read --------------------------------------------
const MOST = 16 << 20;                // of a picture, which goes to the window whole
const from = computed(() => (props.view.value && "from" in props.view.value ? props.view.value.from : undefined));
const inside = ref<{ picture?: string; hex?: string; error?: string } | null>(null);
const sides = ref("");
let asked = 0;
async function look(asHex = false) {
  const b = binary.value, mine = ++asked;
  inside.value = null;
  sides.value = "";
  if (!b?.bytes) return;
  const type = asHex || b.bytes > MOST ? null : pictureOf(b.head), r = await bytesIn(props.group, props.tab, from.value, !!type);
  if (mine !== asked) return;
  inside.value = "error" in r ? { error: r.error } : type ? { picture: `data:${type};base64,${r.data}` } : { hex: hexLines(r.data) };
}
watch(binary, () => look(), { immediate: true });
const measured = (e: Event) => { const i = e.target as HTMLImageElement; sides.value = `${i.naturalWidth} \u00d7 ${i.naturalHeight}`; };
const canPut = computed(() => !!props.can && column.value?.kind === "binary" && props.tab.kind === "table");
const put = () => { if (props.view.at && column.value && props.tab.kind === "table") putFile(props.group, props.tab, props.view.at.row, column.value.name); };

// ---- changing it -------------------------------------------------------------
// Where a draft belongs is written in it: by the time it is kept, the rows can
// have moved on to another cell, or to another table.
// `was` is what it was a moment ago, and `stored` what the database has: how that
// is written is how yours will be, also after it was broken for a while.
interface Draft { tab: TableTab; group: LocalGroup; page: TablePage; row: number; name: string; text: string; was: string | null; stored: string | null; full?: string }
const draft = ref<Draft | null>(null);
let wanted = false;                   // to be typed in, once the value is there
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
const ready = computed(() => !!props.can && !!column.value && column.value.kind !== "binary" && !(props.view.value && ("busy" in props.view.value || "error" in props.view.value)) && !text.value?.cut);
const shown = computed(() => (json.value && !raw.value ? json.value : text.value?.text ?? ""));
const now = computed({
  get: () => draft.value?.text ?? shown.value,
  set: v => {
    const { at, page } = props.view, c = column.value;
    if (draft.value) { draft.value.text = v; return; }
    if (!at || !page || !c || props.tab.kind !== "table" || v === shown.value) return;
    const cell = at.row < 0 ? null : page.rows[at.row][at.column], long = cell !== null && typeof cell === "object" && !typed.value;
    const id = page.keys?.[at.row], had = id && editsOf(props.tab)?.rows[idOf(id)]?.full[c.name], was = text.value?.text ?? null;
    draft.value = { tab: props.tab, group: props.group, page, row: at.row, name: c.name, text: v, was, stored: typeof cell === "string" ? cell : had ?? (long ? was : null), ...(long && text.value ? { full: text.value.text } : {}) };
  },
});
const looksJson = computed(() => !!column.value && (column.value.kind === "json" || !!json.value || (column.value.kind === "text" && !!draft.value && /^\s*[[{]/.test(draft.value.text) && jsonWrong(draft.value.text) === null)));
const wrong = computed(() => (ready.value && looksJson.value && now.value.length < 1024 * 1024 ? jsonWrong(now.value) : null));
function keep() {
  const d = draft.value;
  draft.value = null;
  if (!d || viewOf(d.tab)?.page !== d.page) return;
  const c = d.page.columns.find(x => x.name === d.name)!, was = d.was;
  const value = meant(likeBefore(raw.value ? d.text : likeStored(d.text, d.stored), d.stored), c);
  if (value === was && was !== null) return;
  typeCell(d.tab, d.row, d.name, value, d.full);
  refreshValue(d.group, d.tab);
}
watch(() => [props.tab.id, props.view.at?.row, props.view.at?.column, props.view.page], () => { wanted = false; keep(); });
onBeforeUnmount(keep);
function show(asStored: boolean) { keep(); raw.value = asStored; }
const tidy = () => { const t = layOut(now.value); if (t !== null) now.value = t; };
function toNull() {
  const { at } = props.view;
  draft.value = null;
  if (at && column.value && props.tab.kind === "table") setNull(props.group, props.tab, at.row, column.value.name);
}
function key(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.ctrlKey && e.key.toLowerCase() === "s") return keep();        // and on, to whoever saves
  if (e.key === "Enter" && e.ctrlKey) keep(); else if (e.key === "Escape") draft.value = null; else return;
  e.preventDefault();
  e.stopPropagation();
  emit("back");
}
async function focus() {
  wanted = !ready.value;
  await nextTick();
  if (!wanted) editor.value?.focus();
}
watch(ready, r => { if (r && wanted) focus(); });
defineExpose({ focus });

// ---- how wide it is
let grabbed = 0, start = 0;
const wide = (px: number) => { valueWidth.value = Math.round(Math.max(240, Math.min(px, innerWidth * 0.75))); };
const drag = (e: PointerEvent) => wide(start + grabbed - e.clientX);
function grab(e: PointerEvent) {
  const edge = handlerOf(e);
  grabbed = e.clientX; start = edge.parentElement!.offsetWidth;
  edge.setPointerCapture(e.pointerId);
  edge.addEventListener("pointermove", drag);
  edge.addEventListener("pointerup", () => edge.removeEventListener("pointermove", drag), { once: true });
}
function edgeKey(e: KeyboardEvent) {
  const by = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0;
  if (by) { e.preventDefault(); wide(valueWidth.value + by); }
}
</script>

<template>
  <section class="dbvalue" :aria-label="`Value of ${column?.name}`" :style="{ '--vw': `${valueWidth}px` }">
    <div class="vedge" role="separator" aria-orientation="vertical" aria-label="Width of the value" tabindex="0" @pointerdown.prevent="grab" @keydown="edgeKey" />
    <div class="dbtools">
      <b class="cut">{{ column?.name }}</b>
      <span class="dim small cut grow1">{{ column?.type }}{{ size ? `  \u00b7  ${size}` : "" }}</span>
      <button class="icon" title="Close (Esc)" aria-label="Close the value" @click="closeValue(tab)"><Icon name="x" /></button>
    </div>
    <template v-if="ready">
      <div class="vedit" @keydown="key" @focusout="keep">
        <CodeEditor ref="editor" v-model="now" :label="`Value of ${column?.name}`" :paint="paint" />
        <span v-if="!now && !draft && !text" class="vnull null" aria-hidden="true">{{ none ? "NULL" : "default" }}</span>
      </div>
      <div v-if="wrong" class="vwrong small" role="status">{{ column?.kind === "json" ? wrong : `Not JSON any more. ${wrong}` }}</div>
    </template>
    <div v-else class="vbody">
      <p v-if="view.value && 'busy' in view.value" class="dim">Reading&hellip;</p>
      <p v-else-if="view.value && 'error' in view.value && view.value.error" class="brerr" role="alert">{{ view.value.error }}</p>
      <p v-else-if="none" class="null">NULL</p>
      <p v-else-if="!view.value" class="dim">The default, which the database fills in.</p>
      <template v-else-if="binary">
        <p>{{ binary.bytes ? kindOfBytes(binary.head).name : "Empty" }}<span v-if="sides" class="dim">, {{ sides }}</span><span v-if="from" class="dim">, from {{ from.name }}. Not saved yet.</span></p>
        <img v-if="inside?.picture" class="vpic" :src="inside.picture" :alt="`Picture in ${column?.name}`" @load="measured" @error="look(true)">
        <template v-else-if="binary.bytes">
          <pre class="vhex">{{ inside?.hex ?? binary.head.replace(/(..)/g, "$1 ") }}</pre>
          <p v-if="inside?.error" class="brerr">{{ inside.error }}</p>
          <p v-else-if="inside && binary.bytes > 4096" class="dim small">The first 4 KB of it. {{ typed ? "" : "Save it as a file to have all of it." }}</p>
        </template>
      </template>
      <pre v-else-if="coloured !== null" v-html="coloured"></pre>
      <pre v-else-if="text" :class="{ prose: !json }">{{ json && !raw ? json : text.text }}</pre>
      <p v-if="text?.cut" class="dim small">That is only the beginning of it{{ can ? ", so it cannot be changed here" : "" }}.</p>
    </div>
    <div class="dbtools dbfoot">
      <div v-if="json" class="segmented" role="group" aria-label="How to show it">
        <button class="seg" :class="{ on: !raw }" :aria-pressed="!raw" @click="show(false)">Formatted</button>
        <button class="seg" :class="{ on: raw }" :aria-pressed="raw" @click="show(true)">As stored</button>
      </div>
      <button v-if="ready && draft && looksJson && !raw && !wrong" class="plain" title="Lay it out again" @mousedown.prevent @click="tidy">Format</button>
      <span class="grow1" />
      <button v-if="canPut" class="plain" title="Put the content of a file in its place" @click="put">{{ binary ? "Replace" : "Choose a file" }}&hellip;</button>
      <button v-if="can && column?.nullable && !none" class="plain" @mousedown.prevent @click="toNull">Set NULL</button>
      <button v-if="text" class="plain" @click="copyCell(group, tab)">Copy</button>
      <button v-if="(text || binary) && !typed" class="plain" title="Save as a file" @click="save">Save&hellip;</button>
    </div>
  </section>
</template>
