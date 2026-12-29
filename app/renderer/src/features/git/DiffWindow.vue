<script setup lang="ts">
import { ref, computed, onMounted, nextTick, watch } from "vue";
import DiffView from "./DiffView.vue";
import { applyLook } from "../settings/look.ts";
import type { DiffPayload } from "../../../../types/ipc.ts";

// Everything this window needs is handed to it when it opens: which group,
// which revision, and the files that revision touched.
const job = ref<DiffPayload | null>(null);
const at = ref(0);               // which file of them we are reading
const text = ref("");
const error = ref("");
const busy = ref(true);
const side = ref(true);
const body = ref<HTMLElement | null>(null);
const view = ref<InstanceType<typeof DiffView> | null>(null);
const here = ref(0);             // which difference we jumped to last

const file = computed(() => job.value?.files?.[at.value] || null);
const count = computed(() => job.value?.files?.length || 0);
const differences = computed(() => view.value?.differences ?? 0);

async function loadFile() {
  const j = job.value, f = file.value;
  if (!j || !f) return;
  busy.value = true; error.value = ""; here.value = 0;
  const r = j.hash
    ? await window.owl.git.show(j.group, j.hash, f.path)
    : await window.owl.git.diff(j.group, f.path, { untracked: f.code === "U" });
  busy.value = false;
  if (r.error !== undefined) { error.value = r.error; text.value = ""; return; }
  text.value = r.text || "";
  window.owl.diff.title(`${f.path} — ${j.label}`);
  await nextTick();
  if (body.value) body.value.scrollTop = 0;
}

onMounted(async () => {
  const j = await window.owl.diff.payload();
  if (!j || "error" in j) { error.value = "Nothing to show."; busy.value = false; return; }
  job.value = j;
  at.value = j.index || 0;
  side.value = j.diffSplit !== false;
  applyLook(j);
  await loadFile();
});

watch(at, loadFile);

const step = (d: number) => { const n = at.value + d; if (n >= 0 && n < count.value) at.value = n; };

// Stepping through the changes themselves, which is the point of opening this
// rather than reading the whole file.
function jump(d: number) {
  const marks = [...(body.value?.querySelectorAll("[data-block]") || [])];
  if (!marks.length) return;
  let n = here.value + d;
  if (n < 0) n = marks.length - 1;
  if (n >= marks.length) n = 0;
  here.value = n;
  marks[n].scrollIntoView({ block: "center", behavior: "smooth" });
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") return window.owl.diff.close();
  if (e.key === "F7" || (e.key === "ArrowDown" && e.altKey)) { e.preventDefault(); jump(1); }
  if ((e.shiftKey && e.key === "F7") || (e.key === "ArrowUp" && e.altKey)) { e.preventDefault(); jump(-1); }
  if (e.key === "ArrowRight" && e.altKey) { e.preventDefault(); step(1); }
  if (e.key === "ArrowLeft" && e.altKey) { e.preventDefault(); step(-1); }
}

const setSide = (on: boolean) => { side.value = on; window.owl.settings.set({ diffSplit: on }); };
</script>

<template>
  <div id="diffwin" @keydown="onKey" tabindex="-1">
    <header class="dwbar">
      <button class="icon" title="Previous difference (Shift+F7)" aria-label="Previous difference"
              :disabled="!differences" @click="jump(-1)">
        <svg viewBox="0 0 16 16"><path d="M8 13V3M4 7l4-4 4 4" /></svg>
      </button>
      <button class="icon" title="Next difference (F7)" aria-label="Next difference"
              :disabled="!differences" @click="jump(1)">
        <svg viewBox="0 0 16 16"><path d="M8 3v10M4 9l4 4 4-4" /></svg>
      </button>

      <span class="dwsep" />

      <button class="icon" title="Previous file (Alt+Left)" aria-label="Previous file"
              :disabled="at === 0" @click="step(-1)">
        <svg viewBox="0 0 16 16"><path d="M10 3L5 8l5 5" /></svg>
      </button>
      <span class="dwcount">{{ at + 1 }}/{{ count }} file{{ count === 1 ? "" : "s" }}</span>
      <button class="icon" title="Next file (Alt+Right)" aria-label="Next file"
              :disabled="at >= count - 1" @click="step(1)">
        <svg viewBox="0 0 16 16"><path d="M6 3l5 5-5 5" /></svg>
      </button>

      <span class="dwpath cut" :title="file?.path">{{ file?.path }}</span>
      <span class="grow1" />

      <span class="dim small">{{ differences }} difference{{ differences === 1 ? "" : "s" }}</span>
      <div class="segmented" role="group" aria-label="How to show the diff">
        <button class="seg" :class="{ on: side }" :aria-pressed="side" @click="setSide(true)">Side by side</button>
        <button class="seg" :class="{ on: !side }" :aria-pressed="!side" @click="setSide(false)">Unified</button>
      </div>
    </header>

    <div class="dwrevs" v-if="job">
      <span class="cut">{{ job.hash ? job.leftLabel : "Last commit" }}</span>
      <span class="cut">{{ job.hash ? job.rightLabel : "Working tree" }}</span>
    </div>

    <div class="dwbody" ref="body">
      <p v-if="error" class="msg">{{ error }}</p>
      <p v-else-if="busy" class="msg dim">Loading&hellip;</p>
      <DiffView v-else ref="view" :text="text" :side="side" />
    </div>
  </div>
</template>
