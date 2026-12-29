<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { ui, chooseDatabases, databaseOf, sqlOf, firstOf, fullName, tabsIn } from "../../store.ts";
import type { DbName } from "../../../../types/db.ts";

// Which databases a group shows. The server is asked for all it has only here.
const MOST = 500;                    // in the list at once. The search finds the others
const all = ref<DbName[] | null>(null);
const error = ref("");
const find = ref("");
const on = ref<string[]>([]);
const before = ref<string[]>([]);
const busy = ref(false);
watch(() => ui.pick, async g => {
  all.value = null;
  find.value = error.value = "";
  if (!g) return;
  before.value = [...databaseOf(g)?.databases || []];
  on.value = [...before.value];
  const r = await window.owl.databases.names(g.id);
  if (ui.pick !== g) return;
  if (r.error !== undefined) error.value = r.error; else all.value = r.databases;
});
interface Row extends DbName { gone: boolean }
// The ones that were shown come first, and stay there while you tick.
const rows = computed((): Row[] => {
  const there = all.value;
  if (!there) return [];
  const names = new Set(there.map(d => d.name)), was = new Set(before.value);
  const list = [...before.value.filter(n => !names.has(n)).map(name => ({ name, allowed: true, gone: true })), ...there.map(d => ({ ...d, gone: false }))];
  return list.sort((a, b) => Number(was.has(b.name)) - Number(was.has(a.name)) || a.name.localeCompare(b.name));
});
const hits = computed(() => { const q = find.value.trim().toLowerCase(); return q ? rows.value.filter(r => r.name.toLowerCase().includes(q)) : rows.value; });
const closes = computed(() => (ui.pick ? tabsIn(ui.pick, before.value.filter(n => !on.value.includes(n))).length : 0));
const first = computed(() => (ui.pick ? firstOf(ui.pick) : ""));
const note = (r: Row) => (r.gone ? "not on the server" : !r.allowed ? "no access" : r.name === first.value ? "opened first" : "");

// It is shown from the start, whatever becomes of the other choices.
function make() {
  const g = ui.pick;
  if (g) ui.making = { group: g, done: name => { if (ui.pick !== g) return; all.value?.push({ name, allowed: true }); before.value.push(name); if (!on.value.includes(name)) on.value.push(name); } };
}
const close = () => { ui.pick = null; };
async function done() {
  const g = ui.pick;
  if (!g || !all.value || busy.value) return;
  busy.value = true;
  const ok = await chooseDatabases(g, on.value).finally(() => { busy.value = false; });
  if (ok && ui.pick === g) close();
}
</script>

<template>
  <BaseDialog id="pickdbs" keep label="Choose databases" :open="!!ui.pick" @close="close">
    <form v-if="ui.pick" method="dialog" @submit.prevent="done">
      <div class="dhead"><h2>Databases in &ldquo;{{ fullName(ui.pick) }}&rdquo;</h2></div>
      <div class="dbody">
        <p class="dim saysum">Choose the ones to show. The others stay hidden, and nothing on the server changes.</p>
        <input class="field" v-model="find" placeholder="Find a database" aria-label="Find a database" autocomplete="off" spellcheck="false" autofocus @keydown.enter.prevent>
        <div class="dbpick">
          <p v-if="error" class="brerr" role="alert">{{ error }}</p>
          <p v-else-if="!all" class="dim small" role="status">Reading&hellip;</p>
          <label v-for="r in hits.slice(0, MOST)" :key="r.name" :class="{ no: !r.allowed }">
            <input type="checkbox" v-model="on" :value="r.name" :disabled="!r.allowed && !on.includes(r.name)">
            <span class="cut">{{ r.name }}</span><span class="n">{{ note(r) }}</span>
          </label>
          <p v-if="hits.length > MOST" class="dim small">And {{ hits.length - MOST }} more. Search to find them.</p>
          <p v-if="all && !hits.length" class="dim small">No database by that name.</p>
        </div>
        <p class="dim small" role="status" style="margin:0;min-height:17px"><template v-if="all">{{ on.length }} of {{ rows.length }} shown{{ closes ? ` \u00b7 closes ${closes} open tab${closes > 1 ? "s" : ""}` : "" }}</template></p>
        <div class="acts">
          <span v-if="!sqlOf(ui.pick)" class="dim small" style="margin-right:auto;align-self:center">MongoDB makes a database with its first collection</span>
          <button v-else type="button" class="plain" style="margin-right:auto" :disabled="!all || databaseOf(ui.pick)?.readOnly" @click="make">New database&hellip;</button>
          <button type="button" class="plain" @click="close">Cancel</button>
          <button class="solid" :disabled="!all || busy">Done</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
