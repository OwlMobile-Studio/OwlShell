<script setup lang="ts">
defineProps<{ on?: boolean; label: string }>();
const emit = defineEmits<{ change: [on: boolean] }>();
</script>

<template>
  <button class="switch" :class="{ on }" role="switch" :aria-checked="on"
          :aria-label="label" @click.stop="emit('change', !on)">
    <span class="knob" />
  </button>
</template>
