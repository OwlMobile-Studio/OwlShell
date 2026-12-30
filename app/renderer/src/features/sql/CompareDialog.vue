<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import TargetFields from "../database/TargetFields.vue";
import { connectDatabase, databaseOf, nameAt, openCompare, ui, whyNoRows } from "../../store.ts";
import { usePick } from "../database/target.ts";
import type { CompareWhat } from "../../../../types/state.ts";

// What to compare a table, or a whole schema, with. It can be of another group.
const s = computed(() => ui.comparing), p = usePick(() => s.value), table = ref("");
const choices = computed(() => p.objects.filter(o => o.kind !== "sequence" && !(p.itself && o.name === s.value?.table)).map(o => o.name));
watch(choices, all => { table.value = s.value?.table && all.includes(s.value.table) ? s.value.table : all[0] || ""; });
// It starts with what was chosen last, for as long as OwlShell is open.
const KINDS: [CompareWhat, string][] = [["structure", "Structure"], ["rows", "Rows"], ["both", "Both"]];
const last = ref<CompareWhat>("structure"), noRows = computed(() => {
  if (!s.value || !p.at || (s.value.table && !table.value)) return "";
  if (s.value.table && (s.value.view || p.objects.find(o => o.name === table.value)?.kind === "view")) return "Rows are matched by a primary key, which a view does not have.";
  return whyNoRows(from.value!, p.at);
});
const docs = computed(() => databaseOf(s.value?.group)?.engine === "mongodb");
const what = computed(() => (docs.value || noRows.value ? "structure" : last.value));
const about = computed(() => {
  if (!s.value?.table) return "Reads all rows of every table on both sides, one table after another, and counts those that differ. Big tables take a while.";
  const n = [["source", s.value?.rows], ["destination", p.objects.find(o => o.name === table.value)?.rows]].flatMap(([k, x]) => (typeof x === "number" ? [`about ${x.toLocaleString("en")} in the ${k}`] : []));
  return `Reads all rows of both tables${n.length ? `, ${n.join(" and ")}` : ""}.`;
});
const can = computed(() => !!p.at && (s.value?.table ? !!table.value : !p.itself));
const from = computed(() => (s.value ? { group: s.value.group.id, database: s.value.database, schema: s.value.schema } : null));

const why = computed(() => {
  if (!s.value || p.since === null || p.busy || p.error) return "";
  if (!p.database) return "No database is chosen for that group yet.";
  if (!s.value.table) return p.itself ? "That is the same schema. Choose another one." : "";
  return table.value ? "" : "There is no other table in that schema.";
});
const close = () => { ui.comparing = null; };
function go() {
  const x = s.value, at = p.at, mine = from.value;       // all of it goes with closing
  if (!x || !at || !mine || !can.value) return;
  const kind = what.value;
  close();
  openCompare(x.group, mine, at, x.table ? { here: x.table, there: table.value } : null, kind);
}
</script>

<template>
  <BaseDialog id="comparewith" keep label="Compare with" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="go">
      <div class="dhead"><h2>Compare {{ s.table || (s.schema === "public" ? s.database : s.schema) }} with</h2></div>
      <div class="dbody">
        <p class="dim saysum">{{ s.table ? "Compares how two tables or views are made, or the rows of two tables." : "Compares how all tables and views are made, or the rows of all tables. They are matched by their names." }} Nothing is changed.</p>
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ nameAt(from!, s.table) }}</b></dd><dt class="dim">Destination</dt><dd><b v-if="p.at" class="mono">{{ nameAt(p.at, s.table ? table : null) }}</b></dd></dl>
        <TargetFields :pick="p"><label v-if="s.table" class="fl wide">Table or view<select class="field" v-model="table"><option v-for="x in choices" :key="x">{{ x }}</option></select></label></TargetFields>
        <template v-if="p.at && !docs && (s.table || !p.itself)">
          <span class="fl">What to compare</span>
          <div class="segmented" role="group" aria-label="What to compare"><button v-for="[k, l] in KINDS" :key="k" type="button" class="seg" :class="{ on: what === k }" :aria-pressed="what === k" :disabled="k !== 'structure' && !!noRows" @click="last = k">{{ l }}</button></div>
          <p v-if="noRows || what !== 'structure'" class="dim small saysum" role="status">{{ noRows || about }}</p>
        </template>
        <p v-if="why" class="dim small saysum" role="status">{{ why }}</p>
        <div class="acts">
          <button type="button" class="plain" @click="close">Cancel</button>
          <button v-if="p.since === null && p.other" type="button" class="solid withicon" :disabled="p.link?.busy" @click="connectDatabase(p.other)"><Icon :name="p.link?.busy ? 'running' : 'plug'" :class="{ spins: p.link?.busy }" />{{ p.link?.busy ? "Connecting\u2026" : "Connect" }}</button>
          <button v-else class="solid" :disabled="!can">Compare</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
