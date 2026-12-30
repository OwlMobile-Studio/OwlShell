<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import PanelEdge from "../../shared/PanelEdge.vue";
import * as Terminals from "./terminals.ts";
import { state, fullName, pad, sendTo, setEdge, togglePad, toTerminal, whyNoSend } from "../../store.ts";
import { atEdge, emptiedBy, look, toSend, type Look } from "./scratch.ts";
import { isLocalTab, noSession } from "../../shared/util.ts";

// Text to paste into and copy from, the same in every group, and to send to the
// tab that has the focus. See docs/scratchpad.md.
const editor = ref<InstanceType<typeof CodeEditor> | null>(null);
const text = computed({ get: () => pad.text, set: v => { pad.text = v; } });
const tab = computed(() => state.current);
const no = computed(() => whyNoSend(tab.value));
// The group too: two servers can have tabs of one name.
const where = computed(() => [state.currentGroup && fullName(state.currentGroup), tab.value?.name].filter(Boolean).join("  \u00b7  "));
// Only a shell of this computer says for certain that something runs in it.
const busy = computed(() => isLocalTab(tab.value) && tab.value.state === "running");
const plain = () => null;             // no colours: it can be anything

// Run leaves an empty pad, ready for the next command. Up brings back what ran,
// and Ctrl+Z the text itself.
function send(run: boolean) {
  const t = tab.value;
  if (!t || noSession(t)) return;
  const selected = editor.value?.selected() ?? "";
  if (!sendTo(t, toSend(selected, text.value), run) || !emptiedBy(run, selected)) return;
  editor.value?.clear();
  at.value = null;
}
const copy = (what: string) => { if (what) navigator.clipboard.writeText(what); };
const paste = async () => { const t = await navigator.clipboard.readText().catch(() => ""); if (t) editor.value?.put(t); };

// Up and Down go through what was sent. The caret is left where the same key
// goes on to the next one.
const at = ref<Look | null>(null);
const looking = computed(() => (at.value && at.value.at >= 0 && at.value.shown === text.value ? at.value.at + 1 : 0));
async function step(box: HTMLTextAreaElement, to: Look, way: "back" | "on") {
  box.select();
  editor.value?.put(to.shown);
  at.value = to;
  await nextTick();
  const end = way === "back" ? to.shown.indexOf("\n") : -1;
  box.setSelectionRange(end < 0 ? to.shown.length : end, end < 0 ? to.shown.length : end);
}

// The window's own shortcuts leave an editor alone, so these are here.
function key(e: KeyboardEvent) {
  if (e.isComposing || !(e.target instanceof HTMLTextAreaElement)) return;
  const way = e.key === "ArrowUp" ? "back" : e.key === "ArrowDown" ? "on" : null, box = e.target;
  if (way) {
    if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || box.selectionStart !== box.selectionEnd || !atEdge(text.value, box.selectionStart, way)) return;
    const to = look(pad.sent, at.value, text.value, way);
    if (to) { e.preventDefault(); step(box, to, way); }
    return;
  }
  const ctrl = e.ctrlKey && !e.altKey, k = e.key.toLowerCase();
  const does = ctrl && k === "enter" ? () => send(!e.shiftKey)
    : k === "escape" ? toTerminal
    : ctrl && e.shiftKey && k === "j" ? togglePad
    : ctrl && e.shiftKey && k === "c" ? () => copy(editor.value?.selected() ?? "")
    : ctrl && e.shiftKey && k === "v" ? paste
    : null;
  if (!does) return;
  e.preventDefault();
  if (!e.repeat || does === paste) does();
}

// The terminal has the rest of the height, and only knows once it is there.
const refit = () => Terminals.refit();
watch(() => state.prefs.scratchHeight, refit, { flush: "post" });
onMounted(() => { refit(); editor.value?.focus(); });
onUnmounted(refit);
</script>

<template>
  <section class="scratch" aria-label="Scratchpad" :style="{ '--sh': state.prefs.scratchHeight ? `${state.prefs.scratchHeight}px` : undefined }" @keydown="key">
    <PanelEdge side="top" label="Height of the scratchpad" :size="state.prefs.scratchHeight" :least="100" :room="200" @size="(px, done) => setEdge('scratchHeight', px, done)" />
    <div class="dbtools">
      <button class="solid withicon" :disabled="!!no || !text.trim()" title="Run the selected text, or everything and empty the pad (Ctrl+Enter)" @click="send(true)"><Icon name="play" />Run</button>
      <button class="plain" :disabled="!!no || !text.trim()" title="Put it at the prompt without pressing Enter (Ctrl+Shift+Enter)" @click="send(false)">Insert</button>
      <span class="padto dim small cut grow1">{{ no || `${busy ? "Goes to the program running in" : "Goes to"} ${where}` }}</span>
      <span v-if="looking" class="dim small" role="status">{{ looking }} of {{ pad.sent.length }} sent</span>
      <span class="padgap" />
      <button class="icon" :disabled="!text" title="Copy all of it" aria-label="Copy all of it" @click="copy(text)"><Icon name="copy" /></button>
      <button class="plain" :disabled="!text" title="Clear it. Ctrl+Z brings it back." @click="editor?.clear()">Clear</button>
      <button class="icon" title="Hide the scratchpad (Ctrl+Shift+J)" aria-label="Hide the scratchpad" @click="togglePad"><Icon name="x" /></button>
    </div>
    <div class="scratchtext"><CodeEditor ref="editor" v-model="text" label="Scratchpad" :paint="plain" /></div>
  </section>
</template>
