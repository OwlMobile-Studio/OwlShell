<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import type { Component } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import AboutSettings from "./AboutSettings.vue";
import AgentSettings from "./AgentSettings.vue";
import AppearanceSettings from "./AppearanceSettings.vue";
import LimitSettings from "./LimitSettings.vue";
import LockSettings from "./LockSettings.vue";
import RemoteSettings from "./RemoteSettings.vue";
import TerminalSettings from "./TerminalSettings.vue";
import { state, ui } from "../../store.ts";
import type { SettingsSection } from "../../shared/store/state.ts";

// Each section is a component of its own, there only while it is on screen, so
// it reads what is set as it opens.
interface Section { key: SettingsSection; label: string; is: Component }
const sections = computed((): Section[] => [
  { key: "appearance", label: "Appearance", is: AppearanceSettings },
  { key: "terminal", label: "Terminal", is: TerminalSettings },
  { key: "agents", label: "Agents", is: AgentSettings },
  ...(state.limitsRoom && !state.own ? [{ key: "limits" as const, label: "Limits", is: LimitSettings }] : []),
  { key: "security", label: "Security", is: LockSettings },
  { key: "remote", label: "Remote control", is: RemoteSettings },
  { key: "about", label: "About", is: AboutSettings },
]);
const now = computed(() => sections.value.find(s => s.key === ui.settingsAt) ?? sections.value[0]);

const list = ref<HTMLElement | null>(null);
const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
async function onKey(e: KeyboardEvent) {
  const all = sections.value, at = all.indexOf(now.value);
  const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
    : e.key in STEP ? (at + STEP[e.key] + all.length) % all.length : -1;
  if (to < 0) return;
  e.preventDefault();
  ui.settingsAt = all[to].key;
  await nextTick();
  list.value?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
}
</script>

<template>
  <BaseDialog id="settings" label="Settings" :open="ui.settings" @close="ui.settings = false">
    <div class="dhead">
      <h2>Settings</h2>
      <button class="icon" aria-label="Close" @click="ui.settings = false">
        <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <div class="setsplit">
      <!-- The same choice twice: a list, and where there is no room for it a select. -->
      <div ref="list" class="setlist" role="tablist" aria-label="Sections" aria-orientation="vertical" @keydown="onKey">
        <button v-for="s in sections" :key="s.key" role="tab" :aria-selected="s === now" aria-controls="setBody"
                :tabindex="s === now ? 0 : -1" @click="ui.settingsAt = s.key">{{ s.label }}</button>
      </div>
      <select class="setpick" aria-label="Section" v-model="ui.settingsAt">
        <option v-for="s in sections" :key="s.key" :value="s.key">{{ s.label }}</option>
      </select>
      <div class="dbody" id="setBody" role="tabpanel" :aria-label="now.label" :key="now.key">
        <component :is="now.is" v-if="ui.settings" />
      </div>
    </div>
  </BaseDialog>
</template>
