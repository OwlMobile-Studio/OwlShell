<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import TabBar from "./TabBar.vue";
import RunBar from "../terminal/RunBar.vue";
import RerunBar from "../terminal/RerunBar.vue";
import FindBar from "../terminal/FindBar.vue";
import KilledBar from "../terminal/KilledBar.vue";
import ServerBar from "../servers/ServerBar.vue";
import DatabasePane from "../database/DatabasePane.vue";
import LinkBar from "../links/LinkBar.vue";
import GitBar from "../git/GitBar.vue";
import FilesSplit from "../files/FilesSplit.vue";
import SleepPane from "../terminal/SleepPane.vue";
import RecentTabs from "./RecentTabs.vue";
import * as Terminals from "../terminal/terminals.ts";
import { copy, paste } from "./shortcuts.ts";
import { state, ui, setHost, askStat, openFile, writeTo, colorOf, deviceName, fullName, groupIcon, newTab, newGroup, toggleSidebar,
         canSplit, closeSide, goToSide, splitMenu, pad, togglePad } from "../../store.ts";
import { isLocalTab, keyOf, noSession } from "../../shared/util.ts";
import { isDatabaseGroup, isShellGroup } from "./groups.ts";
import { handlerOf } from "../../shared/drag.ts";
import type { MenuItem } from "../../shared/store/state.ts";
import type { Side } from "./store/sides.ts";

// One group with its tabs: all of the window, or one of its two sides.
const props = defineProps<{ side: Side; first: boolean; last: boolean }>();
const group = computed(() => props.side.group);
const tab = computed(() => props.side.tab);
const host = ref<HTMLElement | null>(null);

// A tab can be "running" and unreachable at once, so the link gets its own
// layer rather than overloading the state icon.
const offline = computed(() => {
  const pin = group.value?.device;
  if (!pin) return null;
  const dev = (state.net?.devices || []).find(d => d.pin === pin);
  return dev?.online ? null : deviceName(pin);
});
// A group whose tabs from last time are still to be opened.
const opening = computed(() => group.value?.device === undefined && !!group.value?.waiting);
const database = computed(() => {
  const g = group.value;
  return g && g.device === undefined && isDatabaseGroup(g) ? g : null;
});

// By the place in the page. What is in `side` is as of the last time this was
// drawn, and a terminal takes the keyboard before the next.
const isOn = () => state.slot === props.side.slot;
const enter = (keys: boolean) => { if (!isOn()) goToSide(keys); };

// The terminal of the tab is put in here once there is something to put it in.
function show() {
  if (!host.value) return;
  const key = tab.value ? keyOf(tab.value) : null;
  Terminals.put(key, host.value);
  if (key && isOn() && document.activeElement === document.body && !document.querySelector("dialog[open]")) Terminals.show(key);
}
onMounted(() => { setHost(props.side.slot, host.value); show(); });
onBeforeUnmount(() => { setHost(props.side.slot, null); if (host.value) Terminals.release(host.value); });
watch(() => (tab.value ? keyOf(tab.value) : null), show, { flush: "post" });

// The run bar takes a line from the terminal, which only knows its size once
// the bar is really there or gone. So does the find bar. Which bars, not
// merely whether there is one: two tabs can both have one and not the same
// one, and the height is then still new. The git bar is not counted here --
// whether it is there is only known once git has answered, so it asks for the
// terminal to be fitted again itself.
const hasBar = () => {
  const t = tab.value;
  if (!t) return "";
  const killed = isLocalTab(t) && t.killed;
  return (killed ? "k" : "")
    + (!killed && isLocalTab(t) && t.run && !t.run.agent ? "r" : "")
    + (!killed && isLocalTab(t) && t.offer ? "o" : "")
    + (t.server ? "s" : "");
};
watch(hasBar, () => Terminals.refit(), { flush: "post" });

function onSplit(e: MouseEvent) {
  const r = handlerOf(e).getBoundingClientRect();
  splitMenu(r.left, r.bottom + 4);
}

// Right-click belongs to the program when the program has asked for the mouse
// (claude, vim, htop and anything else that turns on mouse reporting). Shift
// takes it back, which is the convention every other terminal follows, and is
// the only way to reach this menu from inside such a program.
async function onContextMenu(e: MouseEvent) {
  const t = tab.value;
  if (!t || noSession(t)) return;         // nothing here is a terminal
  if (Terminals.mouseMode() !== "none" && !e.shiftKey) return;
  e.preventDefault();

  const sel = Terminals.selection();
  const items: MenuItem[] = [
    { label: "Copy", key: "Ctrl Shift C", disabled: !sel, action: copy },
    { label: "Paste", key: "Ctrl Shift V", action: paste },
    { label: "Select all", action: () => Terminals.selectAll() },
    { label: "Clear", action: () => Terminals.clear() },
  ];

  // The command this line belongs to, as the shell itself reported it: see
  // docs/commands.md. A tab with no shell hook has none, and nothing is added.
  const block = Terminals.blockAt(null, e.clientX, e.clientY);
  if (block) {
    const { command, output } = block;
    const put = (text: string) => navigator.clipboard.writeText(text);
    items.push({ sep: true });
    if (command)
      items.push({ label: "Copy command", action: () => put(command) });
    items.push({ label: "Copy output", key: "Ctrl Shift O",
                 disabled: !output, action: () => put(output) });
    // Typed back into the shell, which runs it. Offered only for one line, and
    // only with the tab at its prompt: anything else would be typing into
    // whatever program is holding it.
    if (command && !command.includes("\n"))
      items.push({ label: "Run again", disabled: block.running || t.state === "running",
                   action: () => writeTo(t, command + "\r") });
  }

  // Only offered for a file that is actually there, so the item never does
  // nothing when clicked. Usually already cached from hovering the name.
  const token = t.server ? null : Terminals.tokenAt(null, e.clientX, e.clientY);
  if (token) {
    const st = await askStat(t, token).catch(() => null);
    if (st?.exists) {
      items.push({ sep: true },
                 { label: `View ${st.name || token}`,
                   action: () => openFile({ tab: t, path: token, stat: st }) });
    }
  }

  ui.menu = { x: e.clientX, y: e.clientY, items };
}
</script>

<template>
  <section class="half" :class="{ on: side.on }" :style="group ? { '--c': colorOf(group) } : undefined" :aria-label="group ? fullName(group) : undefined"
           @pointerdown.capture="enter(true)" @focusin="enter(false)">
    <div class="topbar">
      <button v-if="first && !state.own" id="sidetoggle" class="icon" aria-controls="tree"
              :aria-expanded="state.prefs.sidebar ? 'true' : 'false'"
              :title="(state.prefs.sidebar ? 'Hide' : 'Show') + ' the sidebar (Ctrl+Shift+B)'"
              :aria-label="(state.prefs.sidebar ? 'Hide' : 'Show') + ' the sidebar'"
              @click="toggleSidebar">
        <Icon name="sidebar" />
      </button>
      <div v-if="(state.split || state.own) && group" class="halfname" :title="fullName(group)">
        <span v-if="isShellGroup(group)" class="swatch" /><Icon v-else :name="groupIcon(group)" />
        <span class="cut">{{ group.name }}</span>
      </div>
      <TabBar v-if="group" :group="group" :tab="tab" />
      <button v-if="last" class="icon padbtn" :aria-expanded="pad.open" title="Scratchpad (Ctrl+Shift+J)" aria-label="Scratchpad"
              @click="togglePad">
        <Icon name="scratch" />
      </button>
      <button v-if="state.split && group" class="icon sideclose" title="Close this side. Nothing in it is closed." :aria-label="'Close the side of ' + group.name"
              @click="closeSide(group)">
        <Icon name="x" />
      </button>
      <button v-else-if="canSplit()" class="icon splitbtn" title="Open a group on the side (Ctrl+Shift+D)" aria-label="Open a group on the side" aria-haspopup="menu"
              @click.stop="onSplit">
        <Icon name="split" />
      </button>
    </div>
    <div v-if="state.split && !ui.roomForTwo" class="noroom">
      <span class="grow1">{{ fullName(state.split.group) }} is beside this. There is no room for both.</span>
      <button class="plain" @click="goToSide()">Show it</button>
    </div>
    <KilledBar v-if="tab && isLocalTab(tab) && tab.killed" :tab="tab" />
    <template v-else>
      <RunBar :tab="tab" />
      <RerunBar :tab="tab" />
    </template>
    <ServerBar :tab="tab" />
    <LinkBar :tab="tab" />
    <GitBar :tab="tab" />
    <FindBar v-if="side.on" />

    <div class="offline" v-if="offline">
      <svg viewBox="0 0 16 16"><path d="M8 3v6M8 12.4v.1" /></svg>
      <span>{{ offline }} is offline — reconnecting. Your session is still running there.</span>
    </div>

    <!-- Terminals are created imperatively and live as long as their session
         does; the one on screen is put in here, so Vue owns the container and
         nothing else. A files tab has no terminal, so the explorer sits over
         the top; the terminals stay alive underneath. Not v-show, which acts only
         after the terminal was put in, and one out of sight has no size. -->
    <div class="panes" ref="host" :hidden="!tab || !!database" :class="{ unreachable: !!offline }"
         @contextmenu="onContextMenu">
      <FilesSplit v-if="tab?.kind === 'files'" :tab="tab" :key="tab.id" />
      <SleepPane v-else-if="tab?.kind === 'asleep'" :tab="tab" :key="tab.id" />
    </div>

    <DatabasePane v-if="database" :group="database" :tab="tab" :key="database.id" />

    <div class="empty" v-show="!tab && !database">
      <p class="dim">{{ group ? (opening ? "Opening its tabs\u2026"
        : isShellGroup(group) ? "This group has no tabs." : "This version of OwlShell cannot open this group yet.")
        : state.groups.length ? "No group is open." : "No groups yet." }}</p>
      <button v-if="group" v-show="!opening && isShellGroup(group)" class="solid withicon" @click="newTab(group)"><Icon name="plus" />New tab</button>
      <button v-else class="solid" @click="newGroup()">New group</button>
      <RecentTabs v-if="!tab && group?.device === undefined && group && !opening" :group="group" />
    </div>
  </section>
</template>
