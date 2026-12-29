<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { closeNative, countDocEdits, sqlOf, findProgram, planNative, runNative, showExport, stopNative, ui, unsavedIn } from "../../store.ts";
import type { BackupWish } from "../../../../types/db.ts";

// A whole database into a file, or a backup back into one, by the program that
// comes with it. The command is shown first, and then what the program says.
const x = computed(() => ui.native), back = computed(() => x.value?.kind === "restore"), plan = computed(() => x.value?.plan || null), pg = computed(() => sqlOf(x.value?.group)?.engine === "postgres"), mongo = computed(() => !!x.value && !sqlOf(x.value.group));
const format = ref<BackupWish["format"]>("archive"), what = ref<BackupWish["what"]>("both"), gzip = ref(false), drop = ref(false), noOwners = ref(true), noPrivileges = ref(true), replace = ref(false), source = ref<string | undefined>();
const FORMATS = [["archive", "Archive (.dump)"], ["sql", "SQL (.sql)"]] as const, WHAT = [["both", "Structure and rows"], ["structure", "Structure only"], ["rows", "Rows only"]] as const;
const sql = computed(() => !pg.value || format.value === "sql");
watch(x, v => { if (v) { what.value = "both"; drop.value = replace.value = false; source.value = undefined; noOwners.value = noPrivileges.value = true; } }, { flush: "sync" });
const again = () => planNative({ format: sql.value ? "sql" : "archive", what: what.value, gzip: gzip.value, drop: drop.value, owners: !noOwners.value, privileges: !noPrivileges.value, replace: replace.value, source: source.value });
watch(() => x.value && JSON.stringify([x.value.group.id, x.value.database, sql.value, what.value, gzip.value, drop.value, noOwners.value, noPrivileges.value, replace.value, source.value]), v => { if (v) again(); });
const choose = async () => { if (await findProgram()) again(); };
const num = (n: number) => n.toLocaleString("en"), bytes = (n: number) => (n < 1024 ? `${num(n)} bytes` : n < 1024 ** 2 ? `${num(Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toLocaleString("en", { maximumFractionDigits: 1 })} MB` : `${(n / 1024 ** 3).toLocaleString("en", { maximumFractionDigits: 2 })} GB`);
const unsaved = computed(() => !!x.value && !back.value && (mongo.value ? x.value.group.tabs.some(t => t.kind === "docs" && t.database === x.value!.database && countDocEdits(t.id) > 0) : unsavedIn(x.value.group.tabs.filter(t => t.kind === "table" && t.database === x.value!.database)) > 0));
const title = computed(() => (x.value?.done ? (back.value ? "Restored" : "Backed up") : x.value?.busy ? (back.value ? "Restoring" : "Backing up") : back.value ? "Restore backup" : `Back up ${x.value?.database}`));
const log = ref<HTMLElement | null>(null);
watch(() => x.value?.lines.length, async () => { await nextTick(); if (log.value) log.value.scrollTop = log.value.scrollHeight; });
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (x.value?.busy) n.value++; else closeNative(); }
</script>

<template>
  <BaseDialog :key="n" id="native" keep label="Back up or restore" :open="!!x" @close="close">
    <form v-if="x" method="dialog" @submit.prevent="runNative">
      <div class="dhead"><h2>{{ title }}</h2></div>
      <div class="dbody">
        <dl class="copyends"><template v-if="back"><dt class="dim">File</dt><dd><b class="mono">{{ x.file }}</b> <span v-if="plan?.bytes" class="dim">{{ bytes(plan.bytes) }}</span></dd></template><dt class="dim">Database</dt><dd><b class="mono">{{ x.group.name }} / {{ x.database }}</b></dd></dl>
        <template v-if="x.busy">
          <pre ref="log" class="savesql nativelog" role="log">{{ x.lines.join("\n") || "\u2026" }}</pre>
          <div class="acts"><button type="button" class="plain" :disabled="x.busy.stopping" @click="stopNative">{{ x.busy.stopping ? "Stopping\u2026" : "Stop" }}</button></div>
        </template>
        <template v-else-if="x.done">
          <p v-if="back" role="status">The backup is in {{ x.database }}.</p>
          <p v-else role="status">{{ bytes(x.done.bytes) }}. Saved to<br><b class="mono exportpath">{{ x.done.path }}</b></p>
          <div class="acts"><button v-if="!back" type="button" class="plain" @click="showExport">Show in folder</button><button type="button" class="solid" autofocus @click="close">Close</button></div>
        </template>
        <template v-else>
          <template v-if="!back">
            <template v-if="pg"><span class="fl">File type</span>
              <div class="segmented" role="group" aria-label="File type"><button v-for="[k, l] in FORMATS" :key="k" type="button" class="seg" :class="{ on: format === k }" :aria-pressed="format === k" @click="format = k">{{ l }}</button></div></template>
            <template v-if="!mongo"><span class="fl">What to save</span>
            <div class="segmented" role="group" aria-label="What to save"><button v-for="[k, l] in WHAT" :key="k" type="button" class="seg" :class="{ on: what === k }" :aria-pressed="what === k" @click="what = k">{{ l }}</button></div></template>
            <template v-if="sql">
              <label class="cb"><input type="checkbox" v-model="gzip"><span>Compress (.gz)</span></label>
              <label v-if="what !== 'rows' && !mongo" class="cb"><input type="checkbox" v-model="drop"><span>Drop each table first when it is put back</span></label>
              <template v-if="pg"><label class="cb"><input type="checkbox" v-model="noOwners"><span>Leave out owners</span></label>
                <label class="cb"><input type="checkbox" v-model="noPrivileges"><span>Leave out privileges</span></label></template>
            </template>
          </template>
          <template v-else>
            <template v-if="plan?.kinds"><p v-if="plan.server" class="dim small saysum">From {{ mongo ? "MongoDB" : "PostgreSQL" }} {{ plan.server }}{{ mongo && plan.sources?.length === 1 ? `, the database ${plan.source}` : "" }}</p>
              <ul class="scriptkinds"><li v-for="k in plan.kinds" :key="k.name"><span class="mono">{{ k.name }}</span> <span class="dim">{{ num(k.count) }}</span></li></ul></template>
            <label v-if="(plan?.sources?.length || 0) > 1" class="fl">Which database of the backup<select class="field" :value="plan!.source" @change="source = ($event.target as HTMLSelectElement).value"><option v-for="s in plan!.sources" :key="s">{{ s }}</option></select></label>
            <label class="cb"><input type="checkbox" v-model="replace"><span>Replace what is already there</span></label>
            <template v-if="!mongo"><label class="cb"><input type="checkbox" v-model="noOwners"><span>Leave out owners</span></label>
            <label class="cb"><input type="checkbox" v-model="noPrivileges"><span>Leave out privileges</span></label></template>
          </template>
          <p v-if="!plan && !x.bad" class="small dim" role="status">Looking for the program&hellip;</p>
          <div v-if="plan?.no" class="dbbad saysum" role="alert">{{ plan.no }}
            <div v-if="plan.missing" class="acts nativefind"><button type="button" class="plain" :disabled="x.planning" @click="again">Look again</button><button type="button" class="plain" @click="choose">Choose it&hellip;</button></div></div>
          <template v-else-if="plan">
            <p class="dim small saysum">This will run, version {{ plan.version }}. OwlShell fills in &hellip;: {{ back ? "" : "the file, and " }}a private connection that is only open while it runs. The password is not in it.</p>
            <pre class="savesql nativecmd" :class="{ dim: x.planning }">{{ plan.command }}</pre>
            <ul v-if="plan.say.length || unsaved" class="copysay"><li v-for="s in plan.say" :key="s">{{ s }}</li><li v-if="unsaved">Your changes that are not saved are not included.</li></ul>
            <p v-if="back" class="dim small saysum">{{ mongo ? "MongoDB cannot take this back. If something fails, or you stop it, what was put back before that stays." : "All of it runs as one transaction. If something fails, or you stop it, nothing is kept." }}</p>
          </template>
          <div v-if="x.bad" class="dbbad shapesay" role="alert">{{ x.bad.error }}<pre v-if="x.bad.detail">{{ x.bad.detail }}</pre></div>
          <div class="acts"><button type="button" class="plain" @click="close">Cancel</button><button class="solid" :disabled="!plan || !!plan.no || x.planning">{{ back ? "Restore" : "Choose where to save\u2026" }}</button></div>
        </template>
      </div>
    </form>
  </BaseDialog>
</template>
