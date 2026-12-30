<script setup lang="ts">
// A folder on this device: typed, or chosen in the system's own dialog.
const props = defineProps<{ id: string; label: string; placeholder?: string; disabled?: boolean; start?: string }>();
const folder = defineModel<string>({ required: true });
const emit = defineEmits<{ chosen: [dir: string] }>();   // in the dialog, not typed

// It opens where the field points, or else at `start`.
async function browse() {
  const dir = await window.owl.chooseFolder(folder.value.trim() || props.start || "");
  if (typeof dir !== "string") return;
  folder.value = dir;
  emit("chosen", dir);
}
</script>

<template>
  <!-- Not one label around both: a click on it would press the button. -->
  <div class="fl">
    <label :for="id">{{ label }}</label>
    <div class="namerow">
      <input :id="id" class="field" v-model="folder" :disabled="disabled" :placeholder="placeholder" autocomplete="off" spellcheck="false">
      <button type="button" class="plain" :disabled="disabled" :aria-label="`Browse for ${label.toLowerCase()}`" @click="browse">Browse&hellip;</button>
    </div>
  </div>
</template>
