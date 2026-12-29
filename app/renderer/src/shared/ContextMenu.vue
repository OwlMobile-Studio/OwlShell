<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount } from "vue";
import { ui } from "../store.ts";
import Icon from "./Icon.vue";
import StateIcon from "./StateIcon.vue";
import type { MenuItem } from "./store/state.ts";

const box = ref<HTMLElement | null>(null);

// Keep the menu on screen when right-clicking near an edge.
watch(() => ui.menu, async m => {
  if (!m) return;
  await nextTick();
  const el = box.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (m.x + r.width > innerWidth) el.style.left = `${Math.max(4, innerWidth - r.width - 4)}px`;
  if (m.y + r.height > innerHeight) el.style.top = `${Math.max(4, innerHeight - r.height - 4)}px`;
  el.querySelector<HTMLElement>("button:not([disabled])")?.focus();
});

const close = () => { ui.menu = null; };
function run(item: Exclude<MenuItem, { sep: true }>) {
  close();
  item.action();
}
const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };

// A click anywhere else dismisses it, as does scrolling the page under it.
const onAway = () => close();
addEventListener("blur", onAway);
onBeforeUnmount(() => removeEventListener("blur", onAway));
</script>

<template>
  <Teleport to="body">
    <div v-if="ui.menu" class="menuscrim" @mousedown.self="close" @contextmenu.prevent="close">
      <div class="menu" ref="box" role="menu" tabindex="-1"
           :style="{ left: ui.menu.x + 'px', top: ui.menu.y + 'px' }"
           @keydown="onKey">
        <template v-for="(item, i) in ui.menu.items" :key="i">
          <div v-if="item.sep" class="menusep" role="separator" />
          <button v-else :role="'checked' in item ? 'menuitemradio' : 'menuitem'" :aria-checked="item.checked"
                  :disabled="item.disabled" @click="run(item)">
            <span v-if="'checked' in item" class="micon"><Icon v-if="item.checked" name="done" /></span>
            <Icon v-if="item.icon" :name="item.icon" class="micon" />
            <span class="cut">{{ item.label }}</span>
            <StateIcon v-if="item.state" :state="item.state" />
            <kbd v-if="item.key">{{ item.key }}</kbd>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>
