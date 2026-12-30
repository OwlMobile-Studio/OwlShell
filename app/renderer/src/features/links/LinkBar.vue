<script setup lang="ts">
import { computed, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { isLocalTab } from "../../shared/util.ts";
import { allTabs, select } from "../../store.ts";
import * as Terminals from "../terminal/terminals.ts";
import { heldBy, mail, pauseHelper, stopHelpers, unlink } from "./store/links.ts";
import { MAX_ROUNDS } from "./mail.ts";
import type { Link } from "./mail.ts";
import type { LocalTab, Tab } from "../../../../types/state.ts";

// Under the strip, in the two kinds of tab this is about: the ones that work for
// Claude, in Claude's tab, and who it works for, in one of those.
const props = defineProps<{ tab: Tab | null }>();
const me = computed(() => (isLocalTab(props.tab) ? props.tab : null));
const find = (id: string): LocalTab | null => { const t = allTabs.value.find(x => x.id === id); return isLocalTab(t) ? t : null; };

const link = computed(() => (me.value ? mail.link(me.value.id) : null));
const boss = computed(() => (link.value ? find(link.value.boss) : null));
const self = computed(() => (me.value ? mail.boss(me.value.id) : null));
const helpers = computed(() => (me.value ? mail.of(me.value.id) : []).flatMap(l => { const t = find(l.helper); return t ? [{ l, t }] : []; }));

function says(l: Link, t: LocalTab): string {
  const s = t.status?.state;
  const now = !t.up ? "ended" : s === "blocked" ? "waiting on you" : l.paused ? "paused" : l.now ? `message ${l.now.n}` : s === "working" ? "busy with you" : !s ? "starting" : l.queue.length ? "next one" : l.last ? "done" : "free";
  return l.queue.length ? `${now}, ${l.queue.length} waiting` : now;
}
const dot = (l: Link, t: LocalTab) => (t.status?.state === "blocked" || l.why ? "blocked" : t.status?.state ?? "idle");
const working = computed(() => helpers.value.some(({ l }) => l.now || l.queue.length));
const on = computed(() => !!(link.value && boss.value) || helpers.value.length > 0);
watch(on, () => Terminals.refit(), { flush: "post" });
</script>

<template>
  <!-- mousedown is held back so the terminal keeps the keyboard. -->
  <div v-if="link && boss && me" class="linkbar" role="status" @mousedown.prevent>
    <Icon name="link" class="lbicon" />
    <span class="cut">Works for <button class="lbname" @click="select(boss)">{{ boss.name }}</button></span>
    <span class="dim small cut">{{ says(link, me) }}{{ link.why ? `: ${link.why}` : "" }}</span>
    <span v-if="heldBy(me)" class="dim small cut">A message waits until you send or clear what you typed.</span>
    <span class="grow1" />
    <button class="runact lbact" :title="link.paused ? 'Give it what waits' : 'Finish this one, and give it nothing more for now'"
            @click="pauseHelper(me, !link.paused)">
      <Icon :name="link.paused ? 'play' : 'stop'" /><span>{{ link.paused ? "Go on" : "Pause" }}</span>
    </button>
    <button class="runact lbact" title="The tab stays open, and is only yours again" @click="unlink(me)"><Icon name="x" /><span>Unlink</span></button>
  </div>
  <div v-else-if="helpers.length && me" class="linkbar" role="status" @mousedown.prevent>
    <Icon name="link" class="lbicon" />
    <span class="lbhelpers">
      <button v-for="{ l, t } in helpers" :key="t.id" class="lbhelper" :title="`Go to ${t.name}`" @click="select(t)">
        <span class="sdot alone" :class="dot(l, t)" /><span class="cut">{{ t.name }}</span><span class="dim small cut">{{ says(l, t) }}</span>
      </button>
    </span>
    <span v-if="heldBy(me)" class="dim small cut">A reply waits until you send or clear what you typed.</span>
    <span v-else-if="self?.stopped" class="dim small cut">Stopped. Goes on when you say something here.</span>
    <span v-else-if="self && self.rounds >= MAX_ROUNDS" class="dim small cut">Went on {{ MAX_ROUNDS }} times without you. Say something here to go on.</span>
    <button v-if="working" class="runact" title="Interrupts them, and drops what waits" @click="stopHelpers(me)"><Icon name="stop" /><span>Stop all</span></button>
  </div>
</template>
