<script setup lang="ts">
import { ref, watch, computed } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import DiffView from "./DiffView.vue";
import { ui, state, savePrefs } from "../../store.ts";
import type { Commit } from "../../../../types/ipc.ts";

// What the explorer asked about: { group, rel, name }
const target = computed(() => ui.git);

const commits = ref<Commit[]>([]);
const picked = ref<Commit | null>(null);        // null = the uncommitted changes
const text = ref("");
const error = ref("");
const busy = ref(false);
const dirty = ref(false);

async function load() {
  const t = target.value;
  if (!t) return;
  busy.value = true; error.value = ""; text.value = ""; commits.value = []; picked.value = null;

  const [d, l] = await Promise.all([
    window.owl.git.diff(t.group, t.rel),
    window.owl.git.log(t.group, t.rel),
  ]);
  busy.value = false;
  if (d.error !== undefined) { error.value = d.error; return; }
  commits.value = l.error === undefined ? l.commits : [];
  dirty.value = !!d.text.trim();
  text.value = dirty.value ? d.text : "";
  if (!dirty.value && commits.value.length) pick(commits.value[0]);
}

async function pick(c: Commit | null) {
  const t = target.value;
  if (!t) return;
  picked.value = c;
  busy.value = true;
  const r = c ? await window.owl.git.show(t.group, c.hash, t.rel)
              : await window.owl.git.diff(t.group, t.rel);
  busy.value = false;
  if (r.error !== undefined) { error.value = r.error; text.value = ""; return; }
  error.value = "";
  text.value = r.text || "";
}

// Irreversible: git keeps no copy of what is discarded, so the question says
// so rather than asking whether you are sure.
async function revert() {
  const t = target.value;
  if (!t) return;
  const ok = confirm(
    `Discard your changes to ${t.name} and go back to the last commit?\n\n` +
    `Those changes are not stored anywhere else, so they cannot be brought back.`);
  if (!ok) return;
  const r = await window.owl.git.revert(t.group, t.rel);
  if (r.error !== undefined) { error.value = r.error; return; }
  ui.gitChanged = (ui.gitChanged || 0) + 1;   // the explorer re-reads status
  load();
}

watch(target, t => { if (t) load(); }, { immediate: true });

const splitView = computed(() => state.prefs.diffSplit !== false);
const setSplit = (on: boolean) => savePrefs({ diffSplit: on });

const close = () => { ui.git = null; };
</script>

<template>
  <BaseDialog id="gitdlg" label="File history" :open="!!ui.git" @close="close">
    <form method="dialog" @submit.prevent>
      <div class="dhead">
        <h2 class="cut">{{ target?.name }}</h2>
        <span v-if="target?.branch" class="pill">{{ target.branch }}</span>
        <span class="grow1" />
        <div class="segmented" role="group" aria-label="How to show the diff">
          <button type="button" class="seg" :class="{ on: splitView }"
                  :aria-pressed="splitView" @click="setSplit(true)">Side by side</button>
          <button type="button" class="seg" :class="{ on: !splitView }"
                  :aria-pressed="!splitView" @click="setSplit(false)">Unified</button>
        </div>
      </div>

      <div class="dbody gitbody">
        <div class="gitside">
          <button type="button" class="gitc" :class="{ on: picked === null }"
                  :disabled="!dirty" @click="pick(null)">
            <span class="cut">{{ dirty ? "Your changes" : "No changes" }}</span>
            <span class="dim small">not committed</span>
          </button>
          <button v-for="c in commits" :key="c.hash" type="button" class="gitc"
                  :class="{ on: picked?.hash === c.hash }" @click="pick(c)">
            <span class="cut">{{ c.subject }}</span>
            <span class="dim small">{{ c.short }} · {{ c.who }} · {{ c.when }}</span>
          </button>
          <p v-if="!commits.length && !busy" class="dim small pad">No history for this file.</p>
        </div>

        <div class="gitmain">
          <p v-if="error" class="msg">{{ error }}</p>
          <p v-else-if="busy" class="msg dim">Loading&hellip;</p>
          <p v-else-if="!text.trim()" class="msg dim">Nothing to show.</p>
          <DiffView v-else :text="text" :side="splitView" />
        </div>
      </div>

      <div class="acts">
        <button type="button" v-if="dirty" class="danger" @click="revert">Discard my changes</button>
        <span class="grow1" />
        <button type="button" class="solid" @click="close">Close</button>
      </div>
    </form>
  </BaseDialog>
</template>
