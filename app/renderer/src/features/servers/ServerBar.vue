<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { ui, reconnect } from "../../store.ts";
import * as Terminals from "../terminal/terminals.ts";
import { keyOf } from "../../shared/util.ts";
import type { Tab } from "../../../../types/state.ts";

// Typing a command into the wrong machine is the mistake this is here for, so
// it shows where you are the whole time and not only when something is wrong.
const props = defineProps<{ tab: Tab | null }>();
const tab = computed(() => (props.tab?.server ? props.tab : null));
// The shell on it that was cut off. Its files have no connection to lose.
const lost = computed(() => (tab.value && tab.value.kind === undefined && tab.value.lost ? tab.value : null));

const connecting = computed(() => !!tab.value && tab.value.kind === undefined && !!tab.value.connecting);

// Selecting the address takes the keyboard from the terminal, so it goes back
// once that is over: after a click that selected nothing, or after the copy.
const refocus = () => setTimeout(() => { if (tab.value && !ui.menu) Terminals.show(keyOf(tab.value)); });
const onClick = () => { if (getSelection()?.isCollapsed) refocus(); };

function menu(e: MouseEvent) {
  const text = getSelection()?.toString() || tab.value?.server?.where || "";
  ui.menu = { x: e.clientX, y: e.clientY, items: [
    { label: "Copy", key: "Ctrl Shift C", action: () => navigator.clipboard.writeText(text) },
  ] };
}
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard, except on the
       address, which can be selected. -->
  <div v-if="tab" class="serverbar" :class="{ lost }" role="status" @mousedown.prevent>
    <Icon :name="connecting ? 'running' : 'server'" class="srvicon" :class="{ spins: connecting }" />
    <span class="where cut" @mousedown.stop @click="onClick" @copy="refocus"
          @contextmenu.prevent="menu">{{ tab.server?.where }}</span>
    <span v-if="connecting" class="dim small">Connecting&hellip;</span>
    <template v-if="lost">
      <span>Disconnected</span>
      <button class="runact" @click="reconnect(lost)"><Icon name="rerun" /><span>Reconnect</span></button>
    </template>
  </div>
</template>
