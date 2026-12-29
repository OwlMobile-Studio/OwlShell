<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { ui, sqlOf, dropLostRows, editsOf, fullName, saveRows, state } from "../../store.ts";
import { summary } from "./dbedits.ts";
import { highlightLines } from "../../shared/hl.ts";

// The SQL that saves rows, before it runs. What is shown is what main keeps
// and runs, and never something put together twice.
const s = computed(() => ui.saving);
const db = computed(() => sqlOf(s.value?.group));
const via = computed(() => (db.value?.via ? ` through ${state.servers.find(x => x.id === db.value?.via)?.name || "a server that is gone"}` : ""));
const rows = computed(() => { const e = s.value && editsOf(s.value.tab); return e ? summary(e) : ""; });
const text = computed(() => { const r = s.value?.review; return !r ? "" : (r.atomic ? ["BEGIN;", ...r.sql, "COMMIT;"] : r.sql).join("\n"); });
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => (text.value && text.value.length < 128 * 1024 ? highlightLines(text.value.split("\n"), db.value?.engine === "postgres" ? "pgsql" : "sql").join("\n") : null));
const copy = () => navigator.clipboard.writeText(text.value).catch(() => alert("That could not be copied."));

// The SQL comes after the dialog, and by then something else has the keyboard.
const go = ref<HTMLButtonElement | null>(null);
watch(() => s.value?.review, async r => { if (r) { await nextTick(); go.value?.focus(); } });

// While it is saving there is an answer to wait for, so Escape brings it back.
const n = ref(0);
function close() {
  if (s.value?.busy && s.value.review) n.value++;
  else ui.saving = null;
}
</script>

<template>
  <BaseDialog :key="n" id="saverows" keep label="Save changes" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="saveRows">
      <div class="dhead"><h2>Save changes to {{ s.tab.name }}?</h2></div>
      <div class="dbody">
        <p v-if="rows && !s.again" class="saysum">Rows: {{ rows }}.</p>
        <p v-if="s.review && !s.again" class="dim saysum">This SQL will run on <b>{{ fullName(s.group) }}</b> ({{ s.tab.database }} at {{ db?.host }}{{ via }}).
          <template v-if="s.review.atomic">If any part fails, nothing is saved.</template></p>
        <p v-if="s.review && !s.review.atomic && !s.again" class="dbbad saysum">This table cannot take anything back. If a part fails, what ran before it stays.</p>
        <div v-if="s.bad" class="dbbad saysum" role="alert">{{ s.bad.error }}<pre v-if="s.bad.detail">{{ s.bad.detail }}</pre><pre v-if="s.bad.sql">{{ s.bad.sql }}</pre>
          <p v-if="s.changed" class="small">What is different is marked in the table where you changed the same value. Look at it, and save again.</p>
          <p v-if="s.lost" class="small">A row that is not there any more cannot be saved.</p></div>
        <template v-if="text && !s.again">
          <pre v-if="coloured !== null" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql">{{ text }}</pre>
        </template>
        <p v-else-if="s.busy" class="dim" role="status">Reading&hellip;</p>
        <div class="acts">
          <button v-if="text && !s.again" type="button" class="plain withicon" style="margin-right:auto" @click="copy"><Icon name="copy" />Copy SQL</button>
          <button v-if="s.lost" type="button" class="plain" style="margin-right:auto" @click="dropLostRows">Leave {{ s.lost === 1 ? "that row" : "those rows" }} out</button>
          <button type="button" class="plain" :disabled="s.busy && !!s.review" @click="close">{{ s.again || !s.review ? "Close" : "Cancel" }}</button>
          <button v-if="s.review && !s.again" ref="go" class="solid withicon" :disabled="s.busy"><Icon name="play" />{{ s.busy ? "Saving\u2026" : "Run and save" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
