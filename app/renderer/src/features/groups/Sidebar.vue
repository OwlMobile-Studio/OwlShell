<script setup lang="ts">
import { computed, ref } from "vue";
import Icon from "../../shared/Icon.vue";
import StateIcon from "../../shared/StateIcon.vue";
import SandboxBadge from "../terminal/SandboxBadge.vue";
import NetIcon from "../servers/NetIcon.vue";
import DeviceBar from "../servers/DeviceBar.vue";
import UsageBar from "../settings/UsageBar.vue";
import { state, ui, colorOf, allTabs, newTab, selectGroup, newGroup, moveTab, landGroup,
         foldGroup, fullName, groupIcon, groupKind, groupMenu, lockNow, openBeside, sideItems, sideOf,
         groupsHere, spaceMenu, elsewhere } from "../../store.ts";
import { busiest } from "../../shared/util.ts";
import { FILE_MIME } from "../files/filetabs.ts";
import { tabCount } from "./workspace.ts";
import { sidebarRows, dropAt, isShellGroup, sameType, type Drop, type Row } from "./groups.ts";
import { carries, carry, handlerOf } from "../../shared/drag.ts";
import type { Group, LocalGroup } from "../../../../types/state.ts";

// Remote devices appear only while reachable. Local only removes them all,
// because nothing remote is reachable in any sense.
const sections = computed(() => [
  { pin: null, name: "This computer", online: true },
  ...(state.net?.devices || []).filter(d => d.linked)
    .map(d => ({ pin: d.pin, name: d.name, online: d.online })),
]);

const groupsOn = (pin: string | null): Group[] => (pin ? state.groups.filter(g => g.device === pin) : groupsHere());

const space = computed(() => state.spaces.find(s => s.id === state.space));
const waitingThere = computed(() => elsewhere.value.slice(0, 5).map(s => s.name).join(", ") +
  (elsewhere.value.length > 5 ? ` and ${elsewhere.value.length - 5} more` : ""));
function openSpaces(e: MouseEvent) {
  const r = handlerOf(e).getBoundingClientRect();
  spaceMenu(r.left, r.bottom + 4);
}

// Hidden groups go below the others, under a row that unfolds them.
const unfolded = ref(false);
const rows = computed(() => sidebarRows(groupsHere(), [state.currentGroup, state.split?.group], unfolded.value));
const hidden = computed(() => rows.value.all);
const isHid = (g: Group) => hidden.value.some(h => h === g);
const hiddenState = computed(() => busiest({ tabs: hidden.value.flatMap(g => g.tabs) }));
// A group's row, or the one that unfolds the hidden ones.
type GroupRow = Pick<Row<Group>, "g" | "label" | "kids"> & { deep?: boolean; fold?: undefined };
const rowsOn = (pin: string | null): (GroupRow | { fold: true })[] => {
  if (pin) return groupsOn(pin).map(g => ({ g, label: g.name, kids: [] }));
  const { main, hidden: below } = rows.value;
  return hidden.value.length ? [...main, { fold: true }, ...below] : main;
};
const rowKey = (r: GroupRow | { fold: true }) => (r.fold ? "\0hidden" : r.g.device !== undefined ? r.g.device + r.g.name : r.g.id);
// Room for the arrow is only taken where some group has one.
const arrows = computed(() => [...rows.value.main, ...rows.value.hidden].some(r => r.kids.length));
// Folded, a group answers for what is inside it too.
const stateOf = (r: GroupRow) => busiest(r.g.device === undefined && r.g.folded ? { tabs: [r.g, ...r.kids].flatMap(g => g.tabs) } : r.g);

function onDrop(e: DragEvent, g: Group) {
  const id = e.dataTransfer?.getData("text/plain");
  moveTab(allTabs.value.find(t => t.id === id), g);
}

// A group row is already a drop target for tabs, so a dragged group carries
// its own type. During dragover only the types are readable, not the data,
// which is exactly enough to tell the two apart.
const GROUP_MIME = "application/x-owlshell-group";
const isGroupDrag = (e: DragEvent) => carries(e, GROUP_MIME);
// A file tab belongs to the panel on the right; a group row is not a place to
// put one, so it does not offer to be.
const isFileDrag = (e: DragEvent) => carries(e, FILE_MIME);
const hint = ref<Drop<LocalGroup> | null>(null);   // where the dragged group would land; see dropAt()
let dragged: LocalGroup | null = null;       // the group itself, since only its type can be read

function startGroupDrag(e: DragEvent, g: Group) {
  if (g.device !== undefined) return;
  dragged = g;
  carry(e, GROUP_MIME, g.id);
}
function endGroupDrag() {
  dragged = null;
  hint.value = null;
}

function overRow(e: DragEvent, g: Group) {
  if (g.device !== undefined || isFileDrag(e)) return;
  if (!isGroupDrag(e)) {
    // A tab, and one that can be dragged is in the group on screen.
    if (state.currentGroup && !sameType(state.currentGroup, g)) return;
    e.preventDefault();
    handlerOf(e).classList.add("over");
    return;
  }
  const r = handlerOf(e).getBoundingClientRect();
  hint.value = dropAt(groupsHere(), dragged, g, (e.clientY - r.top) / r.height);
  if (hint.value) e.preventDefault();
}

function openMenu(e: MouseEvent, g: Group) {
  if (g.device === undefined) groupMenu(g, e.clientX, e.clientY);
  else ui.menu = { x: e.clientX, y: e.clientY, items: sideItems(g) };
}
const open = (e: MouseEvent, g: Group) => (e.ctrlKey || e.metaKey ? openBeside(g) : selectGroup(g));

function leaveRow(e: DragEvent) {
  handlerOf(e).classList.remove("over");
  hint.value = null;
}

function dropRow(e: DragEvent, g: Group) {
  handlerOf(e).classList.remove("over");
  if (isFileDrag(e)) return;
  const where = hint.value;
  hint.value = null;
  if (g.device !== undefined) return;
  if (!isGroupDrag(e)) return onDrop(e, g);
  if (where) landGroup(dragged, where);
}
</script>

<template>
  <!-- Named, because the file view is an aside too and the rules that slide
       this one out must not reach it. -->
  <aside id="sidebar">
    <div class="brand">
      <Icon name="owl" class="owl" />
      <button v-if="space" class="space" aria-haspopup="menu"
              :title="'Workspace: ' + space.name + (waitingThere ? '. Something to see in ' + waitingThere : '')"
              @click="openSpaces" @contextmenu.prevent="openSpaces">
        <strong class="cut">{{ space.name }}</strong>
        <Icon name="down" />
        <span v-if="waitingThere" class="spacedot" />
      </button>
      <strong v-else>OwlShell</strong>
      <NetIcon />
      <button v-if="state.lock.on" class="icon" title="Lock now (Ctrl+Shift+L)" aria-label="Lock now" @click="lockNow">
        <Icon name="lock" />
      </button>
      <button class="icon" title="Settings" aria-label="Settings" @click="ui.settings = true">
        <Icon name="gear" />
      </button>
      <button class="icon" title="New group" aria-label="New group" @click="newGroup()">
        <Icon name="newgroup" />
      </button>
    </div>

    <button class="find" @click="ui.search = true">
      <Icon name="search" /><span>Find a tab</span><kbd>Ctrl K</kbd>
    </button>

    <nav id="tree" aria-label="Groups">
      <template v-for="sec in sections" :key="sec.pin || 'local'">
        <div class="devhead">
          <span class="cut">{{ sec.pin ? sec.name : "This computer" }}</span>
          <span v-if="sec.pin" class="pill" :class="sec.online ? 'on' : 'off'">
            {{ sec.online ? "online" : "offline" }}
          </span>
        </div>

        <div v-if="!groupsOn(sec.pin).length" class="nogroups">No tabs here yet</div>

        <template v-for="r in rowsOn(sec.pin)" :key="rowKey(r)">
        <button v-if="r.fold" class="fold" :aria-expanded="unfolded" @click="unfolded = !unfolded">
          <Icon name="down" :class="{ shut: !unfolded }" />
          <span class="cut">Hidden ({{ hidden.length }})</span>
          <StateIcon v-if="!unfolded && hiddenState" :state="hiddenState" />
        </button>
        <div v-else
             class="grow"
             :class="{ on: r.g === state.currentGroup, shown: sideOf(r.g), hid: isHid(r.g), deep: r.deep,
                       dropabove: hint?.row === r.g && hint.mark === 'above',
                       dropbelow: hint?.row === r.g && hint.mark === 'below',
                       dropinto: hint?.row === r.g && hint.mark === 'into' }"
             :style="{ '--c': colorOf(r.g) }"
             :draggable="!r.g.device && !isHid(r.g)"
             @contextmenu.prevent="openMenu($event, r.g)"
             @dragstart="startGroupDrag($event, r.g)"
             @dragend="endGroupDrag"
             @dragover="overRow($event, r.g)"
             @dragleave="leaveRow($event)"
             @drop.prevent="dropRow($event, r.g)">
          <button v-if="r.g.device === undefined && r.kids.length" class="twist" :aria-expanded="!r.g.folded"
                  :title="r.g.folded ? 'Show what is in ' + r.g.name : 'Fold ' + r.g.name"
                  :aria-label="'Sub-groups of ' + r.g.name" @click.stop="foldGroup(r.g)">
            <Icon name="down" :class="{ shut: r.g.folded }" />
          </button>
          <span v-else-if="arrows && !r.g.device" class="twist" />
          <button class="gopen" :aria-current="r.g === state.currentGroup ? 'true' : undefined"
                  :title="isShellGroup(r.g) ? undefined : `${fullName(r.g)}: ${groupKind(r.g)}`"
                  @click="open($event, r.g)">
            <span v-if="isShellGroup(r.g)" class="swatch" />
            <Icon v-else :name="groupIcon(r.g)" class="gtype" />
            <span class="cut">{{ r.label }}</span>
            <SandboxBadge v-if="r.g.device === undefined && r.g.sandbox" :sandbox="r.g.sandbox" />
            <StateIcon v-if="stateOf(r)" :state="stateOf(r)!" />
            <span v-if="sideOf(r.g)" :title="`On the ${sideOf(r.g)}`"><Icon :name="`side${sideOf(r.g)}`" class="sidemark" /></span>
            <span class="count">{{ tabCount(r.g) }}</span>
          </button>
          <!-- Sandboxing is decided on the machine that runs the shell, so it
               is not offered for someone else's. The default folder is not a
               sandbox feature, so every local group gets this. -->
          <button v-if="r.g.device === undefined" class="icon" :title="'Settings for ' + fullName(r.g)"
                  :aria-label="'Settings for ' + fullName(r.g)" @click.stop="ui.group = r.g">
            <Icon name="sliders" />
          </button>
          <button v-if="isShellGroup(r.g)" class="icon" :title="'New tab in ' + fullName(r.g)"
                  :aria-label="'New tab in ' + fullName(r.g)" @click.stop="newTab(r.g)">
            <Icon name="plus" />
          </button>
        </div>
        </template>
      </template>
    </nav>

    <UsageBar />
    <DeviceBar />
  </aside>
</template>
