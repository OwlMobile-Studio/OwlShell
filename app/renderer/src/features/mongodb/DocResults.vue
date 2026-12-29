<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import DocLines from "./DocLines.vue";
import Icon from "../../shared/Icon.vue";
import DocValue from "./DocValue.vue";
import { state, ui, countDocEdits, deleteDoc, docEditsOf, editDoc, editOf, moreOfEdit, openJson, revertDoc, revertDocs, reviewDocs, settledDocs, whyNotDocs, copyDoc, countDocs, databaseOf, docsOf, docViewOf, findAlso, moreOf, openCollection, pageDocs, reloadDocs, savePrefs, sizeDocs, exportDocs, sortDocs, stopDocs } from "../../store.ts";
import { at, brief, canAsk, canFind, canType, type Hand, columnsOf, hasMore, opens, orderOf, planText } from "./docs.ts";
import { SIZES } from "../../../../db/rules.ts";
import type { DocNode } from "../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../types/state.ts";

// The documents that came, as a list that unfolds or as a grid. `sql`: they were
// asked for in SQL, which became `command`.
const props = defineProps<{ group: LocalGroup; tab: DocTab; sql?: boolean; command?: string }>();
const view = computed(() => docViewOf(props.tab));
const page = computed(() => view.value?.page || null);
const live = computed(() => !!databaseOf(props.group)?.link?.open);
const typed = computed(() => view.value?.error?.typed || null);
const PART = { filter: "Filter", fields: "Fields", sort: "Sort", sql: "Query", step: "Step", keys: "Fields", partial: "Only for", rules: "Rules" };

const n = (x: number) => x.toLocaleString();
const guess = computed(() => (props.tab.filter.trim() || props.sql ? undefined : docsOf(props.group)?.in[props.tab.database]?.sizes[props.tab.collection]));
const range = computed(() => {
  const p = page.value;
  if (!p?.docs.length) return "";
  if (p.capped) return `${n(p.from + 1)}\u2013${n(p.from + p.docs.length)} of the first ${n(p.total || 0)}`;
  const all = view.value?.count != null ? ` of ${n(view.value.count)}` : !p.more ? ` of ${n(p.from + p.docs.length)}` : guess.value !== undefined ? ` of ~${n(guess.value)}` : "";
  return `${n(p.from + 1)}\u2013${n(p.from + p.docs.length)}${all}${p.short ? ", as they are too big for a full page" : ""}`;
});
const copied = ref(false);
async function copyCommand() {
  if (!page.value) return;
  await navigator.clipboard.writeText(page.value.command).catch(() => {});
  copied.value = true;
  setTimeout(() => { copied.value = false; }, 1500);
}

// ---- what is on screen: the new ones, and the page with your changes in it. `on` is
// what it unfolds by, and `doc` its place in the page.
interface Shown { key: string; on: string; doc: number; node: DocNode; e?: ReturnType<typeof editOf> }
const why = computed(() => (props.sql ? "" : whyNotDocs(props.group, props.tab)));
const can = computed(() => !props.sql && live.value && !!page.value && !why.value);
const unsaved = computed(() => (props.sql ? 0 : countDocEdits(props.tab.id)));
const shown = computed<Shown[]>(() => [
  ...(props.sql ? [] : docEditsOf(props.tab)?.added || []).map(e => ({ key: e.key, on: e.key, doc: -1, node: e.node, e })),
  ...(page.value?.docs || []).map((d, i): Shown => { const key = page.value!.keys?.[i] || "", e = key && !props.sql ? editOf(props.tab, key) : undefined; return { key, on: String(i), doc: i, node: e?.node || d, ...(e ? { e } : {}) }; })]);
const cardClass = (s: Shown) => (!s.e ? "" : s.e.was === null ? "new" : s.e.gone ? "del" : "chd");
const edits = (s: Shown) => can.value && !s.e?.gone && (!!s.key || s.doc < 0);

// ---- changing one value
const editing = ref<{ key: string; path: string; bad: string } | null>(null);
async function edit(s: Shown, names: string[], node: DocNode, path: number[]) {
  if (!edits(s) || names[0] === "_id" || node.kids) return;
  if (!canType(node)) { openJson(props.group, props.tab, s.key); return; }
  if (node.cut) await moreOn(s, path, node);                    // all of it, or the rest would be lost
  if (node.cut) { openJson(props.group, props.tab, s.key); return; }
  editing.value = { key: s.key, path: JSON.stringify(names), bad: "" };
}
// Leaving one for another keeps the first, and by then the second is what is edited.
const isAt = (s: Shown, names: string[]) => editing.value?.key === s.key && editing.value.path === JSON.stringify(names);
async function set(s: Shown, names: string[], type: string, text: string) {
  const bad = await editDoc(props.group, props.tab, s.key, { do: "set", path: names, type, text });
  if (!isAt(s, names)) { if (bad) alert(`${names.at(-1)} stays as it was. ${bad}`); return; }
  if (bad) editing.value!.bad = bad; else editing.value = null;
}
const cancel = (s: Shown, names: string[]) => { if (isAt(s, names)) editing.value = null; };
async function change(s: Shown, what: "remove" | "revert", names: string[]) { const bad = await editDoc(props.group, props.tab, s.key, { do: what, path: names }); if (bad) alert(bad); }
const handOf = (s: Shown): Hand | null => (!edits(s) ? null : {
  editing: editing.value?.key === s.key ? editing.value.path : null, bad: editing.value?.bad || "", clash: s.e?.clash || [],
  edit: (names, node, path) => { edit(s, names, node, path); }, set: (names, type, text) => { set(s, names, type, text); }, cancel: names => cancel(s, names),
  drop: names => { change(s, "remove", names); }, back: names => { change(s, "revert", names); } });
// One that is still being typed counts, and one that is wrong keeps it from saving.
async function save() {
  (document.activeElement as HTMLElement | null)?.blur();
  await settledDocs(props.tab);
  await nextTick();
  if (unsaved.value && can.value && !editing.value) reviewDocs(props.group, props.tab);
}
defineExpose({ save });
watch(() => [page.value, props.tab.id], () => { editing.value = null; });

// What had the keyboard is gone then, and Ctrl+S has to reach this tab. A dialog hands
// it back first, once it has really closed.
watch(() => !!editing.value || !!ui.docJson || !!ui.docSaving, on => { if (!on) setTimeout(() => { if (state.current?.id === props.tab.id && document.activeElement === document.body) list.value?.focus({ preventScroll: true }); }); }, { flush: "post" });

// ---- unfolding. `open` has the document before the path.
const openIn = (doc: string) => (view.value!.open[doc] ||= {});
function moreOn(s: Shown, path: number[], node: DocNode): Promise<void> { return s.e ? moreOfEdit(props.group, props.tab, s.e, path, node) : moreOf(props.group, props.tab, s.doc, path, node); }
function fold(s: Shown, path: number[], node: DocNode) {
  const open = openIn(s.on), id = path.join(".");
  if (open[id]) { delete open[id]; return; }
  open[id] = true;
  if ((node.cut && node.t === "string") || (hasMore(node) && !node.kids!.length)) moreOn(s, path, node);
}
function menu(where: { x: number; y: number }, s: Shown, path: number[], names: string[], node: DocNode) {
  // In a list, a number is a place, and what is asked is whether the list has it.
  let x: DocNode | undefined = s.node;
  const steps: string[] = [];
  for (const i of path) { const k: { name: string; value: DocNode } | undefined = x?.kids?.[i]; if (x?.t !== "array" && k) steps.push(k.name); x = k?.value; }
  const on = edits(s), mine = on && names[0] !== "_id", doc = s.e ? { was: s.e.was, now: s.e.now } : s.doc;
  ui.menu = { ...where, items: [
    { label: "Copy value", disabled: !live.value, action: () => copyDoc(props.group, props.tab, doc, path) },
    { label: "Copy document", disabled: !live.value, action: () => copyDoc(props.group, props.tab, doc) },
    { sep: true },
    { label: `Show documents with this ${names.at(-1)?.slice(0, 40) || "value"}`, disabled: !live.value || !!props.tab.steps || !canFind(steps, node) || (props.sql && !!props.tab.fields), action: () => findAlso(props.group, props.sql ? openCollection(props.group, props.tab.database, props.tab.collection) : props.tab, steps, node) },
    ...(props.sql || why.value ? [] : [{ sep: true as const },
      { label: "Edit value", disabled: !mine || !!node.kids || node.mark === "gone", action: () => edit(s, names, node, path) },
      node.mark ? { label: "Put this field back", disabled: !mine, action: () => { change(s, "revert", names); } } : { label: "Remove this field", disabled: !mine, action: () => { change(s, "remove", names); } },
      { sep: true as const },
      { label: "Edit as JSON\u2026", disabled: !on, action: () => openJson(props.group, props.tab, s.key) },
      { label: "Add a copy\u2026", disabled: !can.value, action: () => openJson(props.group, props.tab, s.key, true) },
      ...(s.e && s.e.was !== null ? [{ label: "Revert this document", action: () => revertDoc(props.tab, s.key) }] : []),
      ...(s.e?.gone ? [] : [{ label: s.doc < 0 ? "Remove this new document" : "Delete this document", disabled: !on, action: () => { deleteDoc(props.group, props.tab, s.key); } }])]),
  ] };
}

// ---- the grid
const columns = computed(() => (!page.value || !state.prefs.docGrid ? [] : props.tab.names?.length ? props.tab.names : [...new Set([...columnsOf(page.value), ...shown.value.flatMap(s => (s.e ? s.node.kids!.map(k => k.name) : []))])]));
const field = (s: Shown, c: string): DocNode => s.node.kids![at(s.node, c)]!.value;
const list = ref<HTMLElement | null>(null);
async function toList(s: Shown, i: number, node: DocNode) {
  savePrefs({ docGrid: false });
  if (!openIn(s.on)[String(i)]) fold(s, [i], node);
  await nextTick();
  list.value?.querySelector(`[data-d="${s.on}"]`)?.scrollIntoView({ block: "start" });
}
watch(page, () => { list.value?.scrollTo(0, 0); });
</script>

<template>
  <div class="docsay small">
    <span v-if="page?.plan && planText(page.plan)" :class="page.plan.all ? 'hot' : 'dim'" :title="page.plan.all ? 'An index on what you filter or sort by would help. It reads until the page is full, or to the end.' : ''">{{ planText(page.plan) }}</span>
    <code v-if="page && page.command !== command" class="cut" :title="page.command">{{ page.command }}</code><span v-else class="grow1" />
    <button v-if="page && page.command !== command" class="link" title="Copy it for mongosh" @click="copyCommand">{{ copied ? "Copied" : "Copy" }}</button>
    <div class="segmented" role="group" aria-label="How to show the documents">
      <button class="seg" :class="{ on: !state.prefs.docGrid }" :aria-pressed="!state.prefs.docGrid" @click="savePrefs({ docGrid: false })">List</button>
      <button class="seg" :class="{ on: state.prefs.docGrid }" :aria-pressed="state.prefs.docGrid" @click="savePrefs({ docGrid: true })">Grid</button>
    </div>
    <span v-if="why" class="dim">{{ why }}</span>
    <button v-else-if="!sql" class="plain" :disabled="!can" @click="openJson(group, tab, null)">Add document</button>
    <button class="icon" :disabled="!live" title="Load again" aria-label="Load again" @click="reloadDocs(group, tab)"><Icon name="rerun" /></button>
  </div>

  <div class="dbsplit" :class="{ busy: view?.busy }">
    <div v-if="view?.error" class="dbnone"><div class="dbbad" role="alert">{{ typed?.part === "step" ? `Step ${(typed.step || 0) + 1}${typed.at >= 0 ? `, character ${typed.at + 1}` : ""}: ` : typed && typed.at >= 0 ? `${PART[typed.part]}, character ${typed.at + 1}: ` : "" }}{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div></div>
    <div v-else-if="!page" class="dbnone dim" role="status">{{ live ? "Reading\u2026" : "" }}</div>
    <div v-else-if="!shown.length" class="dbnone dim">{{ tab.page ? "There are no more documents." : tab.steps ? "Nothing came out." : tab.filter.trim() || sql ? "No documents match." : "This collection is empty." }}</div>
    <div v-else ref="list" class="docbox" tabindex="0" aria-label="Documents">
      <template v-if="!state.prefs.docGrid">
        <article v-for="s in shown" :key="s.doc < 0 ? s.key : `${page.from + s.doc}`" class="doc" :class="cardClass(s)" :data-d="s.on">
          <span class="docbtns">
            <button v-if="s.e && s.e.was !== null" class="icon" title="Revert this document" aria-label="Revert this document" @click="revertDoc(tab, s.key)"><Icon name="undo" /></button>
            <button v-if="edits(s)" class="icon" title="Edit as JSON" aria-label="Edit as JSON" @click="openJson(group, tab, s.key)"><Icon name="pencil" /></button>
            <button class="icon" title="Copy this document" aria-label="Copy this document" :disabled="!live" @click="copyDoc(group, tab, s.e || s.doc)"><Icon name="copy" /></button>
            <button v-if="edits(s)" class="icon" :title="s.doc < 0 ? 'Remove this new document' : 'Delete this document'" :aria-label="s.doc < 0 ? 'Remove this new document' : 'Delete this document'" @click="deleteDoc(group, tab, s.key)"><Icon name="x" /></button>
          </span>
          <DocLines :kids="s.node.kids!" :path="[]" :names="[]" :depth="0" :open="view!.open[s.on] || {}" :hand="handOf(s)" @fold="(p, v) => fold(s, p, v)" @more="(p, v) => moreOn(s, p, v)" @menu="(a, p, names, v) => menu(a, s, p, names, v)" />
          <button v-if="hasMore(s.node)" class="link small docrest" @click="moreOn(s, [], s.node)">Show more: {{ n(s.node.kids!.length) }} of {{ n(s.node.size!) }} fields</button>
        </article>
      </template>
      <table v-else class="grid" :class="{ ed: can }">
        <thead><tr><th class="rn" /><th v-for="c in columns" :key="c" :aria-sort="orderOf(tab.sort, c)">
          <button :disabled="sql || !live || !canAsk([c])" :title="sql ? 'The query says how it is sorted' : `Sort by ${c}`" @click="sortDocs(group, tab, c)"><span>{{ c }}</span><Icon v-if="!sql" :name="!orderOf(tab.sort, c) ? 'sort' : orderOf(tab.sort, c) === 'descending' ? 'down' : 'up'" :class="{ hint: !orderOf(tab.sort, c) }" /></button></th></tr></thead>
        <tbody><tr v-for="s in shown" :key="s.doc < 0 ? s.key : page.from + s.doc" :class="cardClass(s)"><td class="rn"><span class="rnn">{{ s.doc < 0 ? "" : page.from + s.doc + 1 }}</span></td>
          <template v-for="c in columns" :key="c">
            <td v-if="at(s.node, c) < 0"><span class="null" :title="hasMore(s.node) ? 'This document has more fields than are shown here' : 'This document has no such field'">{{ hasMore(s.node) ? "\u2026" : "missing" }}</span></td>
            <td v-else :class="{ ch: !!field(s, c).mark && cardClass(s) === 'chd', gone: field(s, c).mark === 'gone' }" @contextmenu.prevent="menu({ x: $event.clientX, y: $event.clientY }, s, [at(s.node, c)], [c], field(s, c))" @dblclick="edit(s, [c], field(s, c), [at(s.node, c)])">
              <DocValue v-if="isAt(s, [c])" :node="field(s, c)" :label="c" :bad="editing!.bad" @set="(t, x) => set(s, [c], t, x)" @cancel="cancel(s, [c])" />
              <button v-else-if="opens(field(s, c)) && field(s, c).kids" class="dv link" :class="field(s, c).t" title="Show it in the list" @click="toList(s, at(s.node, c), field(s, c))">{{ brief(field(s, c)) }}</button>
              <span v-else class="dv" :class="field(s, c).t" :title="field(s, c).was !== undefined ? `${field(s, c).t}, was ${field(s, c).was}` : field(s, c).t">{{ brief(field(s, c)) }}</span></td>
          </template></tr></tbody>
      </table>
    </div>
  </div>

  <div class="dbtools dbfoot docfoot" :class="{ pend: unsaved }">
    <span class="dim small">{{ range }}</span>
    <button v-if="page?.docs.length && page.more && page.total === undefined && view?.count === null && !view.busy" class="small dbcount" :disabled="!live" :title="view.counting ? 'Stop counting' : 'Reads every one that matches, which can take a while'" @click="view.counting ? stopDocs(group, tab) : countDocs(group, tab)">{{ view.counting ? "Counting… Stop" : "Count" }}</button>
    <button v-if="view?.busy && live" class="small dbcount withicon" @click="stopDocs(group, tab)"><Icon name="stop" />Stop</button>
    <span class="grow1 dim small">{{ view?.busy ? "Reading\u2026" : page ? `${n(page.ms)} ms${can && !unsaved && page.docs.length ? "  \u00b7  double-click a value to edit it" : ""}` : "" }}</span>
    <label class="dbsize dim small"><span>Documents on a page</span>
      <select class="field" aria-label="Documents on a page" title="Documents on a page" :value="tab.size" :disabled="!live" @change="sizeDocs(group, tab, Number(($event.target as HTMLSelectElement).value))"><option v-for="s in SIZES" :key="s" :value="s">{{ n(s) }}</option></select>
    </label>
    <button v-if="page?.docs.length" class="plain" :disabled="!live" title="Save all of what this shows as a file, not only this page" @click="exportDocs(group, tab)">Export&hellip;</button>
    <button class="plain" :disabled="!live || !tab.page" @click="pageDocs(group, tab, tab.page - 1)">Previous</button>
    <button class="plain" :disabled="!live || !page?.more" @click="pageDocs(group, tab, tab.page + 1)">Next</button>
    <template v-if="unsaved || (page && !sql && !why)">
      <span class="dbsep" />
      <span v-if="unsaved" class="small" role="status">{{ n(unsaved) }} <span class="docword">{{ unsaved === 1 ? "document" : "documents" }} </span>not saved</span>
      <button class="plain" :disabled="!unsaved" title="Put every document back as it was" @click="revertDocs(tab)">Revert</button>
      <button class="solid withicon" :disabled="!unsaved || !can" title="Look at what is sent and save (Ctrl+S)" @click="save"><Icon name="save" />Save</button>
    </template>
  </div>
</template>
