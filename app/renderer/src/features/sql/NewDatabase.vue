<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { sqlOf, fullName, showDatabase, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import type { DatabasePlan } from "../../../../types/db.ts";

// A new database on the server of a group. Its SQL is shown first.
const m = computed(() => ui.making), name = ref(""), plan = ref<DatabasePlan | null>(null), bad = ref<{ error: string; detail?: string } | null>(null), busy = ref(false), asking = ref(false);
let turn = 0;
watch(m, () => { name.value = ""; plan.value = bad.value = null; busy.value = asking.value = false; turn++; });
watch(name, async n => {
  const g = m.value?.group, mine = ++turn;
  bad.value = null;
  if (!g || !n.trim()) { plan.value = null; asking.value = false; return; }
  asking.value = true;
  const r = await window.owl.databases.newPlan(g.id, n);
  if (mine !== turn) return;
  asking.value = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { plan.value = null; bad.value = r; } else plan.value = r;
});
const pg = computed(() => sqlOf(m.value?.group)?.engine === "postgres");
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines([`${plan.value?.sql};`], pg.value ? "pgsql" : "sql").join("\n"));
const close = () => { if (!busy.value) ui.making = null; };
async function run() {
  const x = m.value;
  if (!x || !plan.value?.sql || asking.value || busy.value) return;
  busy.value = true;
  const r = await window.owl.databases.create(x.group.id, name.value);
  busy.value = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { bad.value = r; return; }
  x.done?.(r.name);
  showDatabase(x.group, r.name);
  if (ui.making === x) ui.making = null;
}
</script>

<template>
  <BaseDialog id="newdb" keep label="New database" :open="!!m" @close="close">
    <form v-if="m" method="dialog" @submit.prevent="run">
      <div class="dhead"><h2>New database in &ldquo;{{ fullName(m.group) }}&rdquo;</h2></div>
      <div class="dbody">
        <label class="fl">Name<input class="field" v-model="name" autofocus autocomplete="off" spellcheck="false" :disabled="busy"></label>
        <p class="dim small saysum">SQL that will run on <b>{{ sqlOf(m.group)?.host }}</b></p>
        <pre v-if="plan?.sql" class="savesql" v-html="coloured"></pre>
        <pre v-else class="savesql dim">{{ plan?.no || (asking ? "\u2026" : "Give it a name.") }}</pre>
        <div v-if="bad" class="dbbad shapesay" role="alert">{{ bad.error }}<pre v-if="bad.detail">{{ bad.detail }}</pre></div>
        <div class="acts"><button type="button" class="plain" :disabled="busy" @click="close">Cancel</button><button class="solid" :disabled="!plan?.sql || asking || busy">{{ busy ? "Creating\u2026" : "Create database" }}</button></div>
      </div>
    </form>
  </BaseDialog>
</template>
