<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import StateIcon from "../../shared/StateIcon.vue";
import SandboxBadge from "../terminal/SandboxBadge.vue";
import { agentOf } from "../terminal/status.ts";
import { isDatabaseGroup, isShellGroup } from "./groups.ts";
import { helperOf } from "../links/store/links.ts";
import { treeOf } from "../worktrees/store/worktrees.ts";
import { ruleOpen, rightsIn, unsavedIn, colorOf, deviceName, allTabs, select, closeTab, rename, newTab, moveTab,
         openFiles, openQuery, firstOf, openRun, rerun, stopRun, moreHere, newTabMenu, tabMenu,
         sleepAgent } from "../../store.ts";
import { FILE_MIME } from "../files/filetabs.ts";
import { carries, carry, handlerOf } from "../../shared/drag.ts";
import { isLocalTab, noSession } from "../../shared/util.ts";
import type { Group, LocalTab, ProgramStatus, Tab } from "../../../../types/state.ts";

const props = defineProps<{ group: Group; tab: Tab | null }>();

const sleepIcon = (t: Tab) =>
  t.kind === "asleep" && t.sleep.kind === "server" ? "server" : sleepAgent(t) ? `agent-${sleepAgent(t)}` : "play";

function onDrop(e: DragEvent, before?: Tab) {
  const id = e.dataTransfer?.getData("text/plain");
  moveTab(allTabs.value.find(t => t.id === id), props.group, before);
}

// A tab dragged out of the file panel is not one of these. Letting it through
// would light the strip up for a drop that could never do anything.
const browseLabel = computed(() => (props.tab?.server
  ? `Browse files on ${props.tab.server.name}`
  : "Browse this group's files"));

const foreign = (e: DragEvent) => carries(e, FILE_MIME);
function over(e: DragEvent) {
  if (foreign(e)) return;
  e.preventDefault();
  handlerOf(e).classList.add("over");
}
const leave = (e: DragEvent) => handlerOf(e).classList.remove("over");
function drop(e: DragEvent, before?: Tab) {
  handlerOf(e).classList.remove("over");
  if (foreign(e)) return;
  e.preventDefault();
  onDrop(e, before);
}
const dragStart = (e: DragEvent, t: Tab) => carry(e, "text/plain", t.id);

// The branch of a tab that has a worktree of its own.
const branchOf = (t: Tab): string | null => treeOf(t)?.branch ?? null;

const runTitle = (t: LocalTab) => t.run?.agent ? `Start ${t.name} again`
  : t.state === "running" ? `Stop ${t.name}`
  : `Start ${t.name}${t.state === "failed" ? `  ·  failed${t.exit ? ` with exit code ${t.exit}` : ""}` : ""}`;
function toggleRun(t: LocalTab) {
  if (t.state === "running" && !t.run?.agent) return stopRun(t);
  select(t);                    // what it prints is what you started it for
  rerun(t);
}

// The agent in a tab: the one it was opened for while that is up, or else
// whichever one says so through its status reports.
const markOf = (t: Tab) => (noSession(t) ? null
  : isLocalTab(t) && t.run?.agent ? (t.up ? t.run.agent : null) : agentOf(t.status?.app));
const dotOf = (t: Tab) => (noSession(t) || (isLocalTab(t) && t.run?.agent && !t.up) ? null : t.status?.state || null);
const SAYS: Record<ProgramStatus["state"], string> = { working: "working", blocked: "waiting on you", done: "done", idle: "idle", error: "stopped with an error" };
const KIND: Record<NonNullable<ProgramStatus["kind"]>, string> = { permission: "for permission", question: "with a question", auth: "to sign in" };
const statusText = (t: Tab) => {
  const s = noSession(t) ? null : t.status;
  if (!s) return "";
  return `  ·  ${SAYS[s.state]}${s.state === "blocked" && s.kind ? ` ${KIND[s.kind]}` : ""}`;
};

// The database of a tab, where it is not the one the group opens first.
const elsewhere = (t: Tab) => {
  const g = props.group;
  return g.device === undefined && (t.kind === "table" || t.kind === "query" || t.kind === "docs") && t.database !== firstOf(g) ? t.database : "";
};

// What a tab says when pointed at.
function tip(t: Tab) {
  if (t.kind === "files") return `Files  ·  ${t.cwd || "/"}`;
  if (t.kind === "table") return `${t.database}: ${t.schema}.${t.table}`;
  if (t.kind === "docs") return `${t.database}: ${t.collection}`;
  if (t.kind === "compare") return `Compare ${t.name}`;
  if (t.kind === "role") return `What ${t.name} may do`;
  if (t.kind === "query") return `${t.database ? `${t.database}: ` : ""}${t.name}${t.state === "running" ? "  \u00b7  running" : ""}`;
  if (isLocalTab(t) && t.sandbox) return `${t.name}  ·  sandboxed in ${t.sandbox.image}  ·  ${t.sandbox.folder}`;
  const code = noSession(t) ? 0 : t.exit;
  return `${t.name}${statusText(t)}  ·  ${t.cwd}${t.server && t.lost ? "  ·  disconnected" : t.server && t.connecting ? "  ·  connecting" : ""}${isLocalTab(t) && t.killed ? "  ·  its shell was killed" : ""}` +
    (t.state === "failed" ? `  ·  failed${code ? ` with exit code ${code}` : ""}` : "");
}

// Under the button, as a dropdown would be.
function moreMenu(e: MouseEvent) {
  const r = handlerOf(e).getBoundingClientRect();
  if (moreHere(props.group)) newTabMenu(props.group, r.left, r.bottom + 4);
}
// More tabs than fit: the wheel goes along them, and the one you go to comes in
// sight.
const strip = ref<HTMLElement | null>(null);
const wheel = (e: WheelEvent) => { if (!e.deltaX && strip.value) strip.value.scrollLeft += e.deltaY; };
watch(() => props.tab?.id, () => strip.value?.querySelector(".tb.on")?.scrollIntoView({ block: "nearest", inline: "nearest" }), { flush: "post" });

const onPlusMenu = (e: MouseEvent) => moreHere(props.group) && newTabMenu(props.group, e.clientX, e.clientY);
</script>

<template>
  <nav ref="strip" class="tabbar" aria-label="Tabs in this group"
       :style="{ '--c': colorOf(group) }"
       @wheel.passive="wheel" @dragover="over" @dragleave="leave" @drop="drop($event)">
    <!-- Every tab in the strip belongs to one machine, so say which once here
         instead of badging each tab. -->
    <span v-if="group.device" class="devchip"
          :title="'These tabs run on ' + deviceName(group.device)">
      <Icon name="link" /><span>{{ deviceName(group.device) }}</span>
    </span>

    <!-- The middle button closes a tab, as it does in a browser. Its press is
         taken as well, or Chromium would scroll the strip from it. -->
    <div v-for="t in group.tabs" :key="t.id"
         class="tb" :class="{ on: t === tab }"
         :draggable="!t.device"
         @mousedown.middle.prevent.stop
         @auxclick.middle.prevent.stop="closeTab(t)"
         @contextmenu.prevent.stop="tabMenu(t, $event.clientX, $event.clientY)"
         @dragstart="dragStart($event, t)"
         @dragover.stop="over" @dragleave="leave" @drop.stop="drop($event, t)">
      <span v-if="helperOf(t)" class="linkmark" :title="`Works for ${helperOf(t)}`">↳</span>
      <!-- A run tab is there for one command, so it can be stopped and started
           from the strip. The icon is what a click does, is always present and
           never moves. Red means the last run failed. -->
      <!-- An agent tab shows which agent, while it is up. Stopping it is the
           agent's own business: Ctrl+C there clears what you typed. Once it
           has exited the mark becomes a way to start it again. -->
      <!-- The coloured circle is what the agent says it is doing (OSC 7501). -->
      <span v-if="markOf(t) || dotOf(t)" class="agentmark" :title="t.name + statusText(t)">
        <Icon v-if="markOf(t)" :name="`agent-${markOf(t)}`" />
        <span v-if="dotOf(t)" class="sdot" :class="[dotOf(t), { alone: !markOf(t) }]" />
      </span>
      <button v-else-if="isLocalTab(t) && t.run" class="runmark" :class="t.state" :title="runTitle(t)" :aria-label="runTitle(t)"
              @mousedown.prevent @click.stop="toggleRun(t)">
        <Icon :name="t.state === 'running' ? 'stop' : 'play'" />
      </button>
      <button class="tbopen" :aria-current="t === tab ? 'true' : undefined"
              :title="tip(t)"
              @click="$event.detail < 2 && select(t)"
              @dblclick="t.kind !== 'files' && t.kind !== 'table' && rename(t)">
        <!-- A shell cycles idle -> running -> done on every command, so an
             icon for any of them either spins, jitters the title, or reserves
             dead space before it. None of those earn their place. Only a
             failure gets a marker, which is the one you need to notice from
             another tab; the state is also in the line under the strip and on
             the group row. -->
        <!-- A files tab is not a shell, so it says so rather than borrowing a
             shell's state. -->
        <svg v-if="t.kind === 'files'" viewBox="0 0 16 16" class="fpicon dirish">
          <path d="M2 12.5v-9h4l1.5 2H14v7z" />
        </svg>
        <Icon v-else-if="t.kind === 'table'" name="table" />
        <Icon v-else-if="t.kind === 'docs'" name="table" />
        <Icon v-else-if="t.kind === 'query'" name="query" />
        <Icon v-else-if="t.kind === 'compare'" name="compare" />
        <Icon v-else-if="t.kind === 'role'" name="role" />
        <Icon v-else-if="t.server && t.connecting" name="running" class="srvicon spins" />
        <Icon v-else-if="t.server" name="server" class="srvicon" :class="{ lost: t.lost }" />
        <!-- Reopened from the last run and not started: shown as what it will
             be, dimmed, so the strip reads as the workspace you left. -->
        <Icon v-else-if="t.kind === 'asleep'" :name="sleepIcon(t)" class="sleepmark" />
        <StateIcon v-else-if="t.state === 'failed' && !(isLocalTab(t) && t.run)" :state="t.state" />
        <span class="cut"><span v-if="elsewhere(t)" class="dim">{{ elsewhere(t) }} / </span>{{ t.name }}</span>
        <span v-if="branchOf(t)" class="treemark" :title="`In its own worktree, on ${branchOf(t)}`"><Icon name="branch" />{{ branchOf(t) }}</span>
        <span v-if="unsavedIn([t]) || rightsIn([t]) || ruleOpen(t.id)" class="unsaved" title="Not saved">&bull;</span>
        <SandboxBadge v-if="isLocalTab(t) && t.sandbox" :sandbox="t.sandbox" />
      </button>
      <button class="icon x" :title="'Close ' + t.name" :aria-label="'Close ' + t.name"
              @click.stop="closeTab(t)">
        <Icon name="x" />
      </button>
    </div>

    <button v-if="group.device === undefined && isDatabaseGroup(group)" class="icon newtab" title="New query" aria-label="New query"
            @click.stop="openQuery(group)">
      <Icon name="plus" />
    </button>
    <template v-if="isShellGroup(group)">
    <button class="icon newtab" :title="'New tab in ' + group.name"
            :aria-label="'New tab in ' + group.name"
            @click.stop="newTab(group)" @contextmenu.prevent.stop="onPlusMenu">
      <Icon name="plus" />
    </button>
    <button v-if="moreHere(group)" class="icon newmore" title="Open an agent or a server"
            aria-label="New tab with an agent or a server" aria-haspopup="menu" @click.stop="moreMenu">
      <svg viewBox="0 0 16 16"><path d="M4.5 6.5L8 10l3.5-3.5" /></svg>
    </button>
    <!-- Finding commands means reading the project, which is not possible on
         another machine yet. Beside a server tab they would seem to be about
         the server, so they go while one is on screen. -->
    <button v-if="!group.device && !tab?.server" class="icon runbtn" title="Run something in this project (Ctrl+Shift+E)"
            aria-label="Run something in this project" @click.stop="openRun">
      <Icon name="play" />
    </button>
    <!-- Folders on a linked device are still not browsable. A server's are,
         over SFTP, so from a server tab this opens that server. -->
    <button v-if="!group.device" class="icon" :title="browseLabel" :aria-label="browseLabel"
            @click.stop="openFiles(group, '', tab?.server || null)">
      <Icon v-if="tab?.server" name="serverfiles" />
      <svg v-else viewBox="0 0 16 16"><path d="M2 12.5v-9h4l1.5 2H14v7z" /></svg>
    </button>
    </template>
  </nav>
</template>
