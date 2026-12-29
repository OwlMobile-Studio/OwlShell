<script setup lang="ts">
// How much of this computer the local tabs may use. See app/limits.ts, which
// checks what is set here once more.
import { computed } from "vue";
import { state, savePrefs } from "../../store.ts";
import { plain } from "../../shared/store/state.ts";
import type { LimitsRoom, ResourceLimits } from "../../../../types/settings.ts";

// The section is only there when this is known.
const room = computed((): LimitsRoom => state.limitsRoom ?? { cpus: 0, memory: 0 });
const gb = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

interface Row { key: keyof ResourceLimits; label: string; note: string; unit: string; min: number; max: number; step: number }
const rows = computed((): Row[] => [
  { key: "cpu", label: "Limit CPU", unit: "%", min: 20, max: 100, step: 5,
    note: "Tabs that want more are slowed down. Nothing is stopped." },
  { key: "memory", label: "Limit memory", unit: "%", min: 20, max: 95, step: 5,
    note: `${gb(room.value.memory * state.prefs.limits.memory.at / 100)} of ${gb(room.value.memory)}. At the limit a program is stopped, usually the biggest, and its unsaved work is lost.` },
  { key: "processes", label: "Limit processes", unit: "", min: 200, max: 100000, step: 100,
    note: "Threads count too. At the limit no more can be started." },
]);

function change(key: keyof ResourceLimits, part: { on?: boolean; at?: number }) {
  const now = plain(state.prefs.limits);
  savePrefs({ limits: { ...now, [key]: { ...now[key], ...part } } });
}
function setAt(r: Row, e: Event) {
  const el = e.target as HTMLInputElement;
  const v = Math.round(Math.min(r.max, Math.max(r.min, +el.value || state.prefs.limits[r.key].at)));
  el.value = String(v);
  change(r.key, { at: v });
}
</script>

<template>
  <p class="dim small">
    For all local tabs together, with everything they start, so that the rest of the computer keeps working.
    A changed number applies at once. Tabs opened while every limit was off have none until you reopen them.
    Sandboxed and SSH tabs are not limited.
  </p>
  <div v-for="r in rows" :key="r.key" class="drow">
    <div class="grow1"><div>{{ r.label }}</div><div class="dim small">{{ r.note }}</div></div>
    <input class="num" type="number" :aria-label="`${r.label}, at most`" :min="r.min" :max="r.max" :step="r.step"
           :disabled="!state.prefs.limits[r.key].on" :value="state.prefs.limits[r.key].at" @change="setAt(r, $event)">
    <span v-if="r.unit" class="dim">{{ r.unit }}</span>
    <input type="checkbox" :aria-label="r.label" :checked="state.prefs.limits[r.key].on"
           @change="change(r.key, { on: ($event.target as HTMLInputElement).checked })">
  </div>
</template>
