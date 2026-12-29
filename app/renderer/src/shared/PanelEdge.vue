<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import { handlerOf } from "./drag.ts";
import { fitEdge } from "./edges.ts";

// The edge of a panel, to drag. It sits in the panel, on the side that moves,
// and leaves `room` for what is beside it. `done` is when to write it down.
const props = defineProps<{ side: "left" | "right" | "top"; label: string; size: number; least: number; room: number }>();
const emit = defineEmits<{ size: [px: number, done: boolean] }>();
const sign = () => (props.side === "right" ? 1 : -1);
const at = (e: PointerEvent) => (props.side === "top" ? e.clientY : e.clientX);
// As it is on screen, which is less than was chosen when the window is small.
const now = (panel: HTMLElement) => (props.side === "top" ? panel.offsetHeight : panel.offsetWidth);
function fit(edge: HTMLElement, px: number) {
  const box = edge.parentElement!.parentElement!;
  return fitEdge(px, props.least, props.room, props.side === "top" ? box.clientHeight : box.clientWidth);
}

let stop: (() => void) | null = null;
function grab(e: PointerEvent) {
  if (e.button) return;
  const edge = handlerOf(e), from = at(e), start = now(edge.parentElement!);
  let last = 0;                     // stays 0 for a click, which chooses nothing
  const move = (v: PointerEvent) => { last = fit(edge, start + sign() * (at(v) - from)); emit("size", last, false); };
  edge.setPointerCapture(e.pointerId);
  edge.addEventListener("pointermove", move);
  document.body.classList.add("resizing");
  stop = () => {
    stop = null;
    edge.removeEventListener("pointermove", move);
    document.body.classList.remove("resizing");
    if (last) emit("size", last, true);
  };
  edge.addEventListener("lostpointercapture", () => stop?.(), { once: true });
}
onBeforeUnmount(() => stop?.());

function key(e: KeyboardEvent) {
  const [less, more] = props.side === "top" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  const by = e.key === less ? -24 : e.key === more ? 24 : 0;
  if (!by || e.ctrlKey) return;
  e.preventDefault();
  const edge = handlerOf(e);
  emit("size", fit(edge, now(edge.parentElement!) + sign() * by), true);
}
</script>

<template>
  <!-- mousedown is held back so a terminal keeps the keyboard. -->
  <div class="paneledge" :class="side" role="separator" tabindex="0" :aria-orientation="side === 'top' ? 'horizontal' : 'vertical'"
       :aria-label="label" :aria-valuenow="size || undefined" :aria-valuemin="least" title="Drag to resize. Double-click for the usual size."
       @mousedown.prevent @pointerdown="grab" @dblclick="emit('size', 0, true)" @keydown="key" />
</template>
