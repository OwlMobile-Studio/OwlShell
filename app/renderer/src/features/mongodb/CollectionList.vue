<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import PanelEdge from "../../shared/PanelEdge.vue";
import { dropDocWho, loadPeople, openDocWho, peopleOf, askChange, askNewCollection, exportCollection, openBackup, openDocCopy, openDocImport, openRestore, kindIn, databaseOf, docsOf, loadCollections, loadDocs, openCollection, openQuery, openSteps, setEdge, state, toggleDocs, ui } from "../../store.ts";
import type { DocObject, DocWho } from "../../../../types/db.ts";
import type { DocTab, LocalGroup, RoleTab } from "../../../../types/state.ts";

// What is in the databases of a MongoDB group: the counterpart of DatabaseList.
const props = defineProps<{ group: LocalGroup; tab: DocTab | null; role?: RoleTab | null }>();
const list = computed(() => docsOf(props.group));
const live = computed(() => !!databaseOf(props.group)?.link?.open);
const query = computed(() => list.value?.search.trim().toLowerCase() || "");
const SECTIONS = [["collection", "collections", "table"], ["timeseries", "time series", "timeseries"], ["view", "views", "view"]] as const;
interface Section { id: string; kind: DocObject["kind"]; name: string; icon: string; shut: boolean; rows: DocObject[] }
// A search shows all it finds in the databases that were opened, folded or not.
const databases = computed(() => [...databaseOf(props.group)?.databases || []].sort((a, b) => a.localeCompare(b)).map(name => {
  const d = list.value?.in[name], q = query.value, hits = (d?.list || []).filter(o => !q || o.name.toLowerCase().includes(q));
  const sections = SECTIONS.map(([kind, title, icon]): Section => ({ id: `${name}/${kind}`, kind, name: title, icon, shut: !q && !!list.value?.shut.includes(`${name}/${kind}`), rows: hits.filter(o => o.kind === kind) })).filter(s => s.rows.length);
  return { name, open: q ? sections.length > 0 : !!list.value?.open.includes(name), read: !!d?.list, error: d?.error || "", sizes: d?.sizes || {}, sections };
}).filter(d => !query.value || d.sections.length || d.name.toLowerCase().includes(query.value)));

const search = (e: Event) => { if (list.value) list.value.search = (e.target as HTMLInputElement).value; };
function menu(e: MouseEvent, database: string, collection?: string) {
  const of = collection === undefined ? "" : `SELECT * FROM ${/^[A-Za-z_]\w*$/.test(collection) ? collection : `\`${collection.replaceAll("`", "``")}\``}`;
  ui.menu = { x: e.clientX, y: e.clientY, items: [
    ...(collection === undefined ? [] : [{ label: "Open", action: () => openCollection(props.group, database, collection) }, { label: "Aggregate", action: () => openSteps(props.group, database, collection, []) }]),
    { label: collection === undefined ? "New query here" : "New query of it", action: () => openQuery(props.group, { database, sql: of }) },
    ...(!live.value ? [] : collection === undefined ? [
      ...(databaseOf(props.group)?.readOnly ? [] : [{ label: "New collection\u2026", action: () => askNewCollection(props.group, database) }, { label: "Import into a new collection\u2026", action: () => openDocImport(props.group, database, null) }]),
      { sep: true as const }, { label: "Back up\u2026", action: () => openBackup(props.group, database) }, ...(databaseOf(props.group)?.readOnly ? [] : [{ label: "Restore backup\u2026", action: () => openRestore(props.group, database) }])]
      : [{ sep: true as const }, { label: "Export\u2026", action: () => exportCollection(props.group, database, collection) }, { label: "Copy to\u2026", action: () => openDocCopy(props.group, database, collection) }, { label: "Compare with\u2026", action: () => { ui.docComparing = { group: props.group, database, collection }; } }, ...(databaseOf(props.group)?.readOnly || kindIn(props.group, database, collection) === "view" ? [] : [{ label: "Import\u2026", action: () => openDocImport(props.group, database, collection) }])]),
    ...(databaseOf(props.group)?.readOnly || !live.value || collection === undefined ? []
      : [{ sep: true as const }, ...(kindIn(props.group, database, collection) === "view" ? [] : [{ label: "Delete all documents\u2026", action: () => askChange(props.group, database, { do: "empty", collection }) }]), { label: "Drop\u2026", action: () => askChange(props.group, database, { do: "drop", collection }) }]),
  ] };
}
// Of the heading: what can be done with all of them.
function sectionMenu(e: MouseEvent, database: string) {
  ui.menu = { x: e.clientX, y: e.clientY, items: [
    ...(databaseOf(props.group)?.readOnly ? [] : [{ label: "New collection\u2026", disabled: !live.value, action: () => askNewCollection(props.group, database) }, { sep: true as const }]),
    { label: "Copy to\u2026", disabled: !live.value, action: () => openDocCopy(props.group, database, null) },
    { label: "Compare with\u2026", disabled: !live.value, action: () => { ui.docComparing = { group: props.group, database, collection: null }; } },
  ] };
}
// ---- who there is. Asked for when it is unfolded.
const WHO = [["user", "users"], ["role", "roles"]] as const;
const unfolded = ref<string[]>([]);
const mayMake = (database: string, kind: DocWho["kind"]) => live.value && !databaseOf(props.group)?.readOnly && peopleOf(props.group, database)?.list?.makes[kind] !== false;
const who = (database: string) => WHO.map(([kind, title]) => {
  const p = peopleOf(props.group, database), q = query.value, all = kind === "user" ? p?.list?.users : p?.list?.roles;
  return { kind, title, id: `${database}/${kind}`, open: unfolded.value.includes(`${database}/${kind}`), p, hidden: all === null, rows: (all || []).filter(w => !q || w.name.toLowerCase().includes(q)) };
});
function unfold(database: string, id: string) {
  const at = unfolded.value.indexOf(id);
  if (at >= 0) { unfolded.value.splice(at, 1); return; }
  unfolded.value.push(id);
  if (!peopleOf(props.group, database)) loadPeople(props.group, database);
}
// After connecting again it is asked anew.
watch(() => (databaseOf(props.group)?.link?.open ? databaseOf(props.group)!.link : null), l => { if (l?.open) for (const n of new Set(unfolded.value.map(id => id.slice(0, id.lastIndexOf("/"))))) if (peopleOf(props.group, n)?.since !== l.since) loadPeople(props.group, n); });
const fresh = (database: string, kind: DocWho["kind"]) => openDocWho(props.group, database, { kind, name: "", db: "" });
const whoMenu = (e: MouseEvent, database: string, kind: DocWho["kind"]) => { ui.menu = { x: e.clientX, y: e.clientY, items: [{ label: `New ${kind}\u2026`, disabled: !mayMake(database, kind), action: () => fresh(database, kind) }, { label: "Load again", disabled: !live.value, action: () => loadPeople(props.group, database) }] }; };
const oneMenu = (e: MouseEvent, database: string, w: DocWho & { me?: true }) => { ui.menu = { x: e.clientX, y: e.clientY, items: [{ label: "Open", action: () => openDocWho(props.group, database, w) }, { sep: true }, { label: "Drop\u2026", disabled: !live.value || !!databaseOf(props.group)?.readOnly || !!w.me, action: () => dropDocWho(props.group, database, w) }] }; };
function fold(id: string) {
  const s = list.value?.shut;
  if (!s) return;
  const at = s.indexOf(id);
  if (at < 0) s.push(id); else s.splice(at, 1);
}
</script>

<template>
  <nav class="dblist" aria-label="What is in the databases" :style="{ '--lw': state.prefs.dbListWidth ? `${state.prefs.dbListWidth}px` : undefined }">
    <PanelEdge side="right" label="Width of the list" :size="state.prefs.dbListWidth" :least="160" :room="300" @size="(px, done) => setEdge('dbListWidth', px, done)" />
    <div class="dbfind">
      <input class="field" :value="list?.search" placeholder="Find a collection" aria-label="Find a collection" autocomplete="off" spellcheck="false" @input="search">
      <button class="icon" title="Read the list again" aria-label="Read the list again" :disabled="!live" @click="loadDocs(group)"><Icon name="rerun" /></button>
    </div>
    <div class="dbhead"><span>databases</span>
      <button class="icon" title="Choose databases" aria-label="Choose databases" :disabled="!live" @click="ui.pick = group"><Icon name="plus" /></button></div>
    <div class="dbobjs">
      <p v-if="!databaseOf(group)?.databases.length" class="dim small dbempty">No database is in the list yet.</p>
      <template v-for="d in databases" :key="d.name">
        <button class="dbname" :class="{ far: !d.read }" :aria-expanded="d.open" :disabled="!!query" :title="d.name" @click="toggleDocs(group, d.name)" @contextmenu.prevent.stop="menu($event, d.name)">
          <Icon name="down" :class="{ shut: !d.open }" /><Icon name="database" /><span class="cut">{{ d.name }}</span>
        </button>
        <div v-if="d.open" class="indb">
          <p v-if="d.error" class="small dbsay" role="alert"><span class="brerr">{{ d.error }}</span>
            <button class="link" :disabled="!live" @click="loadCollections(group, d.name)">Try again</button></p>
          <p v-else-if="!d.read" class="dim small dbempty" role="status">Reading&hellip;</p>
          <p v-else-if="!d.sections.length" class="dim small dbempty">Nothing in it that you may see.</p>
          <template v-for="x in d.sections" :key="x.id">
            <div class="dbsecrow" @contextmenu.prevent.stop="x.kind === 'collection' && sectionMenu($event, d.name)"><button class="dbsec" :aria-expanded="!x.shut" :disabled="!!query" @click="fold(x.id)">
              <Icon name="down" :class="{ shut: x.shut }" /><span>{{ x.name }}</span><span class="n">{{ x.rows.length }}</span></button></div>
            <template v-if="!x.shut"><button v-for="o in x.rows" :key="o.name" class="dbobj" :class="{ on: tab?.database === d.name && tab.collection === o.name }" :title="o.name" @click="openCollection(group, d.name, o.name)" @contextmenu.prevent.stop="menu($event, d.name, o.name)">
              <Icon :name="x.icon" /><span class="cut">{{ o.name }}</span><span v-if="d.sizes[o.name] !== undefined" class="n" title="The server's guess of how many there are">~{{ d.sizes[o.name]!.toLocaleString() }}</span></button></template>
          </template>
          <template v-if="d.read" v-for="x in who(d.name)" :key="x.id"><template v-if="!query || (x.open && x.rows.length)">
            <div class="dbsecrow" @contextmenu.prevent.stop="whoMenu($event, d.name, x.kind)"><button class="dbsec" :aria-expanded="x.open" :disabled="!live && !x.p" @click="unfold(d.name, x.id)">
              <Icon name="down" :class="{ shut: !x.open }" /><span>{{ x.title }}</span><span v-if="x.open && x.p?.list && !x.hidden" class="n">{{ x.rows.length }}</span></button>
              <button v-if="mayMake(d.name, x.kind)" class="icon" :title="`New ${x.kind}`" :aria-label="`New ${x.kind} in ${d.name}`" @click="fresh(d.name, x.kind)"><Icon name="plus" /></button></div>
            <template v-if="x.open">
              <p v-if="x.p?.error" class="small dbsay" role="alert"><span class="brerr">{{ x.p.error }}</span> <button class="link" :disabled="!live" @click="loadPeople(group, d.name)">Try again</button></p>
              <p v-else-if="!x.p?.list" class="dim small dbempty" role="status">Reading&hellip;</p>
              <p v-else-if="x.hidden" class="dim small dbempty">You may not see them.</p>
              <button v-for="w in x.rows" :key="`${w.db} ${w.name}`" class="dbobj" :class="{ on: role?.database === d.name && role.of?.kind === w.kind && role.of.name === w.name && role.of.db === w.db }" :title="`${w.name}, kept in ${w.db}`" @click="openDocWho(group, d.name, w)" @contextmenu.prevent.stop="oneMenu($event, d.name, w)">
                <Icon :name="w.kind === 'user' ? 'role' : 'group'" /><span class="cut">{{ w.name }}</span><span v-if="'me' in w || (w.kind === 'user' && w.db !== 'admin')" class="n">{{ "me" in w ? "you" : w.db }}</span></button>
              <p v-if="x.kind === 'user' && x.p?.list?.partial" class="dim small dbempty">{{ x.p.list.partial }}</p>
              <p v-if="x.p?.list && !x.hidden && !x.rows.length" class="dim small dbempty">None yet.</p>
            </template></template>
          </template>
        </div>
      </template>
      <p v-if="query && !databases.length" class="dim small dbempty">Nothing by that name in the databases that are open.</p>
    </div>
  </nav>
</template>
