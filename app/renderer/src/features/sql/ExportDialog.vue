<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { changingExport, closeExport, findProgram, nameAt, planExport, planTool, runExport, runTool, showExport, stopExport, stopTool, tabsAt, ui, unsavedIn } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { isBackup, sizeOf } from "./dbcompare.ts";
import type { BackupWish, ExportWish } from "../../../../types/db.ts";
import type { SqlProduct } from "../../../../types/ipc.ts";

// Which tables, how they are written, and what the file will look like. Then
// how far it is.
const x = computed(() => ui.exporting), one = computed(() => x.value?.table ?? null);
const on = ref<string[]>([]), look = ref(""), without = ref<Record<string, string[]>>({}), typed = ref("");
const format = ref<ExportWish["format"]>("sql"), what = ref<ExportWish["what"]>("both"), product = ref<SqlProduct>("PostgreSQL"), drop = ref(false), gzip = ref(false);
const separator = ref(","), nil = ref(""), into = ref(""), every = ref(true), names = ref(true), bom = ref(false), lines = ref(false);
const FORMATS = [["sql", "SQL"], ["csv", "CSV"], ["json", "JSON"]] as const, WHAT = [["both", "Structure and rows"], ["structure", "Structure only"], ["rows", "Rows only"]] as const;
// The program that comes with the database can make the SQL instead. It takes whole tables, for the same engine.
const program = ref(false), noOwners = ref(true), noPrivileges = ref(true), PROGRAMS: Record<SqlProduct, string> = { PostgreSQL: "pg_dump", MariaDB: "mariadb-dump", MySQL: "mysqldump" };
const PRODUCTS: SqlProduct[] = ["PostgreSQL", "MariaDB", "MySQL"], SEPARATORS = [[",", "Comma"], [";", "Semicolon"], ["\t", "Tab"]] as const, NILS = [["", "Nothing"], ["NULL", "NULL"], ["\\N", "\\N"]] as const, LINES = [[false, "One list"], [true, "One row per line"]] as const;

// How the last one was written is as good a guess as any, but for whose SQL it is.
watch(x, v => { if (!v) return; on.value = v.tables.map(t => t.name).filter(n => v.table || !isBackup(n)); look.value = on.value[0] || ""; without.value = {}; product.value = v.product; drop.value = false; what.value = "both"; into.value = ""; every.value = true; typed.value = v.query ?? "";
  if ((v.result || v.query !== null) && format.value === "sql") format.value = "csv"; });      // SQL needs the name of a table first
watch(on, v => { if (!v.includes(look.value)) look.value = v[0] || ""; });
const from = computed(() => (x.value ? { group: x.value.group.id, database: x.value.database, schema: x.value.schema } : null));
// Rows of SQL of your own: a result that is on screen, or SQL typed here that no tab has run. Neither makes a table.
const mine = computed(() => !!x.value && x.value.query !== null), own = computed(() => !!x.value && (!!x.value.result || mine.value));
const wish = computed((): ExportWish | null => (!x.value || !from.value ? null : {
  // In the order of the list, whichever was ticked first.
  from: from.value, tables: x.value.tables.filter(t => on.value.includes(t.name)).map(t => ({ name: t.name, without: without.value[t.name] || [] })), look: look.value || null,
  format: format.value, gzip: gzip.value, what: own.value ? "rows" : what.value, product: product.value, drop: drop.value && what.value !== "rows", separator: separator.value, nil: nil.value, names: names.value, bom: bom.value, lines: lines.value,
  ...(x.value.result ? { result: { ...x.value.result, all: every.value, into: into.value } } : {}),
  ...(x.value.query !== null ? { query: { sql: typed.value, into: into.value } } : {}) }));
const byTool = computed(() => program.value && format.value === "sql" && !own.value), pg = computed(() => x.value?.product === "PostgreSQL");
const toolWish = computed((): BackupWish | null => (!x.value || !byTool.value ? null : {
  from: { group: x.value.group.id, database: x.value.database }, tables: { schema: x.value.schema, names: x.value.tables.map(t => t.name).filter(n => on.value.includes(n)) },
  format: "sql", what: what.value, gzip: gzip.value, drop: drop.value && what.value !== "rows", owners: !noOwners.value, privileges: !noPrivileges.value }));
const again = () => { if (toolWish.value) planTool(toolWish.value); else if (wish.value) planExport(wish.value); };
const choose = async () => { if (await findProgram()) again(); };
let timer: ReturnType<typeof setTimeout> | undefined, was = "";
watch(() => JSON.stringify(toolWish.value || wish.value), () => {
  clearTimeout(timer);
  if (!x.value) return;
  const slow = typed.value !== was;      // its columns have to be read from the server again
  was = typed.value;
  changingExport();
  timer = setTimeout(again, slow ? 700 : 150);
});

const plan = computed(() => (byTool.value ? null : x.value?.plan || null)), tool = computed(() => (byTool.value ? x.value?.tool || null : null)), seen = computed(() => plan.value?.tables.find(t => t.name === look.value) || null);
const kept = computed(() => plan.value?.kept || null);
const source = computed(() => (!x.value || !from.value ? "" : own.value ? `${x.value.table} in ${x.value.group.name}.${x.value.database}` : nameAt(from.value, one.value)));
const structure = computed(() => !own.value && format.value === "sql" && what.value === "structure");
const all = computed({ get: () => on.value.length === x.value?.tables.length, set: v => { on.value = v ? x.value!.tables.map(t => t.name) : []; } });
const left = (n: string) => (without.value[n] || []).length;
function column(c: string) {
  const was = without.value[look.value] || [];
  without.value = { ...without.value, [look.value]: was.includes(c) ? was.filter(n => n !== c) : [...was, c] };
}
const count = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
const about = (n: number | null) => (n === null ? "" : `about ${count(n, "row")}`);
// Null when the server says it of none of them.
const size = computed(() => { const b = (plan.value?.tables || []).map(t => t.bytes).filter(n => n !== null); return b.length ? b.reduce((s, n) => s + n, 0) : null; });
// What is so of several tables is said once.
const say = computed(() => [...[...Map.groupBy((plan.value?.tables || []).flatMap(t => t.say.map(s => ({ s, name: t.name }))), v => v.s)].map(([s, v]) => (one.value ? s : `${v.slice(0, 3).map(t => t.name).join(", ")}${v.length > 3 ? ` and ${v.length - 3} more` : ""}: ${s}`)),
  ...(from.value && !structure.value && unsavedIn(tabsAt(from.value, on.value)) ? ["Your changes that are not saved are not included."] : [])]);
const toolSay = computed(() => [...(tool.value?.say || []), ...(pg.value && (one.value || !all.value) ? ["A table that these link to, and that is not in the file, has to be there already when it is put back."] : []),
  ...(from.value && what.value !== "structure" && unsavedIn(tabsAt(from.value, on.value)) ? ["Your changes that are not saved are not included."] : [])]);
const log = ref<HTMLElement | null>(null);
watch(() => x.value?.busy?.lines.length, async () => { await nextTick(); if (log.value) log.value.scrollTop = log.value.scrollHeight; });
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => { const l = (plan.value?.sample || "").split("\n"); return highlightLines(l, format.value === "csv" ? "" : format.value === "json" ? "json" : product.value === "PostgreSQL" ? "pgsql" : "sql").join("\n"); });

const run = computed(() => x.value?.running || null), done = computed(() => x.value?.answer || null);
// The number of rows is a guess of the server's, so it never gets to the end by itself.
const part = computed(() => { const r = run.value; return r ? Math.min(100, (r.nth + (r.about ? Math.min(0.98, r.rows / r.about) : 0)) / Math.max(1, r.of) * 100) : 0; });
// Of SQL of your own nobody knows how many rows there are, so there is nothing to measure: the count below says how far it is.
const measured = computed(() => { const r = run.value; return !!r && (r.about !== null || r.of > 1); });
const bytes = (n: number) => (n < 1024 ? count(n, "byte") : n < 1024 ** 2 ? `${Math.round(n / 1024).toLocaleString("en")} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB` : `${(n / 1024 ** 3).toLocaleString("en", { maximumFractionDigits: 2 })} GB`);
const total = computed(() => (done.value?.tables || []).reduce((s, t) => s + (t.rows || 0), 0));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (run.value || x.value?.asking) n.value++; else closeExport(); }
</script>

<template>
  <BaseDialog :key="n" id="exporting" keep label="Export" :open="!!x" @close="close">
    <form v-if="x && from" method="dialog" :class="{ small: run || done || x.busy || x.saved }" @submit.prevent="byTool ? runTool() : runExport()">
      <div class="dhead"><h2>{{ done || x.saved ? "Exported" : run || x.busy ? "Exporting" : one ? `Export ${one}` : "Export tables" }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><dt class="dim">Source</dt><dd><b class="mono">{{ source }}</b></dd></dl>
        <template v-if="x.busy">
          <pre ref="log" class="savesql nativelog" role="log">{{ x.busy.lines.join("\n") || "\u2026" }}</pre>
          <div class="acts"><button type="button" class="plain" :disabled="x.busy.stopping" @click="stopTool">{{ x.busy.stopping ? "Stopping\u2026" : "Stop" }}</button></div>
        </template>
        <template v-else-if="x.saved">
          <p role="status">{{ count(on.length, "table") }}, {{ bytes(x.saved.bytes) }}. Saved to<br><b class="mono exportpath">{{ x.saved.path }}</b></p>
          <div class="acts"><button type="button" class="plain" @click="showExport">Show in folder</button><button type="button" class="solid" autofocus @click="close">Close</button></div>
        </template>
        <template v-else-if="run">
          <div v-if="measured" class="prog" role="progressbar" :aria-valuenow="Math.round(part)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${part}%` }"></i></div>
          <p class="small dim" role="status">{{ run.stopping ? "Stopping, and removing the unfinished file\u2026" : `${count(run.rows, "row")}${run.about ? ` of about ${run.about.toLocaleString("en")}` : ""} of ${run.table}${run.of > 1 ? `, table ${run.nth + 1} of ${run.of}` : ""}` }}</p>
          <div class="acts"><button type="button" class="plain" :disabled="run.stopping" @click="stopExport">Stop</button></div>
        </template>
        <template v-else-if="done">
          <p role="status">{{ structure ? `The structure of ${count(done.tables.length, "table")}` : `${count(total, "row")}${done.tables.length > 1 ? ` of ${count(done.tables.length, "table")}` : ""}` }}, {{ bytes(done.bytes) }}. Saved to<br><b class="mono exportpath">{{ done.path }}</b></p>
          <div v-if="done.tables.length > 1" class="matchlist"><div v-for="t in done.tables" :key="t.name" class="exportrow"><span class="mono">{{ t.file || t.name }}</span><small class="dim">{{ t.rows === null ? "structure" : count(t.rows, "row") }}</small></div></div>
          <div class="acts"><button type="button" class="plain" @click="showExport">Show in folder</button><button type="button" class="solid" autofocus @click="close">Close</button></div>
        </template>
        <template v-else>
          <div class="exportpanes">
            <div>
              <template v-if="mine">
                <label class="fl" for="exportsql">SQL of your own</label>
                <textarea id="exportsql" class="field exportsql mono" v-model="typed" rows="6" autocomplete="off" spellcheck="false" autocapitalize="off"
                          placeholder="SELECT &hellip;" aria-describedby="exportsqlsay"></textarea>
                <p id="exportsqlsay" class="dim small saysum">One query that only reads. Its rows go straight into the file and are never shown here, so there is no limit on how many it may give.</p>
              </template>
              <div v-if="!one" class="matchlist">
                <label class="cb"><input type="checkbox" v-model="all" :indeterminate="on.length > 0 && !all"><span><b>All tables</b></span><small class="dim">{{ on.length }} of {{ x.tables.length }}</small></label>
                <label v-for="t in x.tables" :key="t.name" class="cb"><input type="checkbox" v-model="on" :value="t.name"><span class="mono">{{ t.name }}</span><small class="dim">{{ !byTool && left(t.name) ? `${count(left(t.name), "column")} left out` : about(t.rows) }}</small></label>
              </div>
              <template v-if="kept?.capped && kept.again">
                <span class="fl">Rows</span>
                <div class="segmented" role="group" aria-label="Rows"><button type="button" class="seg" :class="{ on: every }" :aria-pressed="every" @click="every = true">All, run it again</button><button type="button" class="seg" :class="{ on: !every }" :aria-pressed="!every" @click="every = false">The first {{ kept.total.toLocaleString("en") }}</button></div>
              </template>
              <span class="fl">File type</span>
              <div class="segmented" role="group" aria-label="File type"><button v-for="[k, l] in FORMATS" :key="k" type="button" class="seg" :autofocus="format === k" :class="{ on: format === k }" :aria-pressed="format === k" @click="format = k">{{ l }}</button></div>
              <label v-if="own && format === 'sql'" class="fl">Table that the rows are for<input class="field" v-model="into" placeholder="Its name" autocomplete="off" spellcheck="false"></label>
              <template v-else-if="format === 'sql'">
                <span class="fl">Made by</span>
                <div class="segmented" role="group" aria-label="Made by"><button type="button" class="seg" :class="{ on: !program }" :aria-pressed="!program" @click="program = false">OwlShell</button><button type="button" class="seg" :class="{ on: program }" :aria-pressed="program" @click="program = true">{{ PROGRAMS[x.product] }}</button></div>
                <span class="fl">What to export</span>
                <div class="segmented" role="group" aria-label="What to export"><button v-for="[k, l] in WHAT" :key="k" type="button" class="seg" :class="{ on: what === k }" :aria-pressed="what === k" @click="what = k">{{ l }}</button></div>
                <template v-if="!program"><span class="fl">Write it for</span>
                <div class="segmented" role="group" aria-label="Write it for"><button v-for="p in PRODUCTS" :key="p" type="button" class="seg" :class="{ on: product === p }" :aria-pressed="product === p" @click="product = p">{{ p }}</button></div></template>
                <label v-if="what !== 'rows'" class="cb"><input type="checkbox" v-model="drop"><span>Drop each table first, if it is there</span></label>
                <template v-if="program && pg"><label class="cb"><input type="checkbox" v-model="noOwners"><span>Leave out owners</span></label>
                  <label class="cb"><input type="checkbox" v-model="noPrivileges"><span>Leave out privileges</span></label></template>
              </template>
              <template v-else-if="format === 'csv'">
                <span class="fl">Between values</span>
                <div class="segmented" role="group" aria-label="Between values"><button v-for="[k, l] in SEPARATORS" :key="l" type="button" class="seg" :class="{ on: separator === k }" :aria-pressed="separator === k" @click="separator = k">{{ l }}</button></div>
                <span class="fl">NULL is written as</span>
                <div class="segmented" role="group" aria-label="NULL is written as"><button v-for="[k, l] in NILS" :key="l" type="button" class="seg" :class="{ on: nil === k }" :aria-pressed="nil === k" @click="nil = k">{{ l }}</button></div>
                <label class="cb"><input type="checkbox" v-model="names"><span>Column names in the first row</span></label>
                <label class="cb"><input type="checkbox" v-model="bom"><span>Mark as UTF-8, so Excel shows accents</span></label>
              </template>
              <template v-else>
                <span class="fl">Shape</span>
                <div class="segmented" role="group" aria-label="Shape"><button v-for="[k, l] in LINES" :key="l" type="button" class="seg" :class="{ on: lines === k }" :aria-pressed="lines === k" @click="lines = k">{{ l }}</button></div>
              </template>
              <label class="cb"><input type="checkbox" v-model="gzip"><span>Compress (.gz)</span></label>
            </div>
            <div>
              <label v-if="!byTool && !one && on.length > 1" class="fl">Columns and sample of<select class="field" v-model="look"><option v-for="t in on" :key="t">{{ t }}</option></select></label>
              <template v-if="seen">
                <span class="fl">Columns to include</span>
                <div class="exportcols"><button v-for="c in seen.columns" :key="c" type="button" class="seg" :class="{ on: !(without[look] || []).includes(c) }" :aria-pressed="!(without[look] || []).includes(c)" @click="column(c)">{{ c }}</button></div>
              </template>
              <template v-if="byTool">
                <p v-if="!tool && !x.bad" class="small dim" role="status">Looking for the program&hellip;</p>
                <div v-if="tool?.no" class="dbbad" role="alert">{{ tool.no }}
                  <div v-if="tool.missing" class="acts nativefind"><button type="button" class="plain" :disabled="x.planning" @click="again">Look again</button><button type="button" class="plain" @click="choose">Choose it&hellip;</button></div></div>
                <template v-else-if="tool">
                  <span class="fl">This will run, version {{ tool.version }}</span>
                  <pre class="savesql nativecmd" :class="{ dim: x.planning }">{{ tool.command }}</pre>
                  <p class="dim small saysum">OwlShell fills in &hellip;: the file, and a private connection that is only open while it runs. The password is not in it.</p>
                  <ul v-if="toolSay.length" class="copysay"><li v-for="s in toolSay" :key="s">{{ s }}</li></ul>
                </template>
              </template>
              <p v-else-if="plan?.no && !x.planning" class="small brerr" role="status">{{ plan.no }}</p>
              <p v-else-if="!plan && !x.bad" class="small dim" role="status">{{ mine ? "Reading what your SQL gives\u2026" : "Reading the tables\u2026" }}</p>
              <template v-if="plan && !plan.no">
                <span class="fl">{{ format === "sql" && on.length > 1 ? "Its part of the file" : "What the file will look like" }}</span>
                <pre class="savesql" :class="{ dim: x.planning }" v-html="coloured"></pre>
                <ul v-if="say.length" class="copysay"><li v-for="s in say" :key="s">{{ s }}</li></ul>
              </template>
            </div>
          </div>
          <p v-if="plan && !plan.no" class="dim small saysum">{{ plan.files > 1 ? `${count(plan.files, "file")} in a new folder, ` : "" }}<b class="mono">{{ plan.name }}</b>{{ structure || size === null ? "" : `. ${plan.tables.length > 1 ? "The tables take" : "The table takes"} ${sizeOf(size)} in the database` }}.
            {{ format === "sql" && !own && what !== "rows" ? "Checks, triggers, rights, links of several columns and what a link does on delete are not included." : "" }}</p>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button type="button" class="plain" :disabled="x.asking" @click="close">Cancel</button>
            <button class="solid" :disabled="byTool ? !tool || !!tool.no || x.planning || x.asking : !plan || !!plan.no || x.planning || x.asking">{{ x.asking ? "Exporting\u2026" : "Choose where to save\u2026" }}</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
