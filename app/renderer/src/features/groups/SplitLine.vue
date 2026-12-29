<script setup lang="ts">
import { ref } from "vue";
import { state, persist, setShare } from "../../store.ts";
import { handlerOf } from "../../shared/drag.ts";

// The line between the two sides. The pointer is captured, as on the edge of
// the file panel, so the drag goes on when it leaves the line.
const drag = ref(false);
const around = (e: Event) => handlerOf(e).parentElement!.getBoundingClientRect();

function grab(e: PointerEvent) {
  if (e.button) return;
  const line = handlerOf(e), box = around(e), from = e.clientX - line.getBoundingClientRect().left;
  const move = (v: PointerEvent) => setShare((v.clientX - from - box.left) / (box.width - line.offsetWidth), box.width);
  drag.value = true;
  line.setPointerCapture(e.pointerId);
  document.body.classList.add("resizing");
  line.addEventListener("pointermove", move);
  line.addEventListener("lostpointercapture", () => {
    line.removeEventListener("pointermove", move);
    document.body.classList.remove("resizing");
    drag.value = false;
    save();
  }, { once: true });
}
const share = () => state.split?.at ?? 0.5;
function save(at = share(), width = Infinity) { setShare(at, width, true); persist(); }
function key(e: KeyboardEvent) {
  const d = e.key === "ArrowLeft" ? -0.02 : e.key === "ArrowRight" ? 0.02 : 0;
  if (!d || e.ctrlKey) return;
  e.preventDefault();
  save(share() + d, around(e).width);
}
const percent = () => Math.round(share() * 100);
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <div class="splitline" :class="{ drag }" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Width of the two sides"
       :aria-valuenow="percent()" title="Drag to resize. Double-click for equal halves."
       @mousedown.prevent @pointerdown="grab" @dblclick="save(0.5)" @keydown="key">
    <span v-if="drag" class="splitsays">{{ percent() }} : {{ 100 - percent() }}</span>
  </div>
</template>
