<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import StateIcon from "../../shared/StateIcon.vue";
import { state, ui, allTabs, groupOf, deviceName, placeName, groupsHere, switchSpace, select, selectGroup, moreHere, recentServers, openServer, openCollection, openTable } from "../../store.ts";
import { address } from "../../shared/util.ts";
import { tabCount } from "./workspace.ts";
import { isHidden } from "./groups.ts";
import { thingInfo, thingsIn, whereOf, type Thing } from "./searchhits.ts";
import type { SessionState, ShownServer } from "../../../../types/ipc.ts";
import type { LocalGroup, Space, Tab } from "../../../../types/state.ts";

const q = ref("");
const pick = ref(0);
const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);

// One row, for one of the five.
interface Hit {
  id: string;
  name: string;
  info: string;
  tab?: Tab;
  state?: SessionState;             // the tab's
  group?: LocalGroup;
  space?: Space;
  server?: ShownServer;
  thing?: Thing;                    // a table or a collection
}

const hits = computed((): Hit[] => {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  const tabs = allTabs.value
    .map(t => {
      const g = groupOf(t);
      const where = g?.device ? `${deviceName(g.device)}  ·  ` : "";
      return { id: t.id, tab: t, state: t.state, name: t.name, info: `${where}${[placeName(g), whereOf(t)].filter(Boolean).join("  ·  ")}` };
    });
  // After the tabs: going back to one that is open is the likelier wish.
  const servers = moreHere(state.currentGroup)
    ? recentServers().map(s => ({ id: `S${s.id}`, server: s, name: s.name, info: `Connect to ${address(s)}` })) : [];
  // Its tabs are not open yet, so the group stands in for them.
  const groups = state.groups.filter((g): g is LocalGroup => g.device === undefined && !!g.waiting).map(g => {
    const n = tabCount(g);
    return { id: `G${g.id}`, group: g, name: placeName(g),
             info: `${isHidden(state.groups, g) ? "Hidden group" : "Group"}  ·  ${n} tab${n > 1 ? "s" : ""} not open yet` };
  });
  const spaces = state.spaces.filter(s => s.id !== state.space).map(s => {
    const n = groupsHere(s.id).length;
    return { id: `W${s.id}`, space: s, name: s.name, info: `Workspace  \u00b7  ${n} group${n === 1 ? "" : "s"}` };
  });
  const all: Hit[] = [...tabs, ...groups, ...spaces, ...servers];
  const things = thingsIn(groupsHere(), state.currentGroup, ui, words, placeName).map((t, i) => ({ id: `O${i}`, thing: t, name: t.name, info: thingInfo(t, placeName(t.group)) }));
  return [...all.filter(h => words.every(w => (h.name + " " + h.info).toLowerCase().includes(w))), ...things];
});

watch(() => ui.search, async on => {
  if (!on) return;
  q.value = ""; pick.value = 0;
  await nextTick();
  field.value?.focus();
});
watch(q, () => { pick.value = 0; });
watch(hits, h => { pick.value = Math.max(0, Math.min(pick.value, h.length - 1)); });

async function move(d: number) {
  pick.value = Math.max(0, Math.min(pick.value + d, hits.value.length - 1));
  await nextTick();
  list.value?.children[pick.value]?.scrollIntoView({ block: "nearest" });
}
function go(h: Hit) {
  const here = state.currentGroup;
  ui.search = false;
  if (h.server) { if (moreHere(here)) openServer(here, h.server); }
  else if (h.space) switchSpace(h.space);
  else if (h.group) selectGroup(h.group);
  else if (h.thing) { const t = h.thing; if (t.schema === null) openCollection(t.group, t.database, t.name); else openTable(t.group, t.database, t.schema, t.name); }
  else if (h.tab) select(h.tab);
}
function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
  if (e.key === "Enter" && hits.value[pick.value]) { e.preventDefault(); go(hits.value[pick.value]); }
}
</script>

<template>
  <BaseDialog id="search" label="Find a tab, table or server" :open="ui.search" @close="ui.search = false">
    <div class="dbody" style="padding-top:16px">
      <input class="field" ref="field" v-model="q" @keydown="onKey"
             placeholder="Tab, group, table, folder or server" autocomplete="off">
      <div id="hits" ref="list">
        <button v-for="(h, i) in hits" :key="h.id" :class="{ pick: i === pick }" @click="go(h)">
          <Icon v-if="h.server" name="server" class="srvicon" />
          <Icon v-else-if="h.space" name="layers" class="srvicon" />
          <Icon v-else-if="h.group" name="list" class="srvicon" />
          <Icon v-else-if="h.thing" :name="h.thing.kind === 'view' ? 'view' : h.thing.kind === 'timeseries' ? 'timeseries' : 'table'" class="srvicon" />
          <StateIcon v-else-if="h.state" :state="h.state" />
          <span class="label">
            <span class="cut" style="display:block">{{ h.name }}</span>
            <span class="cut dim small" style="display:block">{{ h.info }}</span>
          </span>
        </button>
        <p v-if="!hits.length" class="dim">Nothing matches. Try part of a folder or group name.</p>
      </div>
    </div>
  </BaseDialog>
</template>
