<script setup lang="ts">
// How much of each agent account's limits is used. The account of the tab on
// screen stands out, when there is one.
import { computed } from "vue";
import { state } from "../../store.ts";
import { fullest, level, details } from "./usage.ts";

const rows = computed(() => state.usage.map(a => {
  const top = fullest(a.windows);
  return { ...a, top, level: level(top.used) };
}));
const known = computed(() => rows.value.some(a => a.id === state.account));
const refresh = (id: string) => window.owl.usage.refresh(id);
</script>

<template>
  <div v-if="state.prefs.usage && rows.length" id="usage" role="group" aria-label="Agent limits">
    <button v-for="a in rows" :key="a.id" class="urow"
            :class="[a.level, { on: a.id === state.account, other: known && a.id !== state.account, loading: a.loading }]"
            :title="details(a)" :aria-label="details(a)" @click="refresh(a.id)">
      <template v-for="(w, i) in a.windows" :key="w.label">
        <span v-if="i === 0" class="cut">{{ a.name }}</span>
        <span v-else-if="i === 1" class="utrack"><span class="ufill" :style="{ width: a.top.used + '%' }" /></span>
        <span v-else />
        <span class="unum">{{ w.label }} <b>{{ w.used }}%</b></span>
      </template>
      <!-- An account with a single limit still gets its bar. -->
      <span v-if="a.windows.length === 1" class="utrack" style="grid-column:1/-1">
        <span class="ufill" :style="{ width: a.top.used + '%' }" />
      </span>
    </button>
  </div>
</template>
