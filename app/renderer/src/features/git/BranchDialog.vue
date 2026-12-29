<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { ui } from "../../store.ts";
import type { Branch, Branches } from "../../../../types/ipc.ts";

// { group, nested }
const target = computed(() => ui.branches);

// A repository can have thousands of remote branches. Typing narrows them
// down; drawing them all does not help anyone.
const MAX_SHOWN = 100;

const info = ref<Branches | null>(null);
const q = ref("");
const pick = ref(0);
const error = ref("");
const busy = ref("");            // what is happening, or nothing
const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);

const found = computed(() => {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  return (info.value?.branches || [])
    .filter(b => words.every(w => b.name.toLowerCase().includes(w)));
});
const hits = computed(() => found.value.slice(0, MAX_SHOWN));

watch(target, async t => {
  if (!t) return;
  info.value = null; q.value = ""; pick.value = 0; error.value = "";
  busy.value = "Loading\u2026";
  const r = await window.owl.git.branches(t.group);
  if (target.value !== t) return;          // closed, or reopened elsewhere
  busy.value = "";
  if (r.error !== undefined) { error.value = r.error; return; }
  info.value = r;
  await nextTick();
  field.value?.focus();
}, { immediate: true });
watch(q, () => { pick.value = 0; });

async function move(d: number) {
  pick.value = Math.max(0, Math.min(pick.value + d, hits.value.length - 1));
  await nextTick();
  list.value?.children[pick.value]?.scrollIntoView({ block: "nearest" });
}

async function go(b: Branch) {
  const t = target.value;
  if (!t || busy.value) return;
  if (b.current) return close();
  error.value = "";
  busy.value = `Switching to ${b.name}\u2026`;
  const r = await window.owl.git.switchBranch(t.group, b.ref);
  busy.value = "";
  // Re-read even after a failure: the explorer should show what is there now.
  ui.gitChanged = (ui.gitChanged || 0) + 1;
  if (target.value !== t) return;
  if (r.error !== undefined) { error.value = r.error; return; }
  close();
}

function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
  if (e.key === "Enter") { e.preventDefault(); if (hits.value[pick.value]) go(hits.value[pick.value]); }
}

const about = (b: Branch) => [
  b.current ? "current" : "",
  b.remote ? `from ${b.remote}, makes a local copy` : "",
  b.elsewhere ? "open in another worktree" : "",
  b.when, b.subject,
].filter(Boolean).join("  \u00b7  ");

const close = () => { ui.branches = null; };
</script>

<template>
  <BaseDialog id="branchdlg" label="Switch branch" :open="!!ui.branches" @close="close">
    <div class="dhead"><h2>Switch branch</h2></div>
    <div class="dbody">
      <p v-if="target?.nested" class="dim small">
        This folder is inside a larger repository. Switching changes all of it.
      </p>
      <p v-if="info?.detached" class="dim small">
        Not on a branch now, but at commit {{ info.head }}. Note it down if it has work no branch holds.
      </p>
      <input class="field" ref="field" v-model="q" @keydown="onKey"
             placeholder="Branch name" aria-label="Branch name" autocomplete="off">
      <p v-if="error" class="brerr" role="alert">{{ error }}</p>
      <p v-if="busy" class="dim small" role="status">{{ busy }}</p>
      <div class="hits" ref="list">
        <button v-for="(b, i) in hits" :key="b.ref" type="button" :class="{ pick: i === pick }"
                :disabled="!!busy" @click="go(b)">
          <span class="label">
            <span class="cut" style="display:block">{{ b.name }}</span>
            <span class="cut dim small" style="display:block">{{ about(b) }}</span>
          </span>
        </button>
      </div>
      <p v-if="found.length > hits.length" class="dim small">
        First {{ hits.length }} of {{ found.length }}. Type to narrow it down.
      </p>
      <p v-if="info && !found.length" class="dim">
        {{ info.branches.length ? "No branches match." : "No branches here yet." }}
      </p>
    </div>
  </BaseDialog>
</template>
