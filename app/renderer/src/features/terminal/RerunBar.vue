<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { rerunLast, dropOffer } from "../../store.ts";
import { isLocalTab } from "../../shared/util.ts";
import type { LastCommand } from "../../../../types/settings.ts";
import type { LocalTab, Tab } from "../../../../types/state.ts";

// A reopened shell, offering what it last ran. It goes once anything is run
// in the tab. Nothing is typed until the button is pressed.
const props = defineProps<{ tab: Tab | null }>();
const tab = computed(() => {
  const t = props.tab;
  return isLocalTab(t) && t.offer ? t as LocalTab & { offer: LastCommand } : null;
});
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <div v-if="tab" class="rerunbar" role="toolbar" aria-label="The last command in this tab" @mousedown.prevent>
    <button class="runact" :title="`Run it again in ${tab.offer.dir}`" @click="rerunLast(tab)">
      <Icon name="rerun" /><span>Rerun</span>
    </button>
    <span class="runwhat cut dim small" :title="tab.offer.command">{{ tab.offer.command }}</span>
    <button class="icon" title="Dismiss" aria-label="Dismiss" @click="dropOffer(tab)"><Icon name="x" /></button>
  </div>
</template>
