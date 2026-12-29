<script setup lang="ts">
import { useTemplateRef, watch } from "vue";
import { showExport } from "../../store.ts";
import { bytes } from "./dbvalues.ts";
// Where the SQL went.
const props = defineProps<{ file: { path: string; bytes: number } | null }>();
const said = useTemplateRef<HTMLElement>("said");
watch(() => props.file, () => said.value?.scrollIntoView({ block: "nearest" }), { flush: "post" });
</script>

<template>
  <p v-if="file" ref="said" class="small savedsql" role="status">Saved {{ bytes(file.bytes) }} to <b class="mono">{{ file.path }}</b>. Nothing was changed on the server. <button type="button" class="link" @click="showExport">Show in folder</button></p>
</template>
