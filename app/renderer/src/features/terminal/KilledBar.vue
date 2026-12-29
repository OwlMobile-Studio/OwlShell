<script setup lang="ts">
import Icon from "../../shared/Icon.vue";
import { openKilled } from "../../store.ts";
import type { LocalTab } from "../../../../types/state.ts";

// Where a shell was killed. By what cannot be told, so it does not say more.
defineProps<{ tab: LocalTab }>();
</script>

<template>
  <div class="serverbar lost" role="status" @mousedown.prevent>
    <span class="grow1">This tab's shell was killed. Memory may have run out.</span>
    <button class="runact" title="Starts a new shell here. What this one printed goes." @click="openKilled(tab)">
      <Icon name="rerun" /><span>Open again</span>
    </button>
  </div>
</template>
