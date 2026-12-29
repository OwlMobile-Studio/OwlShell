<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import Icon from "../../shared/Icon.vue";
import { AGENT_KINDS } from "../../shared/icons.ts";
import { state, savePrefs, detectAgents } from "../../store.ts";
import type { Agent } from "../../../../types/settings.ts";

// The field an event is about.
const field = (e: Event) => e.target as HTMLInputElement;

// Saved as each field is left, like every other setting.
const saved = (): Agent[] => state.prefs.agents.map(a => ({ ...a }));
const agents = ref<Agent[]>(saved());
const saveAgents = () => savePrefs({
  agents: agents.value.map(a => ({ name: a.name.trim() || a.command.trim(), command: a.command.trim(), kind: a.kind }))
    .filter(a => a.command),
});
function addAgent() { agents.value.push({ name: "", command: "", kind: "claude" }); }
function removeAgent(i: number) { agents.value.splice(i, 1); saveAgents(); }
const detecting = ref(false);
let left = false;
onBeforeUnmount(() => { left = true; });
async function detectAgain() {
  detecting.value = true;
  // By the program, not the whole line: `codex --yolo` is already codex.
  const program = (c: string) => c.trim().split(/\s+/)[0];
  const found = await detectAgents();
  if (left) agents.value = saved();       // this page is gone, and the list may have changed since
  const have = new Set(agents.value.map(a => program(a.command)));
  for (const a of found) if (!have.has(program(a.command))) agents.value.push(a);
  detecting.value = false;
  saveAgents();
}
</script>

<template>
  <div class="drow">
    <div class="grow1">
      <div>Notify when an agent finishes</div>
      <div class="dim small">Claude Code, Codex and OpenCode 2, in a tab you are not looking at</div>
    </div>
    <input type="checkbox" :checked="state.prefs.notify" @change="savePrefs({ notify: field($event).checked })">
  </div>
  <div class="drow">
    <div class="grow1">
      <div>Show how much of your limits is used</div>
      <div class="dim small">One bar per Claude Code or Codex account below, at the bottom of the sidebar.
        Asks the agents themselves, and uses no tokens.</div>
    </div>
    <input type="checkbox" :checked="state.prefs.usage" @change="savePrefs({ usage: field($event).checked })">
  </div>
  <p class="dim small">
    Offered by the arrow next to +. The command is typed into a new shell as it is, so an
    alias works, and so do options such as <code>codex --yolo</code>.
  </p>
  <div v-for="(a, i) in agents" :key="i" class="drow agentrow">
    <Icon :name="`agent-${a.kind}`" class="agicon" />
    <select class="field kind" aria-label="Icon" v-model="a.kind" @change="saveAgents">
      <option v-for="[k, label] in AGENT_KINDS" :key="k" :value="k">{{ label }}</option>
    </select>
    <input class="field" aria-label="Name" placeholder="Name" v-model="a.name" @change="saveAgents">
    <input class="field cmd" aria-label="Command and options" placeholder="command and options" :title="a.command" v-model="a.command" @change="saveAgents">
    <button class="icon" :aria-label="`Remove ${a.name || a.command}`" title="Remove" @click="removeAgent(i)">
      <Icon name="x" />
    </button>
  </div>
  <div class="drow">
    <button class="plain" @click="addAgent">Add</button>
    <button class="plain" :disabled="detecting" @click="detectAgain">
      {{ detecting ? "Looking…" : "Detect again" }}
    </button>
    <span class="dim small">Adds installed agents and aliases that run them</span>
  </div>
</template>
