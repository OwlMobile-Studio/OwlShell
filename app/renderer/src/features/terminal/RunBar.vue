<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { rerun, stopRun } from "../../store.ts";
import { isLocalTab, isUnsure } from "../../shared/util.ts";
import type { Run } from "../../../../types/settings.ts";
import type { LocalTab, Tab } from "../../../../types/state.ts";

// Only a tab that was started to run something has this bar, so an ordinary
// shell still begins right under the tab strip.
// An agent tab has none: Reload would end a conversation, and Ctrl+C means
// something else to an agent.
const props = defineProps<{ tab: Tab | null }>();
const tab = computed(() => {
  const t = props.tab;
  return isLocalTab(t) && t.run && !t.run.agent ? t as LocalTab & { run: Run } : null;
});
// Where it cannot be told whether the command is still going, both buttons
// always work: neither does harm when it is not.
const stopped = computed(() => !!tab.value && !isUnsure(tab.value) && tab.value.state !== "running");
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <div v-if="tab" class="runbar" role="toolbar" aria-label="This run" @mousedown.prevent>
    <button class="runact" :class="{ start: stopped }" :title="stopped ? 'Start it again' : 'Run it again, stopping it first if needed'" @click="rerun(tab)">
      <Icon :name="stopped ? 'play' : 'rerun'" /><span>{{ stopped ? "Start" : "Reload" }}</span>
    </button>
    <button class="runact" title="Stop (Ctrl+C)" :disabled="stopped" @click="stopRun(tab)">
      <Icon name="stop" /><span>Stop</span>
    </button>
    <span class="runwhat cut dim small" :title="tab.run.command">{{ tab.run.command }}</span>
    <span v-if="tab.state === 'failed'" class="runfail small">Failed{{ tab.exit ? ` (exit code ${tab.exit})` : "" }}</span>
  </div>
</template>
