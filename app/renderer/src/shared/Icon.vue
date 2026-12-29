<script setup lang="ts">
import { ICON, VIEWBOX } from "./icons.ts";
// v-html is safe here: every body is a constant in icons.ts. Nothing from a
// file, a device or the network reaches this.
defineProps<{ name: string }>();
</script>

<template>
  <svg :viewBox="VIEWBOX[name] || '0 0 16 16'" aria-hidden="true" v-html="ICON[name]" />
</template>
