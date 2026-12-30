<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import BackupFields from "./BackupFields.vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import TargetFields from "../database/TargetFields.vue";
import { closeCopy, connectDatabase, nameAt, openTable, planCopy, runCopy, stopCopy, ui, unsavedIn, groupAt, tabsAt } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { isBackup } from "./dbcompare.ts";
import { usePick } from "../database/target.ts";
import type { CopyWish } from "../../../../types/db.ts";

// Where tables are copied to, what is done with those already there, and then
// how far it is.
const c = computed(() => ui.copying), p = usePick(() => c.value, { writable: true });
const on = ref<string[]>([]), to = ref(""), what = ref<CopyWish["what"]>("both"), there = ref<"skip" | "add" | "empty">("skip");
const WHAT = [["both", "Structure and rows"], ["structure", "Structure only"], ["rows", "Rows only"]] as const;
const from = computed(() => (c.value ? { group: c.value.group.id, database: c.value.database, schema: c.value.schema } : null));
const one = computed(() => c.value?.table ?? null);
const has = computed(() => !!one.value && p.objects.some(o => o.name === to.value && o.kind === "table"));
const choices = computed(() => (p.isNew ? [] : one.value ? (what.value === "rows" && has.value ? [["add", "Add to its rows"], ["empty", "Delete its rows first"]] as const : [])
  : what.value === "structure" ? [] : [["skip", "Skip it"], ["add", "Add the rows"], ["empty", "Delete its rows first"]] as const));

watch(c, x => { if (!x) return; on.value = x.tables.map(t => t.name).filter(n => !isBackup(n)); what.value = "both"; there.value = x.table ? "add" : "skip"; });
// A name that is free, when it stays in its own schema.
watch([c, () => p.objects], () => {
  const n = one.value;
  if (!n) return;
  let name = n;
  if (p.itself) for (let i = 1; p.objects.some(o => o.name === name); i++) name = `${n}_copy${i > 1 ? i : ""}`;
  to.value = name;
});
const wish = computed((): CopyWish | null => {
  if (!c.value || !from.value || !p.at) return null;
  return { from: from.value, to: p.at, what: what.value, fresh: p.isNew, tables: one.value ? [{ from: one.value, to: to.value.trim() }] : on.value.map(n => ({ from: n, to: n })),
           there: one.value ? (what.value === "rows" ? (there.value === "empty" ? "empty" : "add") : "stop") : there.value };
});
// In a new database there are no tables to add rows to.
const kinds = computed(() => WHAT.filter(([k]) => k !== "rows" || !p.isNew));
watch(() => p.isNew, x => { if (x && what.value === "rows") what.value = "both"; });
// Only what differs is worth asking for again, and not with every letter.
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => JSON.stringify(wish.value), () => { clearTimeout(timer); if (!c.value || c.value.running || c.value.answer) return; planCopy(null); timer = setTimeout(() => planCopy(wish.value), 200); });

const plan = computed(() => c.value?.plan || null), work = computed(() => plan.value?.tables.filter(t => t.as !== "skip") || []);
const backups = computed(() => work.value.flatMap(t => (t.backup ? [t.backup] : [])));
const pg = computed(() => p.db?.engine === "postgres");
const noteOf = (n: string) => plan.value?.tables.find(t => t.from === n)?.note || "";
const say = computed(() => [...work.value.flatMap(t => t.say.map(x => (one.value ? x : `${t.from}: ${x}`))),
  ...(from.value && what.value !== "structure" && unsavedIn(tabsAt(from.value, work.value.map(t => t.from))) ? ["Your changes that are not saved are not copied."] : [])]);
const sql = computed(() => (plan.value?.sql || []).filter(s => !s.backup || c.value?.backups.includes(s.backup)).map(s => s.text).join("\n"));
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.split("\n"), pg.value ? "pgsql" : "sql").join("\n"));
const all = computed({ get: () => on.value.length === c.value?.tables.length, set: x => { on.value = x ? c.value!.tables.map(t => t.name) : []; } });

const run = computed(() => c.value?.running || null), answer = computed(() => c.value?.answer || null);
const count = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
// The number of rows is a guess of the server's, so it never gets to the end by itself.
const part = computed(() => { const r = run.value; return r ? Math.min(100, (r.nth + (r.about ? Math.min(0.98, r.rows / r.about) : 0)) / Math.max(1, r.of) * 100) : 0; });
const title = computed(() => (answer.value ? ("done" in answer.value ? "Copied" : "failed" in answer.value ? "Not copied" : "Perhaps copied") : run.value ? "Copying" : one.value ? `Copy ${one.value} to` : "Copy tables to"));
const wishTo = computed(() => c.value?.wish?.to || p.at);
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value) n.value++; else closeCopy(); }
function show() {
  const was = wishTo.value, a = answer.value, as = a && "done" in a ? a.done.database : undefined, at = was && as ? { ...was, database: as, schema: pg.value ? was.schema : as } : was, g = at && groupAt(at), name = to.value.trim();
  closeCopy();
  if (at && g) openTable(g, at.database, at.schema, name);
}
</script>

<template>
  <BaseDialog :key="n" id="copyto" keep label="Copy tables" :open="!!c" @close="close">
    <form v-if="c && from" method="dialog" @submit.prevent="runCopy">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ nameAt(from, one) }}</b></dd><dt class="dim">Destination</dt><dd><b v-if="wishTo" class="mono">{{ nameAt(wishTo, one ? to.trim() : null) }}</b></dd></dl>
        <template v-if="run">
          <div class="prog" role="progressbar" :aria-valuenow="Math.round(part)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${part}%` }"></i></div>
          <p class="small dim" role="status">{{ run.stopping ? "Stopping, and taking back what was done\u2026" : run.table ? `${count(run.rows, "row")}${run.about ? ` of about ${run.about.toLocaleString("en")}` : ""} of ${run.table}${run.of > 1 ? `, table ${run.nth + 1} of ${run.of}` : ""}` : "Making the tables\u2026" }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopCopy">Stop</button></div>
        </template>
        <template v-else-if="answer">
          <p v-if="'done' in answer" role="status">{{ what === "structure" ? `${count(answer.done.tables, "table")} made, without rows.` : `${count(answer.done.rows, "row")} in ${count(answer.done.tables, "table")}.` }}
            <template v-if="answer.done.backups.length"><br>Backed up as <b class="mono">{{ answer.done.backups.join(", ") }}</b>.</template></p>
          <div v-else class="dbbad" role="alert">
            <template v-if="'failed' in answer">{{ answer.failed.error }}<pre v-if="answer.failed.detail">{{ answer.failed.detail }}</pre><p v-if="!answer.left.length">Nothing was copied. {{ c.wish?.fresh ? "This copy left no new database behind." : "The destination is as it was." }}</p></template>
            <template v-else>The connection was cut {{ c.wish?.fresh ? "on the way, so OwlShell cannot tell whether the new database and its rows are there." : "while the rows were being kept, so OwlShell cannot tell whether they were." }} Look before you try again.<pre>{{ answer.unsure }}</pre></template>
            <template v-if="answer.left.length"><p>OwlShell could not tidy up. These may still be there, and can be removed with:</p><pre>{{ answer.left.map(x => `${x};`).join("\n") }}</pre></template>
          </div>
          <div class="acts"><button type="button" class="plain" @click="close">Close</button><button v-if="one && 'done' in answer" type="button" class="solid" autofocus @click="show">Open {{ to.trim() }}</button></div>
        </template>
        <template v-else>
          <div v-if="!one" class="matchlist">
            <label class="cb"><input type="checkbox" v-model="all" :indeterminate="on.length > 0 && !all"><span><b>All tables</b></span><small class="dim">{{ on.length }} of {{ c.tables.length }}</small></label>
            <label v-for="t in c.tables" :key="t.name" class="cb"><input type="checkbox" v-model="on" :value="t.name"><span class="mono">{{ t.name }}</span><small class="dim">{{ on.includes(t.name) ? noteOf(t.name) : "" }}</small></label>
          </div>
          <TargetFields :pick="p"><label v-if="one" class="fl wide">Table name<input class="field" v-model="to" autocomplete="off" spellcheck="false"></label></TargetFields>
          <template v-if="p.since !== null">
            <span class="fl">What to copy</span>
            <div class="segmented" role="group" aria-label="What to copy"><button v-for="[k, l] in kinds" :key="k" type="button" class="seg" :class="{ on: what === k }" :aria-pressed="what === k" @click="what = k">{{ l }}</button></div>
            <template v-if="choices.length">
              <span class="fl">{{ one ? `The destination already has ${to}` : "If the destination already has a table" }}</span>
              <div class="segmented" role="group" aria-label="With a table that the destination already has"><button v-for="[k, l] in choices" :key="k" type="button" class="seg" :class="{ on: there === k }" :aria-pressed="there === k" @click="there = k">{{ l }}</button></div>
            </template>
            <BackupFields v-model="c.backups" :list="backups" :pg="pg" :warn="work.some(t => t.as === 'empty') ? 'Rows are deleted first, and not all of these tables are backed up. It cannot be undone.' : ''" />
            <p v-if="plan?.no" class="small brerr" role="status">{{ plan.no }}</p>
            <p v-else-if="!plan && !c.bad" class="small dim" role="status">{{ p.busy || c.planning || wish ? "Looking at both sides\u2026" : p.isNew ? "Give the new database a name." : !p.database ? "No database is chosen for that group yet." : "" }}</p>
            <template v-if="plan && !plan.no">
              <p class="dim small saysum">SQL that will run on <b>{{ wishTo ? nameAt(wishTo) : "" }}</b></p>
              <pre class="savesql" v-html="coloured"></pre>
              <ul v-if="say.length" class="copysay"><li v-for="x in say" :key="x">{{ x }}</li></ul>
              <p class="dim small saysum">{{ what === "rows" ? "" : "Checks, triggers, rights and what a link does on delete are not copied. " }}If it fails or is stopped, {{ p.isNew ? "the new database is removed again" : pg ? "all of it is taken back" : "the new tables are removed again and the rows are taken back" }}.</p>
            </template>
          </template>
          <div v-if="c.bad" class="dbbad shapesay" role="alert">{{ c.bad.error }}<pre v-if="c.bad.detail">{{ c.bad.detail }}</pre></div>
          <div class="acts">
            <button type="button" class="plain" @click="close">Cancel</button>
            <button v-if="p.since === null && p.other" type="button" class="solid withicon" :disabled="p.link?.busy" @click="connectDatabase(p.other)"><Icon :name="p.link?.busy ? 'running' : 'plug'" :class="{ spins: p.link?.busy }" />{{ p.link?.busy ? "Connecting\u2026" : "Connect" }}</button>
            <button v-else class="solid" :disabled="!plan || !!plan.no || c.planning">{{ backups.some(b => c!.backups.includes(b.table)) ? "Back up and copy" : "Copy" }}{{ !one && work.length ? ` ${count(work.length, "table")}` : "" }}</button>
          </div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
