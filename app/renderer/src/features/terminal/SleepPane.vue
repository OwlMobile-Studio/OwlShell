<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { wake, sleepWhat, sleepAgent } from "../../store.ts";
import { canResume } from "./store/talk.ts";
import type { AsleepTab } from "../../../../types/state.ts";

// A tab that was reopened from the last run and has not been started. It is
// deliberately a dead end until it is clicked: nothing here has a session,
// and nothing starts on its own.
const props = defineProps<{ tab: AsleepTab }>();

const kind = computed(() => props.tab.sleep.kind);
const icon = computed(() =>
  kind.value === "server" ? "server"
  : sleepAgent(props.tab) ? `agent-${sleepAgent(props.tab)}`
  : "play");
const verb = computed(() => (kind.value === "server" ? "Connect" : "Start"));
// The icon on the button itself: a spinner while it is starting, otherwise
// what the button does.
const go = computed(() =>
  props.tab.waking ? "running"
  : kind.value === "server" ? "link"
  : "play");
const says = computed(() =>
  kind.value === "server" ? "This tab was connected to a server."
  : kind.value === "agent" ? "This tab was running an agent."
  : "This tab was running a command.");

// Whether the agent still has the conversation this tab was in.
const can = ref(false);
const choose = computed(() => props.tab.sleep.kind === "agent" && props.tab.sleep.run.talk?.id === null);
watch(() => props.tab, async t => {
  can.value = false;
  const run = t.sleep.kind === "agent" ? t.sleep.run : null;
  const yes = !!run && await canResume(run);
  if (t === props.tab) can.value = yes;
}, { immediate: true });
</script>

<template>
  <div id="sleeppane">
    <Icon :name="icon" class="sleepbig" />
    <p class="sleepname">{{ tab.name }}</p>
    <p class="dim">{{ says }}</p>
    <p class="sleepwhat cut" :title="sleepWhat(tab)">{{ sleepWhat(tab) }}</p>
    <div v-if="can" class="sleepacts">
      <button class="solid withicon" :disabled="tab.waking" :title="choose ? 'Which conversation this tab had could not be told. The agent lists them.' : 'Go on with the conversation this tab had'"
              @click="wake(tab, true)"><Icon :name="tab.waking ? 'running' : choose ? 'list' : 'play'" :class="{ sleepspin: tab.waking }" />{{ tab.waking ? "Starting\u2026" : choose ? "Choose\u2026" : "Resume" }}</button>
      <button class="plain withicon" :disabled="tab.waking" @click="wake(tab)"><Icon name="plus" />Start new</button>
    </div>
    <button v-else class="solid withicon" :disabled="tab.waking" @click="wake(tab)">
      <Icon :name="go" :class="{ sleepspin: tab.waking }" />{{ tab.waking ? "Starting\u2026" : verb }}
    </button>
    <p class="dim small">Nothing has run in this tab since OwlShell started.</p>
  </div>
</template>
