<script setup lang="ts">
import { computed, watch } from "vue";
import CollectionList from "../mongodb/CollectionList.vue";
import DatabaseCompare from "../sql/DatabaseCompare.vue";
import DatabaseList from "../sql/DatabaseList.vue";
import DatabasePage from "./DatabasePage.vue";
import DatabaseQuery from "../sql/DatabaseQuery.vue";
import DatabaseRole from "../sql/DatabaseRole.vue";
import DatabaseTable from "../sql/DatabaseTable.vue";
import DocSteps from "../mongodb/DocSteps.vue";
import DocSql from "../mongodb/DocSql.vue";
import DocPane from "../mongodb/DocPane.vue";
import DocWho from "../mongodb/DocWho.vue";
import Icon from "../../shared/Icon.vue";
import { state, ui, connectDatabase, databaseOf, docsOf, documents, loadDocs, sqlOf, disconnect, groupIcon, unsavedIn, listOf, loadList, toggleList, openQuery } from "../../store.ts";
import { serverOf, engineOf, untested, hostName } from "./databases.ts";
import type { LocalGroup, Tab } from "../../../../types/state.ts";

// All of a Database group: the bar that says what it is connected to, what is
// in it on the left, and the table of the tab on the right.
const props = defineProps<{ group: LocalGroup; tab: Tab | null }>();
const db = computed(() => databaseOf(props.group));
const link = computed(() => db.value?.link || null);
const newer = computed(() => (link.value?.open ? untested(link.value.product, link.value.version) : null));
const sql = computed(() => !!sqlOf(props.group));
const list = computed(() => (sql.value ? listOf(props.group) : docsOf(props.group)));
// A member of a replica set that only follows the one that takes the changes.
const copy = computed(() => (link.value?.open ? link.value.copyOf : undefined));
const via = computed(() => (db.value?.via ? ` through ${state.servers.find(s => s.id === db.value?.via)?.name || "a server that is gone"}` : ""));
// Connected, or cut off with something still to look at.
const showing = computed(() => !!link.value && !!list.value && !ui.links[props.group.id]);
const lost = computed(() => (link.value && !link.value.open ? link.value.lost : null));
const query = computed(() => (props.tab?.kind === "query" ? props.tab : null));
const compare = computed(() => (props.tab?.kind === "compare" ? props.tab : null));
const role = computed(() => (props.tab?.kind === "role" ? props.tab : null));
const table = computed(() => (props.tab?.kind === "table" ? props.tab : null));
const docs = computed(() => (props.tab?.kind === "docs" ? props.tab : null));
const unsaved = computed(() => unsavedIn(props.group.tabs));
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

watch(() => (link.value?.open ? link.value.since : null), since => { if (since !== null && list.value?.since !== since) (sql.value ? loadList : loadDocs)(props.group); }, { immediate: true });
</script>

<template>
  <div class="dbpane">
    <div v-if="db" class="dbbar">
      <button v-if="showing" class="icon" :title="group.noList ? 'Show the list' : 'Hide the list'" :aria-label="group.noList ? 'Show the list' : 'Hide the list'"
              :aria-expanded="!group.noList" @click="toggleList(group)"><Icon name="sidebar" /></button>
      <Icon :name="groupIcon(group)" />
      <span class="cut grow1"><b>{{ link?.open ? `${link.product} ${link.version}` : engineOf(db.engine)?.name }}</b>
        <span class="dim mono">{{ serverOf(db) }}</span><span class="dim">{{ via }}</span></span>
      <span v-if="newer" class="pill" title="This server is newer than those OwlShell was tested with. It should work, but look twice at what is new in it.">{{ newer }}</span>
      <span v-if="copy !== undefined" class="pill" :title="copy ? `Changes go to ${copy}, and come here after that.` : 'Changes go to another member of the replica set, and come here after that.'">{{ copy ? `a copy of ${copy}` : "a copy" }}</span>
      <span v-if="db.readOnly" class="pill">read-only</span>
      <span class="pill" :class="{ on: link?.open }">{{ link?.open ? "connected" : lost ? "connection lost" : "not connected" }}</span>
      <button v-if="link?.open" class="plain" @click="disconnect([group], `Disconnect from ${hostName(db)}?`)">Disconnect</button>
    </div>
    <div v-if="showing && lost" class="dblost" role="alert">
      <span class="grow1"><b>The connection was lost at {{ time(lost) }}.</b> What you see is from before that.{{ unsaved ? ` Your changes to ${!sql ? documents(unsaved) : unsaved === 1 ? "1 row" : `${unsaved} rows`} are still here, and not saved.` : "" }}</span>
      <button class="solid withicon" @click="connectDatabase(group)"><Icon name="rerun" />Connect again</button>
    </div>
    <div v-if="showing && !sql" class="dbbody">
      <CollectionList v-if="!group.noList" :group="group" :tab="docs" :role="role" />
      <DocWho v-if="role" :group="group" :tab="role" :key="role.id" />
      <DocPane v-else-if="docs" :group="group" :tab="docs" :key="docs.id" />
      <DatabaseCompare v-else-if="compare" :group="group" :tab="compare" :key="compare.id" />
      <DocSteps v-else-if="query?.steps" :group="group" :tab="query" :key="`s${query.id}`" />
      <DocSql v-else-if="query" :group="group" :tab="query" :key="query.id" />
      <div v-else class="dbnone"><div class="dbrun"><template v-if="db && !db.databases.length"><span class="dim">Choose the databases you want to work with.</span>
        <button class="solid withicon" :disabled="!link?.open" @click="ui.pick = group"><Icon name="database" />Choose databases</button></template>
        <template v-else><span class="dim">Choose a collection on the left, or write a query.</span>
        <button class="solid withicon" @click="openQuery(group)"><Icon name="query" />New query</button></template></div></div>
    </div>
    <div v-else-if="showing" class="dbbody">
      <DatabaseList v-if="!group.noList" :group="group" :tab="table" :role="role" />
      <DatabaseTable v-if="table" :group="group" :tab="table" :key="table.id" />
      <DatabaseCompare v-else-if="compare" :group="group" :tab="compare" :key="compare.id" />
      <DatabaseRole v-else-if="role" :group="group" :tab="role" :key="role.id" />
      <DatabaseQuery v-else-if="query" :group="group" :tab="query" :key="query.id" />
      <div v-else-if="db && !db.databases.length" class="dbnone"><div class="dbrun"><span class="dim">Choose the databases you want to work with.</span>
        <button class="solid withicon" :disabled="!link?.open" @click="ui.pick = group"><Icon name="database" />Choose databases</button>
        <button class="plain withicon" :disabled="!link?.open || db.readOnly" @click="ui.making = { group }"><Icon name="plus" />New database&hellip;</button></div></div>
      <div v-else class="dbnone"><div class="dbrun"><span class="dim">Choose a table on the left, or write a query.</span>
        <button class="solid withicon" @click="openQuery(group)"><Icon name="query" />New query</button></div></div>
    </div>
    <div v-else class="dbcenter"><DatabasePage :group="group" /></div>
  </div>
</template>
