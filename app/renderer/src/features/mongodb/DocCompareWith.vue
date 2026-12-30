<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import TargetFields from "../database/TargetFields.vue";
import { connectDatabase, nameAt, openCompare, ui } from "../../store.ts";
import { usePick } from "../database/target.ts";

// What to compare a collection, or a whole database of MongoDB, with. It can be of another
// group. The counterpart of CompareDialog.
const s = computed(() => ui.docComparing), p = usePick(() => (s.value ? { group: s.value.group, database: s.value.database, schema: s.value.database } : null), { docs: true }), name = ref("");
const choices = computed(() => p.collections.filter(o => !(p.itself && o.name === s.value?.collection)).map(o => o.name));
watch(choices, all => { const c = s.value?.collection; name.value = c && all.includes(c) ? c : all[0] || ""; });
const can = computed(() => !!p.at && (s.value?.collection ? !!name.value : !p.itself));
const from = computed(() => (s.value ? { group: s.value.group.id, database: s.value.database, schema: s.value.database } : null));
const why = computed(() => {
  if (!s.value || p.since === null || p.busy || p.error) return "";
  if (!p.database) return "No database is chosen for that group yet.";
  if (!s.value.collection) return p.itself ? "That is the same database. Choose another one." : "";
  return name.value ? "" : "There is no other collection in that database.";
});
const close = () => { ui.docComparing = null; };
function go() {
  const x = s.value, at = p.at, mine = from.value;       // all of it goes with closing
  if (!x || !at || !mine || !can.value) return;
  close();
  openCompare(x.group, mine, at, x.collection ? { here: x.collection, there: name.value } : null);
}
</script>

<template>
  <BaseDialog id="comparewith" keep label="Compare with" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="go">
      <div class="dhead"><h2>Compare {{ s.collection || s.database }} with</h2></div>
      <div class="dbody">
        <p class="dim saysum">Compares how {{ s.collection ? "they" : "all collections and views" }} are made: indexes, rules, and what kind they are.{{ s.collection ? "" : " They are matched by their names." }} No documents are read, and nothing is changed.</p>
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ nameAt(from!, s.collection) }}</b></dd><dt class="dim">Destination</dt><dd><b v-if="p.at" class="mono">{{ nameAt(p.at, s.collection ? name : null) }}</b></dd></dl>
        <TargetFields :pick="p"><label v-if="s.collection" class="fl wide">Collection or view<select class="field" v-model="name"><option v-for="x in choices" :key="x">{{ x }}</option></select></label></TargetFields>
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
