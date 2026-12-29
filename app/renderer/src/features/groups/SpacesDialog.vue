<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import StateIcon from "../../shared/StateIcon.vue";
import { state, ui, groupsHere, stateIn, elsewhere, switchSpace, newSpace, renameSpace, deleteSpace,
         landSpace, moveToSpace } from "../../store.ts";
import { tabCount } from "./workspace.ts";
import { findSpaces } from "./spaces.ts";
import { carry, handlerOf } from "../../shared/drag.ts";
import type { Space } from "../../../../types/state.ts";

// Every workspace, to go to one or to change them. Opened with a group to move,
// it only asks which one that goes to.
const q = ref("");
const pick = ref(0);
const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);

const moving = computed(() => ui.spaces?.move || null);
const all = computed(() => (ui.spaces ? state.spaces.filter(s => !moving.value || s.id !== moving.value.space) : []));
const hits = computed(() => findSpaces(all.value, q.value).map(s => {
  const groups = groupsHere(s.id), tabs = groups.reduce((n, g) => n + tabCount(g), 0);
  return { s, state: stateIn(s), waiting: elsewhere.value.includes(s),
           info: `${groups.length} group${groups.length === 1 ? "" : "s"}  \u00b7  ${tabs} tab${tabs === 1 ? "" : "s"}` };
}));
// An order is only shown whole: a place among the ones found says nothing.
const canOrder = computed(() => !moving.value && !q.value.trim());

const show = async () => {
  await nextTick();
  list.value?.children[pick.value]?.scrollIntoView({ block: "nearest" });
};
watch(() => ui.spaces, async on => {
  // Cleared on the way out: clearing it goes back to the first row.
  if (!on) { q.value = ""; return; }
  pick.value = Math.max(0, all.value.findIndex(s => s.id === state.space));
  // Nothing scrolls until the dialog is on screen, which is after this.
  await new Promise(requestAnimationFrame);
  await show();
  field.value?.focus();
});
watch(q, () => { pick.value = 0; });
watch(() => hits.value.length, n => { pick.value = Math.max(0, Math.min(pick.value, n - 1)); });

const close = () => { ui.spaces = null; };
function go(s: Space) {
  const g = moving.value;
  close();
  if (g) moveToSpace(g, s); else switchSpace(s);
}
async function add(name = "") {
  if (await newSpace(name)) close();
}

function move(d: number) {
  pick.value = Math.max(0, Math.min(pick.value + d, hits.value.length - 1));
  show();
}
function onKey(e: KeyboardEvent) {
  const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (d) {
    e.preventDefault();
    if (e.altKey && canOrder.value) {
      const to = pick.value + d;
      if (to >= 0 && to < hits.value.length) landSpace(pick.value, d > 0 ? to + 1 : to);
    }
    move(d);
  }
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (hits.value[pick.value]) go(hits.value[pick.value].s); }
}

// Dragging a row, by where it is in the list.
const MIME = "application/x-owlshell-space";
const drag = ref(-1);
const hint = ref<{ i: number; after: boolean } | null>(null);
function start(e: DragEvent, i: number) {
  drag.value = i;
  carry(e, MIME, String(i));
}
function over(e: DragEvent, i: number) {
  if (drag.value < 0) return;
  e.preventDefault();
  const r = handlerOf(e).getBoundingClientRect();
  hint.value = { i, after: e.clientY > r.top + r.height / 2 };
}
function end() { drag.value = -1; hint.value = null; }
function drop() {
  if (drag.value >= 0 && hint.value) {
    const s = hits.value[drag.value].s;
    landSpace(drag.value, hint.value.i + (hint.value.after ? 1 : 0));
    pick.value = Math.max(0, state.spaces.indexOf(s));
  }
  end();
}
</script>

<template>
  <BaseDialog id="spaces" label="Workspaces" :open="!!ui.spaces" @close="close">
    <div class="dhead">
      <h2 class="cut">{{ moving ? `Move “${moving.name}” to` : "Workspaces" }}</h2>
      <button v-if="!moving" type="button" class="plain" @click="add()">New workspace</button>
      <button type="button" class="icon" style="margin-left:6px" aria-label="Close" title="Close" @click="close">
        <Icon name="x" />
      </button>
    </div>
    <div class="dbody">
      <input class="field" ref="field" v-model="q" @keydown="onKey"
             placeholder="Name" aria-label="Find a workspace" autocomplete="off">
      <div class="hits" ref="list">
        <div v-for="(h, i) in hits" :key="h.s.id" class="srvrow"
             :class="{ dropabove: hint?.i === i && !hint.after, dropbelow: hint?.i === i && hint.after }"
             :draggable="canOrder" @dragstart="start($event, i)" @dragend="end"
             @dragover="over($event, i)" @drop.prevent="drop">
          <button type="button" class="srvopen" :class="{ pick: i === pick }"
                  :aria-current="h.s.id === state.space ? 'true' : undefined" @click="go(h.s)">
            <Icon :name="h.s.id === state.space ? 'done' : 'layers'" class="srvicon" />
            <span class="label">
              <span class="cut" style="display:block">{{ h.s.name }}</span>
              <span class="cut dim small" style="display:block">{{ h.info }}</span>
            </span>
            <span v-if="h.waiting" class="spacedot" title="Something to see" />
            <StateIcon v-if="h.state" :state="h.state" />
            <kbd v-if="canOrder && i < 9">Ctrl Shift {{ i + 1 }}</kbd>
          </button>
          <template v-if="!moving">
            <button type="button" class="icon" style="width:auto" :title="'Rename ' + h.s.name"
                    :aria-label="'Rename ' + h.s.name" @click="renameSpace(h.s)"><Icon name="pencil" /></button>
            <button type="button" class="icon" style="width:auto" :disabled="state.spaces.length < 2"
                    :title="'Delete ' + h.s.name" :aria-label="'Delete ' + h.s.name"
                    @click="deleteSpace(h.s)"><Icon name="x" /></button>
          </template>
        </div>
      </div>
      <p v-if="!hits.length" class="dim">
        Nothing matches.
        <button v-if="!moving && q.trim()" type="button" class="plain" @click="add(q.trim())">Create &ldquo;{{ q.trim() }}&rdquo;</button>
      </p>
      <p v-else-if="canOrder && hits.length > 1" class="dim small">Drag a row, or press Alt with ↑ or ↓, to change the order.</p>
    </div>
  </BaseDialog>
</template>
