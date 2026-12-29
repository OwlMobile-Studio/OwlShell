<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import Icon from "../../shared/Icon.vue";
import * as Terminals from "./terminals.ts";
import { state, ui, closeFind } from "../../store.ts";
import { label } from "./find.ts";
import { keyOf, noSession } from "../../shared/util.ts";

const q = ref("");
const matchCase = ref(false);
const field = ref<HTMLInputElement | null>(null);

const says = computed(() => label(q.value, ui.found));
const none = computed(() => !!q.value && !ui.found?.count);

// Searching as the query grows keeps the match you are on while it still
// matches; Enter and the arrows move on from it deliberately.
function run(back = false, incremental = !back) {
  if (!q.value) {
    ui.found = null;
    return Terminals.findClear();
  }
  Terminals.find(null, q.value, { back, caseSensitive: matchCase.value, incremental });
}

// Opening with something selected in the terminal looks for that: it is
// almost always why the bar was reached for. More than one line of it is not
// a search term, so that is left alone.
watch(() => ui.find, async on => {
  if (!on) return;
  const sel = Terminals.selection().trim();
  if (sel && !sel.includes("\n")) q.value = sel;
  await nextTick();
  field.value?.select();
  run();
});

// Another tab is another buffer: its matches are its own, and the one we left
// keeps none of ours.
watch(() => state.current, (now, was) => {
  if (!ui.find) return;
  if (was) Terminals.findClear(keyOf(was));
  ui.found = null;
  if (!now || noSession(now)) return closeFind();
  run();
});

watch(q, () => run());
watch(matchCase, () => run());

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") return closeFind();
  if (e.key === "Enter") return run(e.shiftKey);
  if (e.key === "ArrowDown") { e.preventDefault(); return run(false, false); }
  if (e.key === "ArrowUp") { e.preventDefault(); return run(true); }
}
</script>

<template>
  <div v-if="ui.find" class="findbar" role="search">
    <Icon name="search" class="findicon" />
    <input ref="field" class="findq" type="text" v-model="q" aria-label="Find in this tab"
           placeholder="Find" spellcheck="false" autocomplete="off"
           :class="{ none }" @keydown="onKey"
           @blur="Terminals.findBlur()" />
    <span class="findsays small dim" role="status">{{ says }}</span>
    <button class="icon" title="Match case" aria-label="Match case" @mousedown.prevent
            :aria-pressed="matchCase ? 'true' : 'false'" :class="{ on: matchCase }"
            @click="matchCase = !matchCase"><span class="findaa">Aa</span></button>
    <button class="icon" title="Previous (Shift+Enter)" aria-label="Previous match"
            :disabled="!q || none" @mousedown.prevent @click="run(true)"><Icon name="up" /></button>
    <button class="icon" title="Next (Enter)" aria-label="Next match"
            :disabled="!q || none" @mousedown.prevent @click="run(false, false)"><Icon name="down" /></button>
    <button class="icon" title="Close (Esc)" aria-label="Close find"
            @mousedown.prevent @click="closeFind"><Icon name="x" /></button>
  </div>
</template>
