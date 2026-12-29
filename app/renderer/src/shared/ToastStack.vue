<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from "vue";
import Icon from "./Icon.vue";
import { ui, state, byKey, queryOfAgent, select, sides } from "../store.ts";
import { agentOf } from "../features/terminal/status.ts";
import { isLocalTab, keyOf, noSession } from "./util.ts";

// The desktop notification, inside the window. With the window in front it is
// the only one. Text and limits are main's, so the two always say the same.
const SHOW_MS = 6000, TICK_MS = 200;
const hover = ref(false);

// A tab that has closed takes its toast with it.
const shown = computed(() => ui.toasts.filter(t => byKey.value.has(t.key)));
const drop = (key: string) => { ui.toasts = ui.toasts.filter(t => t.key !== key); };
const mark = (key: string) => {
  const t = byKey.value.get(key);
  return !t || noSession(t) ? null : (isLocalTab(t) && t.run?.agent) || agentOf(t.status?.app);
};
function open(key: string) {
  const t = byKey.value.get(key);
  if (t) select((isLocalTab(t) && queryOfAgent(t)) || t);
  drop(key);
}

// Time only counts while you could be reading it: not with the window behind
// others, so it is still there when you come back.
let timer: ReturnType<typeof setInterval> | undefined;
function tick() {
  if (hover.value || !document.hasFocus()) return;
  for (const t of ui.toasts) t.age = (t.age || 0) + TICK_MS;
  ui.toasts = ui.toasts.filter(t => (t.age || 0) < SHOW_MS);
}
watch(() => shown.value.length > 0, on => {
  clearInterval(timer);
  hover.value = false;
  if (on) timer = setInterval(tick, TICK_MS);
});
onBeforeUnmount(() => clearInterval(timer));

// Going to the tab some other way has answered it too.
watch(() => sides.value.map(s => s.tab), tabs => { for (const t of tabs) if (t) drop(keyOf(t)); });
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <TransitionGroup id="toasts" tag="div" name="toast" role="status"
                   @mousedown.prevent @mouseenter="hover = true" @mouseleave="hover = false">
    <div v-for="t in shown" :key="t.key" class="toast">
      <button class="toastopen" title="Go to this tab" @click="open(t.key)">
        <Icon v-if="mark(t.key)" :name="`agent-${mark(t.key)}`" class="agicon" />
        <span class="toasttext">
          <span>{{ t.title }}</span>
          <span v-if="t.body" class="dim small">{{ t.body }}</span>
        </span>
      </button>
      <button class="icon" title="Dismiss" aria-label="Dismiss" @click="drop(t.key)"><Icon name="x" /></button>
    </div>
  </TransitionGroup>
</template>
