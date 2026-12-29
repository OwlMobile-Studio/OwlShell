<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { ui, chooseSchemas, schemasShown } from "../../store.ts";
import type { DbSchema } from "../../../../types/db.ts";

// Which schemas of a PostgreSQL database the list shows. With all of them
// on, nothing is written down, so that one made later is shown as well.
const all = ref<DbSchema[] | null>(null);
const error = ref("");
const find = ref("");
const on = ref<string[]>([]);
const before = ref<string[]>([]);
const busy = ref(false);
watch(() => ui.pickSchemas, async at => {
  all.value = null;
  find.value = error.value = "";
  on.value = before.value = [];
  if (!at) return;
  const r = await window.owl.databases.schemas(at.group.id, at.database);
  if (ui.pickSchemas !== at) return;
  if (r.error !== undefined) { error.value = r.error; return; }
  before.value = schemasShown(at.group, at.database) || r.schemas.map(s => s.name);
  on.value = [...before.value];
  all.value = r.schemas;
});
interface Row { name: string; note: string; gone: boolean }
// The ones that were shown come first, and stay there while you choose.
const rows = computed((): Row[] => {
  if (!all.value) return [];
  const there = new Set(all.value.map(s => s.name)), was = new Set(before.value);
  return [...before.value.filter(n => !there.has(n)).map(name => ({ name, note: "not in the database", gone: true })),
          ...all.value.map(s => ({ name: s.name, note: s.count ? s.count.toLocaleString("en") : "empty", gone: false }))]
    .sort((a, b) => Number(was.has(b.name)) - Number(was.has(a.name)) || a.name.localeCompare(b.name));
});
const hits = computed(() => { const q = find.value.trim().toLowerCase(); return q ? rows.value.filter(r => r.name.toLowerCase().includes(q)) : rows.value; });
const every = computed(() => rows.value.every(r => r.gone || on.value.includes(r.name)));
// Only the ones that the search found, where there is one.
function tick(yes: boolean) {
  const names = new Set(hits.value.map(r => r.name));
  on.value = yes ? [...new Set([...on.value, ...names])] : on.value.filter(n => !names.has(n));
}
const close = () => { ui.pickSchemas = null; };
async function done() {
  const at = ui.pickSchemas;
  if (!at || !all.value || busy.value) return;
  busy.value = true;
  const ok = await chooseSchemas(at.group, at.database, every.value ? null : on.value).finally(() => { busy.value = false; });
  if (ok && ui.pickSchemas === at) close();
}
</script>

<template>
  <BaseDialog id="pickschemas" keep label="Choose schemas" :open="!!ui.pickSchemas" @close="close">
    <form v-if="ui.pickSchemas" method="dialog" @submit.prevent="done">
      <div class="dhead"><h2>Schemas in &ldquo;{{ ui.pickSchemas.database }}&rdquo;</h2></div>
      <div class="dbody">
        <p class="dim saysum">Choose the ones to show in the list. Nothing in the database changes, and open tabs stay.</p>
        <input class="field" v-model="find" placeholder="Find a schema" aria-label="Find a schema" autocomplete="off" spellcheck="false" autofocus @keydown.enter.prevent>
        <div class="dbpick">
          <p v-if="error" class="brerr" role="alert">{{ error }}</p>
          <p v-else-if="!all" class="dim small" role="status">Reading&hellip;</p>
          <label v-for="r in hits" :key="r.name"><input type="checkbox" v-model="on" :value="r.name"><span class="cut">{{ r.name }}</span><span class="n">{{ r.note }}</span></label>
          <p v-if="all && !hits.length" class="dim small">No schema by that name.</p>
        </div>
        <p class="dim small" role="status" style="margin:0;min-height:17px"><template v-if="all">{{ every ? "All are shown, and new ones will be too" : `${on.length} of ${rows.length} shown` }}</template></p>
        <div class="acts">
          <button type="button" class="plain" :disabled="!all || !hits.length" @click="tick(true)">{{ find.trim() ? "Show these" : "Show all" }}</button>
          <button type="button" class="plain" style="margin-right:auto" :disabled="!all || !hits.length" @click="tick(false)">{{ find.trim() ? "Hide these" : "Hide all" }}</button>
          <button type="button" class="plain" @click="close">Cancel</button>
          <button class="solid" :disabled="!all || busy">Done</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
