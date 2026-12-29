<script setup lang="ts">
import { computed } from "vue";
import { fileIcon } from "./fileicons.ts";

const props = defineProps<{ name: string }>();
const icon = computed(() => fileIcon(props.name));

const DRAW: Record<string, string> = {
  file: "M4 1.5h5L12.5 5v9.5h-8.5zM9 1.5V5h3.5",
  folder: "M2 12.5v-9h4l1.5 2H14v7z",
  text: "M4 1.5h5L12.5 5v9.5h-8.5zM6.3 8h4M6.3 11h4",
  braces: "M6 2.5c-2.5 0-1 5-3.2 5.5C5 8.5 3.5 13.5 6 13.5M10 2.5c2.5 0 1 5 3.2 5.5C11 8.5 12.5 13.5 10 13.5",
  shell: "M2.5 4l4 4-4 4M8 12.5h5.5",
  database: "M3 4c0-2.5 10-2.5 10 0v8c0 2.5-10 2.5-10 0zM3 4c0 2.5 10 2.5 10 0M3 8c0 2.5 10 2.5 10 0",
  image: "M2 3h12v10H2zM2.5 12l3.5-4 2.5 2.5 2-2 3 3.5",
  archive: "M2 3h12v3.5H2zM3 6.5h10v7H3zM6.5 9.5h3",
  lock: "M5 7V5a3 3 0 0 1 6 0v2M3.5 7h9v6.5h-9z",
  sliders: "M2 5h3M8 5h6M2 11h6M11 11h3M6.5 3.5v3M9.5 9.5v3",
  branch: "M4.5 2.5v11M4.5 10c0-3 7-1.5 7-5.5M11.5 4.5v-2",
};
</script>

<template>
  <svg viewBox="0 0 16 16" class="fileicon" aria-hidden="true">
    <template v-if="icon.letters">
      <rect x="0.5" y="0.5" width="15" height="15" rx="3.5" :fill="icon.color || undefined" stroke="none" />
      <text x="8" y="11.7" text-anchor="middle" stroke="none" :fill="icon.ink"
            :font-size="icon.letters.length > 1 ? 9 : 11">{{ icon.letters }}</text>
    </template>
    <path v-else :d="DRAW[icon.drawing || 'file']" :style="icon.color && { stroke: icon.color }" />
  </svg>
</template>
