<script setup lang="ts">
import { computed, ref } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import NewTableFields from "./NewTableFields.vue";
import { closeShape, sqlOf, isWhole, fullName, runShape, state, stopShape, structureOf, ui } from "../../store.ts";
import { lost, missing } from "./dbshape.ts";
import { highlightLines } from "../../shared/hl.ts";

// One thing of a database: added, changed or removed, with its SQL as you type.
const s = computed(() => ui.shaping);
const db = computed(() => sqlOf(s.value?.group));
const via = computed(() => (db.value?.via ? ` through ${state.servers.find(x => x.id === db.value?.via)?.name || "a server that is gone"}` : ""));
const made = computed(() => (s.value ? (s.value.tab && structureOf(s.value.tab)?.made) || null : null));
const column = computed(() => (s.value?.to.what === "column" ? s.value.to : null));
const index = computed(() => (s.value?.to.what === "index" ? s.value.to : null));
const drop = computed(() => (s.value?.to.what === "drop" ? s.value.to : null));
const view = computed(() => (s.value?.to.what === "view" ? s.value.to : null));
const sequence = computed(() => (s.value?.to.what === "sequence" ? s.value.to : null));
const table = computed(() => (s.value?.to.what === "table" ? s.value.to : null));
const stored = computed(() => !!s.value?.made && "material" in s.value.made);
const numbers = computed(() => (s.value?.made && "step" in s.value.made ? s.value.made : null));
const paint = (t: string) => highlightLines(t.split("\n"), db.value?.engine === "postgres" ? "pgsql" : "sql").join("\n");
// Left alone it is null, and the sequence goes on from wherever it is by then.
const next = computed({ get: () => sequence.value?.next ?? numbers.value?.next ?? "",
                        set: v => { if (sequence.value) sequence.value.next = numbers.value && v.trim() === numbers.value.next ? null : v.trim(); } });
const old = computed(() => made.value?.columns.find(c => c.name === column.value?.was) || null);
const odd = computed(() => made.value?.indexes.find(i => i.name === index.value?.was && !i.columns) || null);
const methods = computed(() => [...new Set([...(made.value?.methods || []), ...(index.value ? [index.value.method] : [])])]);
// Only these can be unique, on any of the engines.
const canUnique = computed(() => !!index.value && /^(btree|hash)$/.test(index.value.method) && (db.value?.engine === "mariadb" || index.value.method === "btree"));
// All of a table, or all that is in it.
const whole = computed(() => (s.value && isWhole(s.value.to) && s.value.to.what !== "table" ? s.value.to : null));
const verb = computed(() => (whole.value ? (drop.value ? "Drop" : "Truncate") : "Remove"));
const kind = computed(() => (drop.value ? drop.value.kind : s.value?.to.what) || "");
const LOST: Record<string, string> = { column: "Its values are deleted from every row. This cannot be undone.", index: "No data is lost, but searches that use it may get slower.",
                                       view: "The tables it reads from are not touched.", sequence: "Anything that takes numbers from it will stop working." };
const title = computed(() => {
  const x = s.value;
  if (!x) return "";
  if (x.to.what === "truncate") return `Truncate table ${x.to.name}?`;
  return drop.value ? `${verb.value} ${kind.value} ${drop.value.name}?` : x.look ? `Sequence ${x.to.name}` : x.to.what !== "drop" && x.to.was !== null ? `Edit ${kind.value} ${x.to.was}` : `New ${kind.value} in ${x.tab?.name || (x.schema === "public" ? x.database : x.schema)}`;
});
const text = computed(() => { const q = s.value?.plan?.sql.map(x => `${x};`) || []; return (q.length > 1 && db.value?.engine === "postgres" ? ["BEGIN;", ...q, "COMMIT;"] : q).join("\n"); });
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(text.value.split("\n"), db.value?.engine === "postgres" ? "pgsql" : "sql").join("\n"));
const can = computed(() => !!s.value?.plan?.sql.length && !s.value.plan.no && !s.value.busy && !s.value.over);

function pick(name: string) {
  const all = index.value?.columns;
  if (!all) return;
  const at = all.indexOf(name);
  if (at < 0) all.push(name); else all.splice(at, 1);
}
function method(e: Event) {
  if (!index.value) return;
  index.value.method = (e.target as HTMLSelectElement).value;
  if (!canUnique.value) index.value.unique = false;
}
// While it runs there is an answer to wait for, so Escape brings it back.
const n = ref(0);
function close() { if (s.value?.busy) n.value++; else closeShape(); }
</script>

<template>
  <BaseDialog :key="n" id="shape" keep :label="title" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="runShape">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <fieldset class="srvform" :disabled="s.busy || s.look">
          <template v-if="column">
            <label class="fl">Name<input class="field" v-model="column.name" autofocus autocomplete="off" spellcheck="false"></label>
            <label class="fl">Type<input class="field" v-model="column.type" list="dbtypes" autocomplete="off" spellcheck="false"></label>
            <datalist id="dbtypes"><option v-for="x in made?.types" :key="x" :value="x" /></datalist>
            <label class="fl wide">Default, as SQL
              <input class="field" v-model="column.default" :disabled="old?.auto" :placeholder="old?.auto ? 'The database numbers it' : `none, or 'pending', 0, now()`" autocomplete="off" spellcheck="false"></label>
            <label class="cb wide"><input type="checkbox" v-model="column.nullable" :disabled="old?.key"><span>Nullable: it can be left empty{{ old?.key ? ", which a primary key cannot" : "" }}</span></label>
          </template>
          <template v-if="index">
            <p v-if="odd" class="dim small wide saysum">There is more to this index than this form has, so only its name can be changed here: <span class="mono">{{ odd.shown }}</span></p>
            <div v-else class="wide ixcols" role="group" aria-label="Columns, in the order you choose them">
              <span class="fl">Columns, in the order you choose them</span>
              <button v-for="c in made?.columns" :key="c.name" type="button" class="plain" :aria-pressed="!!index.columns?.includes(c.name)" @click="pick(c.name)">
                {{ index.columns?.includes(c.name) ? `${index.columns.indexOf(c.name) + 1}. ` : "" }}{{ c.name }}</button>
            </div>
            <label class="fl">Name<input class="field" v-model="index.name" :autofocus="index.was !== null" autocomplete="off" spellcheck="false" @input="s.auto = false"></label>
            <label class="fl">Method<select class="field" :value="index.method" :disabled="!!odd" @change="method"><option v-for="m in methods" :key="m">{{ m }}</option></select></label>
            <label class="cb wide"><input type="checkbox" v-model="index.unique" :disabled="!!odd || !canUnique"><span>Unique: no two rows may have the same value</span></label>
          </template>
          <template v-if="view">
            <label class="fl wide">Name<input class="field" v-model="view.name" autofocus autocomplete="off" spellcheck="false"></label>
            <div class="wide"><span class="fl qlabel">Query</span>
              <p v-if="stored" class="dim small saysum">The rows of this view are stored, so only its name can be changed here.</p>
              <div v-else class="sqled viewsql"><CodeEditor v-model="view.query" label="Query of the view" :paint="paint" /></div></div>
          </template>
          <template v-if="sequence">
            <label class="fl wide">Name<input class="field" v-model="sequence.name" autofocus autocomplete="off" spellcheck="false"></label>
            <label class="fl">Next value<input class="field" v-model="next" inputmode="numeric" autocomplete="off" :placeholder="numbers ? 'You may not see it' : ''"></label>
            <label class="fl">Step<input class="field" v-model.trim="sequence.step" inputmode="numeric" autocomplete="off"></label>
            <label class="fl">Lowest<input class="field" v-model.trim="sequence.min" inputmode="numeric" placeholder="no limit" autocomplete="off"></label>
            <label class="fl">Highest<input class="field" v-model.trim="sequence.max" inputmode="numeric" placeholder="no limit" autocomplete="off"></label>
            <label class="cb wide"><input type="checkbox" v-model="sequence.cycle"><span>Start again after the highest</span></label>
            <p v-if="numbers?.ahead" class="dim small wide saysum">The server has put numbers aside up to the next value, so it can still give some below it first.</p>
            <p v-if="numbers?.owner" class="dim small wide saysum">Used by {{ numbers.owner }}</p>
          </template>
          <NewTableFields v-if="table && s.blank" class="wide" :to="table" :blank="s.blank" />
        </fieldset>
        <p v-if="whole && !s.plan?.no" class="saysum">{{ lost(!!drop, s.rows) }}<span v-if="s.counting" class="dim"> Counting them…</span><b v-if="s.unsaved"> You also have changes here that are not saved.</b></p>
        <p v-else-if="drop && !whole" class="saysum">{{ LOST[drop.kind] }}</p>

        <template v-if="!s.look">
        <p class="dim small saysum">SQL that will run on <b>{{ fullName(s.group) }}</b> ({{ s.database }} at {{ db?.host }}{{ via }})</p>
        <pre v-if="text" class="savesql" v-html="coloured"></pre>
        <pre v-else class="savesql dim">{{ s.asking ? "\u2026" : s.bad ? "" : missing(s.to) || "Nothing changed yet." }}</pre>
        <p v-if="s.plan?.no" class="small brerr shapesay" role="status">{{ s.plan.no }}</p>
        <p v-for="x in s.plan?.sql.length ? s.plan.notes : []" :key="x" class="small shapesay">{{ x }}</p>
        <div v-if="s.bad" class="dbbad shapesay" role="alert">{{ s.bad.error }}<pre v-if="s.bad.detail">{{ s.bad.detail }}</pre></div>
        </template>
        <p v-else class="dim small saysum">This group is read-only.</p>
        <div class="acts">
          <button v-if="s.busy" type="button" class="plain" @click="stopShape">Stop</button>
          <button type="button" class="plain" :autofocus="!!drop || !!whole" :disabled="s.busy" @click="close">{{ s.over || s.look ? "Close" : "Cancel" }}</button>
          <button v-if="!s.over && !s.look" class="solid" :disabled="!can">{{ s.busy ? "Running\u2026" : whole ? `${verb} table` : drop ? `Remove ${drop.kind}` : table ? "Create table" : "Run" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
