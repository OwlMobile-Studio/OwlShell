<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { state, ui, runTarget, recentKey } from "../../store.ts";
import { shortCwd } from "../../shared/util.ts";
import type { RunList, RunTarget } from "../../../../types/ipc.ts";

// { group, from }
const target = computed(() => ui.run);
const MAX_SHOWN = 100;

const info = ref<RunList | null>(null);
const q = ref("");
const pick = ref(0);
const error = ref("");
const busy = ref(false);
const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);

// What you ran last is what you most likely want again, so it leads. The rest
// keep the order main gave them: nearest to where you are first.
const ordered = computed(() => {
  const at = new Map(state.prefs.recentRuns.map((k, i) => [k, i]));
  const rank = (t: RunTarget) => at.get(recentKey(t)) ?? Infinity;
  return (info.value?.targets || [])
    .map(t => ({ ...t, rank: rank(t) }))
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank));
});
const found = computed(() => {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  return ordered.value.filter(t => {
    const hay = `${t.name} ${t.command} ${t.kind}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
});
const hits = computed(() => found.value.slice(0, MAX_SHOWN));

watch(target, async t => {
  if (!t) return;
  info.value = null; q.value = ""; pick.value = 0; error.value = "";
  busy.value = true;
  const r = await window.owl.run.list(t.group.id, { ...t.from });
  if (target.value !== t) return;          // closed, or reopened elsewhere
  busy.value = false;
  if (r.error !== undefined) { error.value = r.error; return; }
  info.value = r;
}, { immediate: true });
watch(target, async t => { if (t) { await nextTick(); field.value?.focus(); } }, { flush: "post" });
watch(q, () => { pick.value = 0; });

async function move(d: number) {
  pick.value = Math.max(0, Math.min(pick.value + d, hits.value.length - 1));
  await nextTick();
  list.value?.children[pick.value]?.scrollIntoView({ block: "nearest" });
}

function go(t: RunTarget) {
  const group = target.value?.group;
  close();
  if (group) runTarget(group, t);
}

function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
  if (e.key === "Enter") { e.preventDefault(); if (hits.value[pick.value]) go(hits.value[pick.value]); }
}

const close = () => { ui.run = null; };
</script>

<template>
  <BaseDialog id="rundlg" label="Run" :open="!!ui.run" @close="close">
    <div class="dhead">
      <h2>Run</h2>
      <span v-if="info" class="dim small cut">{{ shortCwd(info.root) }}</span>
    </div>
    <div class="dbody">
      <input class="field" ref="field" v-model="q" @keydown="onKey"
             placeholder="Name or command" aria-label="Name or command" autocomplete="off">
      <p v-if="error" class="brerr" role="alert">{{ error }}</p>
      <p v-if="busy" class="dim small" role="status">Looking&hellip;</p>
      <div class="hits" ref="list">
        <!-- The command is shown in full, because it is what will be typed. -->
        <button v-for="(t, i) in hits" :key="t.id" type="button" :class="{ pick: i === pick }"
                :title="t.detail" @click="go(t)">
          <span class="label">
            <span class="cut" style="display:block">{{ t.name }}
              <span v-if="t.rank !== Infinity" class="pill">recent</span></span>
            <span class="runcmd dim small">{{ t.command }}</span>
          </span>
          <span class="dim small">{{ t.kind }}</span>
        </button>
      </div>
      <p v-if="found.length > hits.length" class="dim small">
        First {{ hits.length }} of {{ found.length }}. Type to narrow it down.
      </p>
      <p v-if="info && !found.length" class="dim">
        {{ info.targets.length ? "Nothing matches." : "Found nothing to run here. Move to a project folder and try again." }}
      </p>
      <p v-if="info?.truncated" class="dim small">
        This folder is too big to read in full, so some commands may be missing.
      </p>
    </div>
  </BaseDialog>
</template>
