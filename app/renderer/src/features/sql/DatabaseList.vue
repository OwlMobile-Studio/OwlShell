<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import PanelEdge from "../../shared/PanelEdge.vue";
import { openBackup, openRestore, dropWho, newWho, openRole, readRoles, rolesOf, toggleRoles, openCopy, openExport, openImport, openScript, ui, sqlOf, dropObject, emptyTable, listOf, loadDatabase, loadList, openNewTable, openObject, openQuery, showStructure, openTable, schemasIn, setEdge, state, searchList, toggleDatabase, toggleSchema, toggleSection } from "../../store.ts";
import { whoName } from "../../../../db/rules.ts";
import { about } from "./dbvalues.ts";
import type { DbObject, DbRole } from "../../../../types/db.ts";
import type { MenuItem } from "../../shared/store/state.ts";
import type { LocalGroup, RoleTab, TableTab } from "../../../../types/state.ts";

const props = defineProps<{ group: LocalGroup; tab: TableTab | null; role?: RoleTab | null }>();
const list = computed(() => listOf(props.group));
const names = computed(() => [...sqlOf(props.group)?.databases || []].sort((a, b) => a.localeCompare(b)));
const live = computed(() => !!sqlOf(props.group)?.link?.open);
// Where something can be made, a section is there while it is empty.
const may = computed(() => live.value && !sqlOf(props.group)?.readOnly);
const noSequences = computed(() => { const l = sqlOf(props.group)?.link; return !!l?.open && l.product === "MySQL"; });
const query = computed(() => (list.value?.search || "").trim().toLowerCase());

const SECTIONS = [["table", "tables"], ["view", "views"], ["sequence", "sequences"]] as const;
interface Section { id: string; kind: DbObject["kind"]; name: string; shut: boolean; rows: DbObject[] }
interface Schema { name: string; count: number; open: boolean; read: boolean; sections: Section[] }
interface Shown { name: string; open: boolean; read: boolean; error: string; many: boolean; of: number; schemas: Schema[] }
// A search shows all it finds in the databases that were opened, folded or not,
// and nothing that is empty.
const databases = computed((): Shown[] => names.value.map((name): Shown => {
  const l = list.value?.in[name], q = query.value, many = (l?.schemas?.length || 0) > 1;
  const schemas = schemasIn(props.group, name).map((s): Schema => {
    const all = l!.objects[s.name] || [];
    const hits = q ? all.filter(o => o.name.toLowerCase().includes(q) || (many && `${s.name}.${o.name}`.toLowerCase().includes(q))) : all;
    const sections = SECTIONS.map(([kind, title]) => ({ id: `${s.name}/${kind}`, kind, name: title, shut: !q && l!.shut.includes(`${s.name}/${kind}`), rows: hits.filter(o => o.kind === kind) }))
      .filter(x => x.rows.length || (!q && may.value && (x.kind !== "sequence" || !noSequences.value)));
    return { name: s.name, count: q ? hits.length : s.count, open: !!q || !many || l!.open.includes(s.name), read: !!l!.objects[s.name], sections };
  }).filter(s => !q || s.sections.length);
  return { name, open: q ? schemas.length > 0 : !!list.value?.open.includes(name), read: !!l?.schemas, error: l?.error || "", many, of: l?.schemas?.length || 0, schemas };
}).filter(d => !query.value || d.schemas.length || d.name.toLowerCase().includes(query.value)));

// They are the server's and in no database. Asked for when they are unfolded.
const who = computed(() => (sqlOf(props.group)?.engine === "postgres" ? "roles" : "users"));
const roles = computed(() => rolesOf(props.group));
const people = computed(() => (roles.value?.list?.roles || []).filter(r => !query.value || whoName(r).toLowerCase().includes(query.value)));
const whoMenu = (e: MouseEvent) => { ui.menu = { x: e.clientX, y: e.clientY, items: [{ label: `New ${who.value.slice(0, -1)}\u2026`, disabled: !may.value, action: () => newWho(props.group) }, { label: "Load again", disabled: !live.value || !roles.value?.open, action: () => readRoles(props.group) }, ...why()] }; };
const oneMenu = (e: MouseEvent, r: DbRole) => { ui.menu = { x: e.clientX, y: e.clientY, items: [{ label: "Open", action: () => openRole(props.group, r) }, { sep: true }, { label: "Drop\u2026", disabled: !may.value || r.me, action: () => dropWho(props.group, r) }, ...why()] }; };

const isOn = (database: string, schema: string, o: DbObject) => props.tab?.database === database && props.tab.schema === schema && props.tab.table === o.name;
const search = (e: Event) => searchList(props.group, (e.target as HTMLInputElement).value);
const place = (database: string, schema: string) => ({ group: props.group, database, schema });
const add = (database: string, schema: string, kind: DbObject["kind"]) => (kind === "table" ? openNewTable(place(database, schema)) : openObject(place(database, schema), kind));
const open = (database: string, schema: string, o: DbObject) => (o.kind === "sequence" ? openObject(place(database, schema), "sequence", o.name) : openTable(props.group, database, schema, o.name));
const tablesIn = (database: string, schema: string) => (list.value?.in[database]?.objects[schema] || []).filter(o => o.kind === "table").map(o => ({ name: o.name, rows: o.rows ?? null }));
// Why most of a menu is off.
const why = (): MenuItem[] => (sqlOf(props.group)?.readOnly ? [{ sep: true }, { label: "This group is read-only", disabled: true, action: () => {} }] : []);
function sectionMenu(e: MouseEvent, database: string, schema: string, kind: DbObject["kind"]) {
  ui.menu = { x: e.clientX, y: e.clientY, items: [{ label: `New ${kind}\u2026`, disabled: !may.value, action: () => add(database, schema, kind) },
    ...(kind === "sequence" ? [] : [{ label: "Compare schema with\u2026", disabled: !live.value, action: () => { ui.comparing = { group: props.group, database, schema, table: null }; } }]),
    ...(kind === "table" ? [{ label: "Copy tables to\u2026", disabled: !live.value || !tablesIn(database, schema).length, action: () => openCopy(props.group, database, schema, null, tablesIn(database, schema)) },
      { label: "Export tables\u2026", disabled: !live.value || !tablesIn(database, schema).length, action: () => openExport(props.group, database, schema, null, tablesIn(database, schema)) },
      { label: "Import into new table\u2026", disabled: !may.value, action: () => openImport(props.group, database, schema, null) },
      { label: "Import SQL file\u2026", disabled: !may.value, action: () => openScript(props.group, database) }] : []), ...why()] };
}
function objectMenu(e: MouseEvent, database: string, schema: string, o: DbObject) {
  const items: MenuItem[] = [], at = place(database, schema), { kind, name } = o;
  if (kind !== "sequence") items.push({ label: "Open", action: () => openTable(props.group, database, schema, name) });
  if (kind !== "sequence") items.push({ label: "Compare with\u2026", disabled: !live.value, action: () => { ui.comparing = { ...at, table: name, view: kind === "view", rows: o.rows ?? null }; } });
  if (kind === "table") items.push({ label: "Copy to\u2026", disabled: !live.value, action: () => openCopy(props.group, database, schema, name, [{ name, rows: o.rows ?? null }]) },
    { label: "Export\u2026", disabled: !live.value, action: () => openExport(props.group, database, schema, name, [{ name, rows: o.rows ?? null }]) },
    { label: "Import\u2026", disabled: !may.value, action: () => openImport(props.group, database, schema, name) });
  if (kind === "table") items.push({ label: "Modify table", disabled: !may.value, action: () => showStructure(props.group, openTable(props.group, database, schema, name), true) }, { sep: true },
    { label: "Truncate table\u2026", disabled: !may.value, action: () => emptyTable(at, name, false) }, { label: "Drop table\u2026", disabled: !may.value, action: () => emptyTable(at, name, true) });
  else items.push({ label: `Modify ${kind}\u2026`, disabled: !may.value, action: () => openObject(at, kind, name) }, { sep: true }, { label: `Drop ${kind}\u2026`, disabled: !may.value, action: () => dropObject(at, kind, name) });
  ui.menu = { x: e.clientX, y: e.clientY, items: [...items, ...why()] };
}
const pick = () => { ui.pick = props.group; };
const pickSchemas = (database: string) => { ui.pickSchemas = { group: props.group, database }; };
const make = (): MenuItem => ({ label: "New database\u2026", disabled: !may.value, action: () => { ui.making = { group: props.group }; } });
function headMenu(e: MouseEvent) { ui.menu = { x: e.clientX, y: e.clientY, items: [make(), { label: "Choose databases\u2026", disabled: !live.value, action: pick }, ...why()] }; }
function menu(e: MouseEvent, database: string) {
  ui.menu = { x: e.clientX, y: e.clientY, items: [
    { label: "New query here", action: () => openQuery(props.group, { database }) },
    { label: "Import SQL file\u2026", disabled: !may.value, action: () => openScript(props.group, database) },
    { label: "Back up\u2026", disabled: !live.value, action: () => openBackup(props.group, database) },
    { label: "Restore backup\u2026", disabled: !may.value, action: () => openRestore(props.group, database) },
    { label: "Load again", disabled: !live.value || !list.value?.in[database], action: () => loadDatabase(props.group, database) },
    { sep: true },
    make(),
    { label: "Choose databases\u2026", disabled: !live.value, action: pick },
    ...(sqlOf(props.group)?.engine === "postgres" ? [{ label: "Choose schemas\u2026", disabled: !live.value, action: () => pickSchemas(database) }] : []),
  ] };
}
</script>

<template>
  <nav class="dblist" aria-label="What is in the databases" :style="{ '--lw': state.prefs.dbListWidth ? `${state.prefs.dbListWidth}px` : undefined }">
    <PanelEdge side="right" label="Width of the list" :size="state.prefs.dbListWidth" :least="160" :room="300" @size="(px, done) => setEdge('dbListWidth', px, done)" />
    <div class="dbfind">
      <input class="field" :value="list?.search" placeholder="Find a table" aria-label="Find a table" autocomplete="off" spellcheck="false" @input="search">
      <button class="icon" title="Read the list again" aria-label="Read the list again" @click="loadList(group)"><Icon name="rerun" /></button>
    </div>
    <div class="dbhead" @contextmenu.prevent.stop="headMenu"><span>databases</span>
      <button class="icon" title="Choose databases" aria-label="Choose databases" :disabled="!live" @click="pick"><Icon name="plus" /></button></div>
    <div class="dbobjs">
      <p v-if="!names.length" class="dim small dbempty">No database is in the list yet.</p>
      <template v-for="d in databases" :key="d.name">
        <button class="dbname" :class="{ far: !d.read }" :aria-expanded="d.open" :disabled="!!query" :title="d.name" @click="toggleDatabase(group, d.name)" @contextmenu.prevent.stop="menu($event, d.name)">
          <Icon name="down" :class="{ shut: !d.open }" /><Icon name="database" /><span class="cut">{{ d.name }}</span>
        </button>
        <div v-if="d.open || (d.error && !d.read)" class="indb">
          <p v-if="d.error" class="small dbsay" role="alert"><span class="brerr">{{ d.read ? "" : "Could not open it. " }}{{ d.error }}</span>
            <button class="link" :disabled="!live" @click="loadDatabase(group, d.name)">Try again</button></p>
          <p v-else-if="!d.read" class="dim small dbempty" role="status">Opening&hellip;</p>
          <button v-if="d.many && !query" class="dbhow" :disabled="!live" title="Choose which schemas to show" @click="pickSchemas(d.name)">{{ d.schemas.length < d.of ? `${d.schemas.length} of ${d.of} schemas` : `all ${d.of} schemas` }}<Icon name="plus" /></button>
          <template v-for="s in d.schemas" :key="s.name">
            <button v-if="d.many" class="dbschema" :aria-expanded="s.open" :disabled="!!query" @click="toggleSchema(group, d.name, s.name)">
              <Icon name="down" :class="{ shut: !s.open }" /><Icon name="schema" /><span class="cut">{{ s.name }}</span><span class="n">{{ s.count }}</span>
            </button>
            <div v-if="s.open" :class="{ inschema: d.many }">
              <template v-for="x in s.sections" :key="x.id">
                <div class="dbsecrow" @contextmenu.prevent.stop="sectionMenu($event, d.name, s.name, x.kind)">
                  <button class="dbsec" :aria-expanded="!x.shut" :disabled="!!query" @click="toggleSection(group, d.name, x.id)">
                    <Icon name="down" :class="{ shut: x.shut }" /><span>{{ x.name }}</span><span class="n">{{ x.rows.length }}</span>
                  </button>
                  <button v-if="may" class="icon" :title="`New ${x.kind}`" :aria-label="`New ${x.kind} in ${d.many ? s.name : d.name}`" @click="add(d.name, s.name, x.kind)"><Icon name="plus" /></button>
                </div>
                <template v-if="!x.shut">
                  <button v-for="o in x.rows" :key="o.name" class="dbobj" :class="{ on: isOn(d.name, s.name, o) }"
                             :title="o.name" @click="open(d.name, s.name, o)" @contextmenu.prevent.stop="objectMenu($event, d.name, s.name, o)">
                    <Icon :name="o.kind" /><span class="cut">{{ o.name }}</span>
                    <span v-if="o.rows !== null" class="n" title="About how many rows, as the database guesses">{{ about(o.rows) }}</span>
                  </button>
                </template>
              </template>
              <p v-if="!s.read" class="dim small dbempty">Reading&hellip;</p>
              <p v-else-if="!s.sections.length" class="dim small dbempty">Nothing in it that you may see.</p>
            </div>
          </template>
        </div>
      </template>
      <div class="dbsecrow" @contextmenu.prevent.stop="whoMenu"><button class="dbwho" :aria-expanded="!!roles?.open" :disabled="!live && !roles" @click="toggleRoles(group)">
        <Icon name="down" :class="{ shut: !roles?.open }" /><span>{{ who }}</span><span v-if="roles?.list" class="n">{{ people.length }}</span></button>
        <button v-if="may" class="icon" :title="`New ${who.slice(0, -1)}`" :aria-label="`New ${who.slice(0, -1)}`" @click="newWho(group)"><Icon name="plus" /></button></div>
      <template v-if="roles?.open">
        <p v-if="roles.error" class="small dbsay" role="alert"><span class="brerr">{{ roles.error }}</span> <button class="link" :disabled="!live" @click="readRoles(group)">Try again</button></p>
        <p v-else-if="!roles.list" class="dim small dbempty" role="status">Reading&hellip;</p>
        <button v-for="r in people" :key="whoName(r)" class="dbobj" :class="{ on: role && whoName(role.who) === whoName(r) }" :title="whoName(r)" @click="openRole(group, r)" @contextmenu.prevent.stop="oneMenu($event, r)">
          <Icon :name="r.login ? 'role' : 'group'" /><span class="cut">{{ whoName(r) }}</span><span v-if="r.me || r.super" class="n">{{ r.me ? "you" : "superuser" }}</span></button>
        <p v-if="roles.list?.partial" class="dim small dbempty">{{ roles.list.partial }}</p>
      </template>
      <p v-if="query && !databases.length" class="dim small dbempty">Nothing by that name in the databases that are open.</p>
    </div>
  </nav>
</template>
