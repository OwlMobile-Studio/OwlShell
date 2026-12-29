<script setup lang="ts">
import Icon from "../../shared/Icon.vue";
import type { TabSandbox } from "../../../../types/settings.ts";
defineProps<{ sandbox: TabSandbox }>();
</script>

<template>
  <span class="box" role="img" aria-label="Sandboxed"
        :title="`Sandboxed: ${sandbox.image} on ${sandbox.folder}`">
    <Icon name="box" />
  </span>
</template>
