<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { fitOf, held, wheeled, type Box } from "./zoom.ts";

// A picture, to look at closely. It opens fitted to the panel and follows its
// width until you zoom. Ctrl and the wheel zoom at the pointer, since the wheel
// alone scrolls, and so does dragging. A double click goes between the two
// sizes that mean something, fitted and its own.
//
// `size` is how big the original is, where what is shown was made smaller.
const props = defineProps<{ src: string; name: string; size?: Box | null }>();
const emit = defineEmits<{ size: [Box]; bad: [] }>();

const scroller = ref<HTMLElement | null>(null);
const img = ref<HTMLImageElement | null>(null);
const natural = ref<Box | null>(null);
const room = ref<Box>({ w: 0, h: 0 });
const chosen = ref<number | null>(null);      // null while it is fitted

const whole = computed<Box | null>(() => props.size ?? natural.value);
const fit = computed(() => (whole.value ? fitOf(whole.value, room.value) : 1));
const zoom = computed(() => chosen.value ?? fit.value);
const drawn = computed(() => (whole.value
  ? { width: `${whole.value.w * zoom.value}px`, height: `${whole.value.h * zoom.value}px` } : { visibility: "hidden" as const }));

function loaded() {
  const i = img.value;
  if (!i) return;
  // An SVG need not say how big it is.
  natural.value = { w: i.naturalWidth || 300, h: i.naturalHeight || 150 };
  emit("size", natural.value);
}

// The size of the box and not of what is inside its scrollbars: those come and
// go with the zoom, and a fit measured inside them would chase itself.
const watcher = new ResizeObserver(() => {
  const s = scroller.value;
  if (s && s.offsetWidth) room.value = { w: s.offsetWidth, h: s.offsetHeight };
});
onMounted(() => { if (scroller.value) watcher.observe(scroller.value); });
onBeforeUnmount(() => watcher.disconnect());

// What is at `at` on screen stays there. Without one it is the middle.
async function to(next: number | null, at?: { clientX: number; clientY: number }) {
  const s = scroller.value, i = img.value;
  if (!s || !i || !whole.value) return;
  const box = s.getBoundingClientRect(), was = i.getBoundingClientRect();
  const x = at?.clientX ?? box.left + box.width / 2, y = at?.clientY ?? box.top + box.height / 2;
  const fx = (x - was.left) / was.width, fy = (y - was.top) / was.height;
  chosen.value = next === null ? null : held(next, fit.value);
  await nextTick();
  const now = i.getBoundingClientRect();
  s.scrollLeft += now.left + fx * now.width - x;
  s.scrollTop += now.top + fy * now.height - y;
}
const toggle = (at?: MouseEvent) => to(chosen.value === null && fit.value !== 1 ? 1 : null, at);

function wheel(e: WheelEvent) {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  to(wheeled(zoom.value, e.deltaY), e);
}

let from: { x: number; y: number; left: number; top: number } | null = null;
function grab(e: PointerEvent) {
  const s = scroller.value;
  if (e.button !== 0 || !s || !img.value) return;
  from = { x: e.clientX, y: e.clientY, left: s.scrollLeft, top: s.scrollTop };
  img.value.setPointerCapture(e.pointerId);
}
function drag(e: PointerEvent) {
  const s = scroller.value;
  if (!from || !s) return;
  s.scrollLeft = from.left - (e.clientX - from.x);
  s.scrollTop = from.top - (e.clientY - from.y);
}
</script>

<template>
  <div class="imgview">
    <div ref="scroller" class="imgscroll" :class="{ fitted: chosen === null }" tabindex="0" :aria-label="name" @wheel="wheel">
      <img ref="img" :src="src" :alt="name" :style="drawn" draggable="false" @load="loaded" @error="emit('bad')"
           @dblclick="toggle" @pointerdown="grab" @pointermove="drag" @pointerup="from = null" @pointercancel="from = null">
    </div>
    <div v-if="whole" class="imgzoom" role="group" aria-label="Zoom">
      <button title="Zoom out (Ctrl+wheel)" aria-label="Zoom out" @click="to(zoom / 1.25)">&minus;</button>
      <button class="pct" :title="chosen === null && fit !== 1 ? 'Show at its own size' : 'Fit to the panel'" @click="toggle()">{{ Math.round(zoom * 100) }}%</button>
      <button title="Zoom in (Ctrl+wheel)" aria-label="Zoom in" @click="to(zoom * 1.25)">+</button>
    </div>
  </div>
</template>
