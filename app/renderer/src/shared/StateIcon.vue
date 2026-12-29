<script setup lang="ts">
import Icon from "./Icon.vue";
import { WORD } from "./util.ts";
import type { SessionState } from "../../../types/ipc.ts";
defineProps<{ state: SessionState }>();
</script>

<template>
  <span class="state" :class="state" role="img" :title="WORD[state]" :aria-label="WORD[state]">
    <Icon :name="state" />
  </span>
</template>
