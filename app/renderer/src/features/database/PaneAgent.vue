<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../../shared/Icon.vue";
import PanelEdge from "../../shared/PanelEdge.vue";
import { state, databaseOf, quitAgent, setEdge } from "../../store.ts";
import * as Terminals from "../terminal/terminals.ts";
import { keyOf } from "../../shared/util.ts";
import { isSql } from "../../../../db/rules.ts";
import type { LocalGroup, LocalTab, AskTab } from "../../../../types/state.ts";

// The terminal of the agent beside a query. It lives as long as its session, so
// it is only lent to this, and put away when another tab is on screen.
const props = defineProps<{ group: LocalGroup; tab: AskTab; agent: LocalTab }>();
const host = ref<HTMLElement | null>(null);
const key = keyOf(props.agent);
const may = computed(() => databaseOf(props.group)?.agents === "run");
const what = computed(() => (isSql(databaseOf(props.group)?.engine || "postgres") ? ["SQL", "row"] : ["queries", "document"]));
const ran = computed(() => props.tab.agentRan || []);
const list = ref(false);
// Below the query instead of beside it, by the same rule as in database-agent.css.
const narrow = matchMedia("(max-width:1000px)");
const below = ref(narrow.matches);
const turned = () => { below.value = narrow.matches; };
const size = computed(() => ({ "--aw": state.prefs.agentWidth ? `${state.prefs.agentWidth}px` : undefined,
                               "--ah": state.prefs.agentHeight ? `${state.prefs.agentHeight}px` : undefined }));
let watchSize: ResizeObserver | undefined;
onMounted(() => {
  narrow.addEventListener("change", turned);
  if (!host.value) return;
  Terminals.place(key, host.value);
  watchSize = new ResizeObserver(() => Terminals.refit(key));
  watchSize.observe(host.value);
});
onBeforeUnmount(() => { narrow.removeEventListener("change", turned); watchSize?.disconnect(); Terminals.unplace(key); });
</script>

<template>
  <section class="paneagent" :aria-label="agent.name" :style="size">
    <PanelEdge v-if="below" key="below" side="top" label="Height of the agent" :size="state.prefs.agentHeight" :least="140" :room="160" @size="(px, done) => setEdge('agentHeight', px, done)" />
    <PanelEdge v-else key="beside" side="left" label="Width of the agent" :size="state.prefs.agentWidth" :least="260" :room="280" @size="(px, done) => setEdge('agentWidth', px, done)" />
    <div class="dbtools">
      <Icon v-if="agent.run?.agent" :name="`agent-${agent.run.agent}`" />
      <b class="cut grow1">{{ agent.name }}</b>
      <button v-if="ran.length" class="plain small" :aria-expanded="list" title="The queries it ran, which could only read" @click="list = !list">Ran {{ ran.length }}</button>
      <span class="pill" :class="{ on: may }" :title="`${may ? `It can run read-only ${what[0]}` : `It writes ${what[0]} and runs nothing`}. Change this in the group's settings.`">{{ may ? `read-only ${what[0]}` : "only writes" }}</span>
      <button class="icon" title="End the agent" aria-label="End the agent" @click="quitAgent(tab)"><Icon name="x" /></button>
    </div>
    <ol v-if="list && ran.length" class="agentran">
      <li v-for="(r, i) in ran" :key="i"><pre>{{ r.sql }}</pre>
        <span class="small" :class="r.error === undefined ? 'dim' : 'bad'">{{ r.error === undefined ? `${r.rows} ${what[1]}${r.rows === 1 ? "" : "s"}  \u00b7  ${r.ms} ms` : r.error }}</span></li>
    </ol>
    <div ref="host" class="agenthost" />
  </section>
</template>
