<script setup lang="ts">
import { ref } from "vue";
import FileView from "./FileView.vue";
import Icon from "../../shared/Icon.vue";
import { ui, state, closeFile, selectFile, fileMenu, deviceName, moveFile, setFileWidth } from "../../store.ts";
import { FILE_MIME, serverOf } from "./filetabs.ts";
import { carries, carry, handlerOf } from "../../shared/drag.ts";
import type { OpenFile } from "../../../../types/state.ts";

// The dock on the right. Files opened from the explorer or from a name in
// terminal output stay here while you keep working, one tab each.

// Dragging the left edge. The pointer is captured so the drag survives leaving
// the handle, which it does immediately at any speed.
let from = 0, start = 0;

function grab(e: PointerEvent) {
  const edge = handlerOf(e);
  from = e.clientX;
  start = state.prefs.fileWidth;
  edge.setPointerCapture(e.pointerId);
  edge.addEventListener("pointermove", drag);
  edge.addEventListener("pointerup", drop, { once: true });
  document.body.classList.add("resizing");
}

// Leftwards is wider, so the delta is subtracted. The ceiling leaves the
// terminal a usable width whatever the window is doing.
const drag = (e: PointerEvent) => setFileWidth(start - (e.clientX - from), false);

function drop(e: PointerEvent) {
  handlerOf(e).removeEventListener("pointermove", drag);
  document.body.classList.remove("resizing");
  setFileWidth(state.prefs.fileWidth, true);   // remember where it was left
}

// A keyboard has to be able to do this too, in steps big enough to be worth a
// press.
function key(e: KeyboardEvent) {
  const d = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0;
  if (!d) return;
  e.preventDefault();
  setFileWidth(state.prefs.fileWidth + d, true);
}

// The machine a file is on, when it is not this one. A file here has no sign,
// as a terminal here has none.
const machine = (f: OpenFile) => serverOf(f)?.name ?? (f.tab.device !== undefined ? deviceName(f.tab.device) : "");
const title = (f: OpenFile) => `${f.path}${machine(f) && `  ·  on ${machine(f)}`}${f.dirty ? "  ·  not saved" : ""}`;

// ---- dragging a tab along the strip -------------------------------------
// Where the dragged tab would land: a line, not a highlight, because the tab
// under the pointer is the neighbour and not the target.
const hint = ref<{ id: string; after: boolean } | null>(null);
const mine = (e: DragEvent) => carries(e, FILE_MIME);
const fromPlace = (e: DragEvent) => Number(e.dataTransfer?.getData(FILE_MIME));

const startDrag = (e: DragEvent, f: OpenFile) => carry(e, FILE_MIME, String(ui.files.indexOf(f)));

function overTab(e: DragEvent, f: OpenFile) {
  if (!mine(e)) return;                 // a terminal tab is not ours to take
  e.preventDefault();
  const r = handlerOf(e).getBoundingClientRect();
  hint.value = { id: f.id, after: e.clientX > r.left + r.width / 2 };
}

function dropTab(e: DragEvent, f: OpenFile) {
  const where = hint.value;
  hint.value = null;
  if (!mine(e)) return;
  e.preventDefault();
  moveFile(fromPlace(e), ui.files.indexOf(f) + (where?.after ? 1 : 0));
}

// The empty run after the last tab is a target too, or the only way to put a
// tab at the end would be a hair's width of the last one.
function overStrip(e: DragEvent) { if (mine(e)) { e.preventDefault(); hint.value = null; } }

function dropStrip(e: DragEvent) {
  hint.value = null;
  if (!mine(e)) return;
  e.preventDefault();
  moveFile(fromPlace(e), ui.files.length);
}
</script>

<template>
  <!-- Always in the tree, so opening and closing it is one animated property
       rather than an element appearing at its full width. -->
  <aside id="filepanel" :style="{ '--filew': state.prefs.fileWidth + 'px' }"
         :aria-hidden="ui.files.length ? undefined : 'true'">
    <div id="fileresize" role="separator" aria-orientation="vertical" tabindex="0"
         aria-label="Resize the file view" title="Drag to resize"
         :aria-valuenow="state.prefs.fileWidth" aria-valuemin="260"
         @pointerdown.prevent="grab" @keydown="key" />

    <nav id="filetabs" aria-label="Open files"
         @dragover="overStrip" @drop="dropStrip">
      <!-- The middle button closes a file tab too, with the same question
           about what is not saved. -->
      <div v-for="f in ui.files" :key="f.id" class="ft"
           :class="{ on: f === ui.file,
                     dropbefore: hint?.id === f.id && !hint.after,
                     dropafter: hint?.id === f.id && hint.after }"
           draggable="true"
           @mousedown.middle.prevent.stop
           @auxclick.middle.prevent.stop="closeFile(f)"
           @dragstart="startDrag($event, f)"
           @dragend="hint = null"
           @dragover.stop="overTab($event, f)"
           @dragleave="hint = null"
           @drop.stop="dropTab($event, f)"
           @contextmenu.prevent.stop="fileMenu(f, $event.clientX, $event.clientY)">
        <button class="ftopen" :title="title(f)"
                :aria-current="f === ui.file ? 'true' : undefined" @click="selectFile(f)">
          <Icon v-if="machine(f)" :name="serverOf(f) ? 'server' : 'link'" class="srvicon" />
          <span class="cut">{{ f.name }}</span>
          <!-- On the tab, not only in the pane: the point of it is to be seen
               from a file you are not looking at. -->
          <span v-if="f.dirty" class="unsaved" title="Not saved">&bull;</span>
        </button>
        <button class="icon x" :title="'Close ' + f.name" :aria-label="'Close ' + f.name"
                @click.stop="closeFile(f)">
          <Icon name="x" />
        </button>
      </div>
    </nav>

    <!-- One view per open file, all of them kept: switching tabs must not
         throw away an edit in progress, or a scroll position. -->
    <div v-for="f in ui.files" :key="f.id" v-show="f === ui.file" class="filepane">
      <FileView :source="f" />
    </div>
  </aside>
</template>
