<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from "vue";
import Icon from "../../shared/Icon.vue";
import { ui, recentTabs, openRecent, sleepWhat } from "../../store.ts";
import { canResume } from "../terminal/store/talk.ts";
import { ago } from "../../shared/util.ts";
import type { ClosedTab, Run } from "../../../../types/settings.ts";
import type { LocalGroup } from "../../../../types/state.ts";

// The tabs last closed in a group, on the page it shows when it has none.
const props = defineProps<{ group: LocalGroup }>();

const now = ref(Date.now());
const tick = setInterval(() => { now.value = Date.now(); }, 30000);
onBeforeUnmount(() => clearInterval(tick));

const last = (p: string | null) => String(p || "").split(/[\\/]/).filter(Boolean).pop();
const ICONS: Record<string, string> = { shell: "idle", server: "server", run: "play" };

// The conversations that agents can go on with, by their IDs.
const there = ref(new Set<string>());
const keyOf = (r: Run): string => r.talk?.id ?? "choose";
watch(() => recentTabs(props.group), async list => {
  const ids = await Promise.all(list.map(async s => (s.kind === "agent" && await canResume(s.run) ? keyOf(s.run) : null)));
  there.value = new Set(ids.filter(id => !!id) as string[]);
}, { immediate: true });
const resumes = (s: ClosedTab): boolean => s.kind === "agent" && !!s.run.talk && there.value.has(keyOf(s.run));
const verb = (s: ClosedTab): string => (s.kind === "agent" && s.run.talk?.id === null ? "Choose\u2026" : "Resume");

function menu(e: MouseEvent, s: ClosedTab): void {
  if (!resumes(s)) return;
  ui.menu = { x: e.clientX, y: e.clientY, items: [
    { label: verb(s), action: () => openRecent(props.group, s) },
    { label: "Start new", action: () => openRecent(props.group, s, true) },
  ] };
}

const cards = computed(() => recentTabs(props.group).map(s => ({
  s,
  icon: s.kind === "agent" ? `agent-${s.run.agent}` : ICONS[s.kind],
  // An unnamed shell is told from the next one by its folder.
  name: s.name || (s.kind === "shell" && last(s.cwd)) || "shell",
  what: s.kind === "shell" ? s.cwd || "~"
    : s.kind === "files" ? s.rel || props.group.cwd || "~"
    : (resumes(s) ? `${verb(s)}  \u00b7  ` : "") + sleepWhat({ sleep: s }),
  when: ago(s.closed, now.value),
})));
</script>

<template>
  <section v-if="cards.length" id="recent" aria-labelledby="recenthead">
    <h2 id="recenthead">Recently closed</h2>
    <div class="rcards">
      <button v-for="(c, i) in cards" :key="i" class="rcard" :title="`${c.name}  ·  ${c.what}`"
              @click="openRecent(group, c.s)" @contextmenu.prevent.stop="menu($event, c.s)">
        <svg v-if="c.s.kind === 'files'" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 12.5v-9h4l1.5 2H14v7z" />
        </svg>
        <Icon v-else :name="c.icon" />
        <span class="rname cut">{{ c.name }}</span>
        <span class="rwhat cut">{{ c.what }}</span>
        <span class="rwhen">{{ c.when }}</span>
      </button>
    </div>
  </section>
</template>
