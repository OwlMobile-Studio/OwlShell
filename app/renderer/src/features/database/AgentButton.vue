<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { askAgent, paneAgents, quitAgent, ui, undoAgent, writtenBy } from "../../store.ts";
import { handlerOf } from "../../shared/drag.ts";
import type { AskTab, LocalGroup } from "../../../../types/state.ts";

// Starts an agent beside this tab, and says when what is in it was written by one.
const props = defineProps<{ group: LocalGroup; tab: AskTab; live: boolean; what: string }>();
const by = computed(() => writtenBy(props.tab));
function agents(e: MouseEvent) {
  if (props.tab.agent) return quitAgent(props.tab);
  const all = paneAgents(), r = handlerOf(e).getBoundingClientRect();
  if (all.length === 1) return askAgent(props.group, props.tab, all[0]);
  ui.menu = { x: r.left, y: r.bottom + 4, items: all.map(a => ({ label: a.name, icon: `agent-${a.kind}`, action: () => askAgent(props.group, props.tab, a) })) };
}
</script>

<template>
  <span v-if="by" class="byagent small"><span class="cut">Written by {{ by }}</span><button type="button" @click="undoAgent(group, tab)">Undo</button></span>
  <button v-if="paneAgents().length" type="button" class="plain withicon" :class="{ on: tab.agent }" :aria-pressed="!!tab.agent" :disabled="!live && !tab.agent" aria-haspopup="menu"
          :title="`Ask an agent to write ${what}`" @click.stop="agents"><Icon name="spark" />Agent</button>
</template>
