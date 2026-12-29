<script setup lang="ts">
import FilesPane from "./FilesPane.vue";
import PanelEdge from "../../shared/PanelEdge.vue";
import { setEdge, state } from "../../store.ts";
import type { FilesTab } from "../../../../types/state.ts";

// A files tab, as one pane or as two. The second is this computer's files
// beside a server's, in the same tab -- not the group split, which puts
// another group in the other half of the window and keeps its own state.
//
// Local is on the left, as it is in every other program that shows two, and
// as `beside` being first on screen says. Both panes are the same component:
// one is given the tab's own place, the other the one beside it.
defineProps<{ tab: FilesTab }>();
</script>

<template>
  <div v-if="tab.beside" class="filessplit">
    <div class="filesside" :style="{ '--bw': state.prefs.besideWidth ? `${state.prefs.besideWidth}px` : undefined }">
      <PanelEdge side="right" label="Width of this computer's files" :size="state.prefs.besideWidth"
                 :least="220" :room="320" @size="(px, done) => setEdge('besideWidth', px, done)" />
      <FilesPane :tab="tab" :place="tab.beside" />
    </div>
    <div class="filesmain"><FilesPane :tab="tab" /></div>
  </div>
  <FilesPane v-else :tab="tab" />
</template>
