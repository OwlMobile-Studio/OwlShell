<script setup lang="ts">
import { ref, watch, nextTick } from "vue";
import { state } from "../store.ts";

// One place for the behaviour every dialog shares: open/close driven by a
// prop, click-outside to dismiss, and giving focus back to the terminal on
// the way out.
// `keep` is for one with a form in it, which a stray click must not throw away.
const props = defineProps<{ open?: boolean; label?: string; id?: string; keep?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dlg = ref<HTMLDialogElement | null>(null);

// One asked for while OwlShell is locked waits: opened now it would be on top
// of the lock screen. One already open stays open underneath.
watch(() => [props.open, state.lock.locked], async () => {
  await nextTick();
  const d = dlg.value, on = props.open;
  if (!d) return;
  if (on && !d.open && !state.lock.locked) d.showModal();
  if (!on && d.open) d.close();
}, { immediate: true });

// Said a frame after it closed, and by then it can be open again for something
// else, which must not close with it.
const onNative = () => { if (!dlg.value?.open) emit("close"); };
const onDown = (e: MouseEvent) => { if (e.target === dlg.value && !props.keep) emit("close"); };
</script>

<template>
  <Teleport to="body">
    <dialog ref="dlg" :id="id" :aria-label="label" @close="onNative" @mousedown="onDown">
      <slot />
    </dialog>
  </Teleport>
</template>
