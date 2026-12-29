<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "./Icon.vue";
import { digitsOf, escape, numberLines } from "./hl.ts";
import type { Offer } from "../store.ts";
import type { Suggestion, Suggestions } from "../features/database/sqlsuggest.ts";

// Text with its colours, to be typed in. A textarea cannot hold colour, so the
// colour goes behind it: the same text, highlighted, in a layer the pointer
// never reaches, with the textarea over it in transparent ink and only its
// caret showing. The two layers share one CSS rule, which is what keeps a
// glyph over its own colour.
//
// So the layer below is what you read, and it is painted with the very
// keystroke that changed the text. Waiting for a pause in the typing made the
// letters themselves appear a tenth of a second behind the caret.
//
// Highlighting runs over the whole text, and on a big one that is too slow to
// do on every key. Then the layer shows the plain text at once instead, and
// the colour follows a moment after the typing stops. Above PAINT_MAX there is
// no colour at all.
const PAINT_MAX = 128 * 1024;
const BUDGET = 12;                    // ms; longer than this and a keystroke would be felt
// `numbers` is a column of its own beside text that does not wrap, and stays
// put when that is scrolled sideways. `wrapped` numbers the lines of text that
// does wrap, where only the layer itself knows how high each one is.
const text = defineModel<string>({ required: true });
const props = defineProps<{ label: string; paint: (text: string) => string | null; numbers?: boolean; wrapped?: boolean; hint?: string; pairs?: boolean; suggest?: (text: string, at: number, asked: boolean) => Offer }>();

const painted = ref<string | null>(null);
const box = ref<HTMLTextAreaElement | null>(null);
const under = ref<HTMLElement | null>(null);
const gutter = ref<HTMLElement | null>(null);
let brush: ReturnType<typeof setTimeout> | undefined;
let slow = false;                     // the last paint was too slow to repeat on every key
function paintNow(t: string): void {
  if (t.length > PAINT_MAX) { painted.value = null; slow = true; return; }
  const began = performance.now();
  painted.value = props.paint(t) || null;
  slow = performance.now() - began > BUDGET;
}
paintNow(text.value);
watch(text, t => {
  clearTimeout(brush);
  if (!slow) return paintNow(t);      // the usual way: the letters are there as they are typed
  painted.value = null;               // the words at once, their colour when the typing stops
  brush = setTimeout(() => paintNow(t), 90);
});
onBeforeUnmount(() => clearTimeout(brush));

// One layer, always, so a text that loses its colour for a moment does not
// swap the node under the caret.
// Every mark is laid out again with every key, so a text too big for colour is
// too big for these as well.
const marked = computed(() => !!props.wrapped && text.value.length <= PAINT_MAX);
const shown = computed(() => {
  const html = painted.value ?? escape(text.value);
  return (marked.value ? numberLines(html) : html) + "\n";
});

const input = (e: Event) => {
  text.value = (e.target as HTMLTextAreaElement).value;
  const how = (e as InputEvent).inputType || "";
  if (how === "insertText" && !(e as InputEvent).isComposing || (offer.value && how === "deleteContentBackward")) ask(false); else shut();
};

// ---- what could come next ----------------------------------------------------
// What fits is worked out by whoever has this editor. Here it is shown, chosen
// from and put in, in a way that the field's own Ctrl+Z takes back.
const SEEN = 8;                       // rows of the list at once
const offer = ref<Suggestions | null>(null);
const pick = ref(0);
const place = ref({ left: "0", top: "0" });
const rows = ref<HTMLElement | null>(null);
const id = `sg${Math.random().toString(36).slice(2, 8)}`;
let turn = 0, moved = false;          // `moved`: you went to another one than the first
const shut = () => { turn++; offer.value = null; };
const caret = () => { const b = box.value; return b && b.selectionStart === b.selectionEnd ? b.selectionStart : null; };
async function ask(asked: boolean, more = 3): Promise<void> {
  const b = box.value, at = caret();
  if (!props.suggest || !b || at === null) return shut();
  const mine = ++turn, sql = b.value, { now, later } = props.suggest(sql, at, asked), was = offer.value?.list[pick.value]?.insert;
  // What came later goes in around the one you are at, if you had moved to it.
  pick.value = more < 3 && was !== undefined && moved ? Math.max(0, now?.list.findIndex(s => s.insert === was) ?? 0) : 0;
  if (more === 3) moved = false;
  offer.value = now;
  if (now) { await nextTick(); if (mine === turn) put(now.from); }
  if (!later || !more) return;
  await later.catch(() => {});
  if (mine === turn && box.value === document.activeElement && box.value?.value === sql && caret() === at) ask(asked, more - 1);
}
// Below the word it is for, or above it where there is no room. The layer
// below has the same letters in the same places, and those can be measured.
function put(from: number) {
  const u = under.value;
  if (!u) return;
  const walk = document.createTreeWalker(u, NodeFilter.SHOW_TEXT), r = document.createRange();
  let left = from, n: Node | null;
  while ((n = walk.nextNode()) && left > (n as Text).length) left -= (n as Text).length;
  if (!n) return;
  r.setStart(n, left); r.setEnd(n, Math.min(left + 1, (n as Text).length));
  const at = r.getClientRects()[0] || r.getBoundingClientRect(), edge = u.getBoundingClientRect(), list = rows.value?.getBoundingClientRect();
  if (at.bottom < edge.top || at.top > edge.bottom) return shut();
  const h = list?.height || 0, w = list?.width || 0;
  place.value = { left: `${Math.max(6, Math.min(at.left - 30, innerWidth - w - 6))}px`, top: `${at.bottom + 4 + h > innerHeight && at.top - h - 4 > 0 ? at.top - h - 4 : at.bottom + 4}px` };
}
function take(s: Suggestion) {
  const b = box.value, o = offer.value;
  if (!b || !o) return;
  shut();
  b.focus();
  b.setSelectionRange(o.from, o.to);
  document.execCommand("insertText", false, s.insert);
  shut();                             // that was typing too
  if (s.back) b.setSelectionRange(o.from + s.insert.length - s.back, o.from + s.insert.length - s.back);
}
// Brackets and quotes are closed for you, where nothing stands behind them. One that
// is there already is gone over, and an empty pair goes away as one.
const PAIR: Record<string, string> = { "{": "}", "[": "]", "(": ")", '"': '"', "'": "'" };
function paired(e: KeyboardEvent): boolean {
  const b = box.value;
  if (!b || e.ctrlKey || e.metaKey || e.altKey) return false;
  const from = b.selectionStart, to = b.selectionEnd, t = b.value, before = t[from - 1] || "", after = t[to] || "", close = PAIR[e.key];
  if (e.key === "Backspace") {
    if (from !== to || !before || PAIR[before] !== after) return false;
    b.setSelectionRange(from - 1, from + 1);
    document.execCommand("delete");
    return true;
  }
  const quote = e.key === '"' || e.key === "'";
  if (from === to && after === e.key && (quote ? before !== "\\" : /[}\])]/.test(e.key))) { b.setSelectionRange(from + 1, from + 1); shut(); return true; }
  if (!close) return false;
  if (from !== to) {
    document.execCommand("insertText", false, e.key + t.slice(from, to) + close);
    b.setSelectionRange(from + 1, to + 1);
    return true;
  }
  if (/[^\s}\]),:]/.test(after) || (quote && /[\w"'\\]/.test(before))) return false;
  document.execCommand("insertText", false, e.key + close);
  b.setSelectionRange(from + 1, from + 1);
  shut();
  return true;
}
function key(e: KeyboardEvent) {
  if (props.pairs && !e.isComposing && paired(e)) { e.preventDefault(); return; }
  if (!props.suggest || e.isComposing) return;
  if (e.ctrlKey && e.code === "Space") { e.preventDefault(); e.stopPropagation(); ask(true); return; }
  const o = offer.value;
  if (!o) return;
  if (e.ctrlKey || e.metaKey || e.altKey) { if (e.key === "Enter") shut(); return; }
  const step = { ArrowDown: 1, ArrowUp: -1, PageDown: SEEN, PageUp: -SEEN }[e.key], s = o.list[pick.value];
  if (step && !e.shiftKey) {
    moved = true;
    pick.value = Math.abs(step) === 1 ? (pick.value + step + o.list.length) % o.list.length : Math.max(0, Math.min(o.list.length - 1, pick.value + step));
    nextTick(() => rows.value?.querySelector(".on")?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Escape") shut();
  // One that is there already, letter for letter, has nothing to put in. The key does what it always did.
  else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && s && s.insert !== text.value.slice(o.from, o.to)) take(s);
  else { if (["Enter", "Tab", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) shut(); return; }
  e.preventDefault();
  e.stopPropagation();
}
// An agent wrote, or the tab got another text.
watch(text, t => { if (offer.value && box.value?.value !== t) shut(); });

const lines = computed(() => (props.numbers ? Array.from({ length: text.value.split("\n").length }, (_, i) => i + 1).join("\n") : ""));

// One scrollbar would be ideal, but a textarea does not grow to its content.
// Both layers scroll instead, and the one below is told where the one above
// has got to. They reserve the same gutter, so they wrap in the same place.
function sync() {
  const u = under.value, b = box.value;
  if (u && b) { u.scrollTop = b.scrollTop; u.scrollLeft = b.scrollLeft; }
  if (gutter.value && b) gutter.value.scrollTop = b.scrollTop;
  if (offer.value) put(offer.value.from);
}
// As if typed, so that the field's own Ctrl+Z takes it back.
function edit(command: "insertText" | "delete", what?: string) {
  box.value?.focus();
  if (what === "") command = "delete";
  document.execCommand(command, false, what);
}
defineExpose({
  focus: () => box.value?.focus(),
  put: (what: string) => edit("insertText", what),
  clear: () => { box.value?.select(); edit("delete"); },
  mark: (at: number) => { box.value?.focus(); box.value?.setSelectionRange(at, at + 1); },
  has: () => box.value === document.activeElement,
  selected: () => (box.value ? box.value.value.slice(box.value.selectionStart, box.value.selectionEnd) : ""),
});
</script>

<template>
  <div class="editwrap" :class="{ numbered: numbers, wrapnum: marked }" :style="marked ? { '--nd': digitsOf(text) } : undefined">
    <pre v-if="numbers" ref="gutter" class="text nums" aria-hidden="true">{{ lines + "\n" }}</pre>
    <!-- Safe as HTML: the highlighter escapes everything it was given, and so
         does the plain text it falls back to. The trailing newline keeps this
         layer as tall as the textarea when the caret is on a new last line.
         aria-hidden: it is the same text, and a reader should hear it once,
         from the field that actually holds it. -->
    <pre ref="under" class="text paint" aria-hidden="true" v-html="shown"></pre>
    <textarea ref="box" class="text edit" :value="text" spellcheck="false" autocapitalize="off" :aria-label="label" :placeholder="hint"
              :aria-autocomplete="suggest ? 'list' : undefined" :aria-controls="offer ? id : undefined" :aria-activedescendant="offer ? `${id}-${pick}` : undefined"
              @input="input" @scroll="sync" @keydown="key" @blur="shut" @mousedown="shut"></textarea>
    <!-- In the page itself, as the editor is cut off at its edges. -->
    <Teleport v-if="offer" to="body">
      <div :id="id" ref="rows" class="suggests" role="listbox" :aria-label="`What could come next in the ${label}`" :style="place" @mousedown.prevent>
        <div v-for="(s, i) in offer.list" :id="`${id}-${i}`" :key="s.insert" role="option" :aria-selected="i === pick" :class="{ on: i === pick }" @click="take(s)">
          <Icon v-if="s.kind === 'table' || s.kind === 'view' || s.kind === 'schema'" :name="s.kind" /><i v-else class="sk" :class="s.kind" aria-hidden="true">{{ { column: "c", function: "f", keyword: "", join: "=" }[s.kind] }}</i>
          <span class="cut mono">{{ s.label }}</span><span class="n cut">{{ s.kind === "function" ? `(${s.note})` : s.note }}</span>
        </div>
      </div>
    </Teleport>
  </div>
</template>
