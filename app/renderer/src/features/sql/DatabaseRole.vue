<script setup lang="ts">
import { computed, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { dropWho, editWho, changeGroup, changeRight, sqlOf, openRole, presetRights, readRole, readRoles, revertRights, reviewRights, rightsIn, roleView, rolesOf, ui, whyNoRights } from "../../store.ts";
import { changed, keyOf, shownRight, type Preset } from "./dbroles.ts";
import { rightPlace, whoName } from "../../../../db/rules.ts";
import type { RightsOn } from "../../../../types/db.ts";
import type { LocalGroup, RoleTab } from "../../../../types/state.ts";

// What somebody may do in one database, and where that comes from. A click gives
// or takes a right, and it waits for Save.
const props = defineProps<{ group: LocalGroup; tab: RoleTab }>();
const MOST = 500;                    // tables at once. The search finds the others
const SIDES = [["rights", "Rights"], ["groups", "Groups"], ["settings", "Settings"]] as const;
const db = computed(() => sqlOf(props.group)), since = computed(() => (db.value?.link?.open ? db.value.link.since : null));
const state = computed(() => roleView(props.tab)), view = computed(() => state.value?.view || null);
watch([since, () => props.tab.database], ([s, d]) => { if (s !== null && (state.value?.since !== s || state.value.database !== d)) readRole(props.group, props.tab); }, { immediate: true });

const titleOf = (o: RightsOn) => (o.kind === "server" ? "Everything on the server" : `${o.kind[0].toUpperCase()}${o.kind.slice(1)} ${o.kind === "sequence" ? nameOf(o) : o.name}`);
// On PostgreSQL a name is in a schema, which is said when there is more than one.
const many = computed(() => (view.value?.on.filter(o => o.kind === "schema").length || 0) > 1);
const nameOf = (o: RightsOn) => (many.value ? `${o.schema}.${o.name}` : o.name);
const hits = (o: RightsOn) => { const q = props.tab.find.trim().toLowerCase(); return !q || `${o.schema}.${o.name}`.toLowerCase().includes(q); };
const wide = computed(() => (view.value?.on || []).filter(o => o.kind === "server" || o.kind === "database" || o.kind === "schema"));
const tables = computed(() => (view.value?.on || []).filter(o => (o.kind === "table" || o.kind === "view" || (o.kind === "sequence" && !view.value?.on.some(x => x.kind === "schema"))) && hits(o)));
const sequences = computed(() => (view.value?.on || []).filter(o => o.kind === "sequence" && view.value?.on.some(x => x.kind === "schema") && hits(o)));
const later = computed(() => (view.value?.on || []).filter(o => (o.kind === "newtable" || o.kind === "newsequence") && (!props.tab.find.trim() || `${o.schema} ${o.name}`.toLowerCase().includes(props.tab.find.trim().toLowerCase()))));
const laterTables = computed(() => later.value.filter(o => o.kind === "newtable"));
const laterName = (o: RightsOn) => rightPlace(o).replace(/^./, c => c.toUpperCase()).replace(" makes later", " makes");
const rights = computed(() => [...new Set([...view.value?.rights.table || [], ...view.value?.rights.view || []])]);
// On the server there are too many to name those that are missing.
const chips = (o: RightsOn) => (o.kind === "server" ? Object.keys(o.from) : view.value?.rights[o.kind] || []).map(r => cellOf(o, r));
const cells = (o: RightsOn) => rights.value.map(r => cellOf(o, r));
const edits = computed(() => ui.roleEdits[props.tab.id]), unsaved = computed(() => rightsIn([props.tab])), why = computed(() => whyNoRights(props.group, props.tab));
function cellOf(o: RightsOn, r: string) {
  const c = edits.value?.rights[keyOf(o, r)], off = !!why.value || o.kind === "server" || !!o.from[r]?.some(f => f.by === "owner");
  const s = shownRight(c ? changed(o, r, c.give) : o, r);
  return { r, ...s, ch: !!c, off, why: c ? `${c.give ? "Will be given" : "Will be taken away"}${!c.give && s.has === "yes" ? `, but stays:\n${s.why}` : ""}` : s.why };
}
const PRESETS: [Preset, string][] = [["none", "Nothing"], ["read", "Read"], ["write", "Read and write"], ["all", "Everything"]];
// ---- groups. Who there is to choose from is only asked for when that is on screen.
const people = computed(() => rolesOf(props.group)?.list?.roles || []);
watch(() => props.tab.side === "groups" && !why.value && !rolesOf(props.group)?.list, need => { if (need && view.value) readRoles(props.group, false); }, { immediate: true });
const groups = computed(() => [...(view.value?.groups || []).map(g => ({ ...g, ch: edits.value?.groups[whoName(g)] ? "will be removed" : "" })), ...Object.values(edits.value?.groups || {}).filter(g => g.give).map(g => ({ ...g, on: true, more: false, ch: "will be added" }))]);
const free = computed(() => people.value.filter(r => whoName(r) !== props.tab.name && !(user.value === "user" && r.login) && !groups.value.some(g => whoName(g) === whoName(r))));
function join(e: Event) {
  const s = e.target as HTMLSelectElement, r = free.value.find(x => whoName(x) === s.value);
  if (r) changeGroup(props.tab, r, true);
  s.value = "";
}
// A superuser has all rights, and can still be changed.
const shut = computed(() => (since.value === null ? "Not connected" : db.value?.readOnly ? "This group is read-only" : ""));
const user = computed(() => (db.value?.engine === "postgres" ? "role" : "user"));
</script>

<template>
  <div class="dbtable">
    <div class="dbtools">
      <b class="mono">{{ tab.name }}</b><span v-if="view?.role.me" class="pill" title="The one this group is connected as">you</span>
      <div class="segmented" role="group" aria-label="What to show"><button v-for="[k, l] in SIDES" :key="k" class="seg" :class="{ on: tab.side === k }" :aria-pressed="tab.side === k" @click="tab.side = k">{{ l }}</button></div>
      <span class="grow1" />
      <template v-if="tab.side === 'rights'">
        <input class="field" style="width:170px" v-model="tab.find" placeholder="Find a table" aria-label="Find a table" autocomplete="off" spellcheck="false">
        <select v-if="tab.database" class="field" style="width:auto" v-model="tab.database" aria-label="Database" :disabled="since === null || unsaved > 0" :title="unsaved ? 'Save or revert your changes first' : ''"><option v-for="d in db?.databases" :key="d">{{ d }}</option></select>
      </template>
      <template v-if="unsaved"><button class="plain" @click="revertRights(tab)">Revert</button><button class="solid withicon" :disabled="since === null" @click="reviewRights(group, tab)"><Icon name="save" />Save {{ unsaved }} {{ unsaved === 1 ? "change" : "changes" }}</button></template>
      <button class="icon" :disabled="since === null || state?.busy" title="Read it again" aria-label="Read it again" @click="readRole(group, tab)"><Icon name="rerun" /></button>
    </div>
    <div v-if="state?.error" class="dbnone"><div class="dbbad" role="alert">{{ state.error.error }}<pre v-if="state.error.detail">{{ state.error.detail }}</pre></div></div>
    <div v-else-if="!view" class="dbnone"><span class="dim" role="status">{{ since === null ? "Connect to see this." : "Reading\u2026" }}</span></div>
    <div v-else class="rolebox" tabindex="0" :aria-label="`About ${tab.name}`">
      <p v-for="n in view.notes" :key="n" class="small rolenote">{{ n }}</p>
      <template v-if="tab.side === 'rights'">
        <h3>{{ user === "role" ? "Database and schemas" : "Server and database" }}</h3>
        <dl class="rolefacts"><template v-for="o in wide" :key="`${o.kind} ${o.name}`"><dt>{{ titleOf(o) }}</dt><dd class="rolechips">
          <button v-for="c in chips(o)" :key="c.r" :class="{ not: c.has !== 'yes', ch: c.ch }" :disabled="c.off" :aria-pressed="c.has === 'yes'" :title="c.why" @click="changeRight(tab, o, c.r)">{{ c.r }}<small v-if="c.has !== 'no' && c.text !== '\u2713'"> {{ c.text }}</small></button>
          <i v-if="!chips(o).length" class="dim small">Nothing</i></dd></template></dl>
        <h3>Tables and views</h3>
        <div v-if="tables.length && !why" class="rolechips rolesets"><span class="dim small">Set {{ tab.find.trim() ? `the ${tables.length} found` : "all" }} to</span><button v-for="[k, l] in PRESETS" :key="k" @click="presetRights(tab, tables, rights, k)">{{ l }}</button></div>
        <p v-if="!tables.length" class="dim small">{{ tab.find.trim() ? "No table by that name." : "There are none that you may see." }}</p>
        <table v-else class="grid roles">
          <thead><tr><th>name</th><th v-for="r in rights" :key="r">{{ r.toLowerCase() }}</th></tr></thead>
          <tbody><tr v-for="o in tables.slice(0, MOST)" :key="`${o.schema} ${o.name}`"><td>{{ nameOf(o) }}</td>
            <td v-for="c in cells(o)" :key="c.r" :class="{ not: c.has !== 'yes', ch: c.ch }" :title="c.why"><template v-if="c.off">{{ c.text }}</template><button v-else :aria-label="`${c.r} on ${nameOf(o)}`" :aria-pressed="c.has === 'yes'" @click="changeRight(tab, o, c.r)">{{ c.text }}</button></td></tr></tbody>
        </table>
        <p v-if="tables.length > MOST" class="dim small">And {{ (tables.length - MOST).toLocaleString("en") }} more. Search to find them.</p>
        <template v-if="sequences.length">
          <h3>Sequences</h3>
          <dl class="rolefacts"><template v-for="o in sequences.slice(0, MOST)" :key="`${o.schema} ${o.name}`"><dt class="mono">{{ nameOf(o) }}</dt><dd class="rolechips"><button v-for="c in chips(o)" :key="c.r" :class="{ not: c.has !== 'yes', ch: c.ch }" :disabled="c.off" :aria-pressed="c.has === 'yes'" :title="c.why" @click="changeRight(tab, o, c.r)">{{ c.r }}<small v-if="c.has !== 'no' && c.text !== '\u2713'"> {{ c.text }}</small></button></dd></template></dl>
          <p v-if="sequences.length > MOST" class="dim small">And {{ (sequences.length - MOST).toLocaleString("en") }} more. Search to find them.</p>
        </template>
        <template v-if="later.length">
          <h3>Made later</h3>
          <p class="dim small">What somebody makes from now on starts with these rights. Each one who makes tables has rules of their own.</p>
          <div v-if="laterTables.length && !why" class="rolechips rolesets"><span class="dim small">Set new tables to</span><button v-for="[k, l] in PRESETS" :key="k" @click="presetRights(tab, laterTables, view.rights.newtable || [], k)">{{ l }}</button></div>
          <dl class="rolefacts"><template v-for="o in later.slice(0, MOST)" :key="`${o.kind} ${o.schema} ${o.name}`"><dt>{{ laterName(o) }}</dt><dd class="rolechips"><button v-for="c in chips(o)" :key="c.r" :class="{ not: c.has !== 'yes', ch: c.ch }" :disabled="c.off" :aria-pressed="c.has === 'yes'" :title="c.why" @click="changeRight(tab, o, c.r)">{{ c.r }}<small v-if="c.has !== 'no' && c.text !== '\u2713'"> {{ c.text }}</small></button></dd></template></dl>
          <p v-if="later.length > MOST" class="dim small">And {{ (later.length - MOST).toLocaleString("en") }} more. Search to find them.</p>
        </template>
        <template v-if="view.others.length"><h3>{{ user === "role" ? "Also made later" : "Procedures and functions" }}</h3><ul class="copysay"><li v-for="x in view.others" :key="x">{{ x }}</li></ul></template>
      </template>
      <template v-else-if="tab.side === 'groups'">
        <h3>Gets the rights of</h3>
        <p v-if="!groups.length" class="dim small">Nobody.</p>
        <dl v-else class="rolefacts"><template v-for="g in groups" :key="whoName(g)"><dt><button class="fk mono" @click="openRole(group, g)">{{ whoName(g) }}</button></dt><dd class="dim">{{ g.on ? "at once" : "only after SET ROLE" }}{{ g.more ? ", and may add others to it" : "" }}<b v-if="g.ch"> &middot; {{ g.ch }}</b>
          <button v-if="!why" class="link" @click="changeGroup(tab, g, g.ch === 'will be removed')">{{ g.ch === "will be removed" ? "Keep" : "Remove" }}</button></dd></template></dl>
        <select v-if="!why && free.length" class="field" style="width:auto" aria-label="Add a group" @change="join"><option value="">Add&hellip;</option><option v-for="r in free" :key="whoName(r)" :value="whoName(r)">{{ whoName(r) }}{{ r.super ? " (superuser)" : "" }}</option></select>
        <h3>Gives its rights to</h3>
        <p v-if="!view.members" class="dim small">You may not see that.</p>
        <p v-else-if="!view.members.length" class="dim small">Nobody.</p>
        <p v-for="m in view.members || []" :key="whoName(m)" style="margin:0 0 5px"><button class="fk mono" @click="openRole(group, m)">{{ whoName(m) }}</button></p>
      </template>
      <template v-else><dl class="rolefacts"><template v-for="[k, v] in view.facts" :key="k"><dt class="dim">{{ k }}</dt><dd>{{ v }}</dd></template></dl>
        <div v-if="!shut" class="rolechips"><button class="plain" :disabled="!view.account" :title="view.account ? '' : 'It may not be read'" @click="editWho(group, tab)">Change&hellip;</button><button class="plain" :disabled="view.role.me" :title="view.role.me ? 'OwlShell is connected as this one' : ''" @click="dropWho(group, tab.who)">Drop&hellip;</button></div></template>
    </div>
    <div v-if="view" class="dbtools dbfoot small dim" role="status">{{ state?.busy ? "Reading\u2026" : tab.side === "rights" ? `${why ? `${why}. ` : "Click a right to give or take it. "}Point at it to see where it comes from.${user === "role" ? " Functions and types are not listed." : ""}` : tab.side === "settings" ? shut : why }}</div>
  </div>
</template>
