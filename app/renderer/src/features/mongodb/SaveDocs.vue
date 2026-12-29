<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { databaseOf, dropLostDocs, fullName, saveDocs, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { hostName } from "../database/databases.ts";

// What saves documents, before it runs. The process with the connection made it, keeps
// it, and runs that and nothing else.
const s = computed(() => ui.docSaving);
const text = computed(() => s.value?.review?.commands.join("\n\n") || "");
const coloured = computed(() => (text.value && text.value.length < 128 * 1024 ? highlightLines(text.value.split("\n"), "javascript").join("\n") : null));
const copy = () => navigator.clipboard.writeText(text.value).catch(() => alert("That could not be copied."));
const many = computed(() => (s.value?.review?.commands.length || 0) > 1);
const go = ref<HTMLButtonElement | null>(null);
watch(() => s.value?.review, async r => { if (r) { await nextTick(); go.value?.focus(); } });
// While it is saving there is an answer to wait for, so Escape brings it back.
const n = ref(0);
function close() { if (s.value?.busy && s.value.review) n.value++; else ui.docSaving = null; }
</script>

<template>
  <BaseDialog :key="n" id="savedocs" keep label="Save documents" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="saveDocs">
      <div class="dhead"><h2>Save changes to {{ s.tab.collection }}?</h2></div>
      <div class="dbody">
        <template v-if="s.review && !s.again">
          <p class="dim saysum">This will run on <b>{{ fullName(s.group) }}</b> ({{ s.tab.database }} at {{ hostName(databaseOf(s.group)) }}).
            <template v-if="s.review.atomic && many">If any part fails, nothing is saved.</template></p>
          <p v-if="!s.review.atomic && many" class="dbbad saysum">This server stands alone, so it cannot save several documents as one. If one fails, those before it stay saved.</p>
        </template>
        <div v-if="s.bad" class="dbbad saysum" role="alert">{{ s.bad.error }}<pre v-if="s.bad.detail">{{ s.bad.detail }}</pre>
          <p v-if="s.changed" class="small">Your changes are now on top of what is there. Where you both changed the same, both are shown. Look at it, and save again.</p>
          <p v-if="s.lost" class="small">A document that is not there any more cannot be saved.</p></div>
        <template v-if="text && !s.again">
          <pre v-if="coloured !== null" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql">{{ text }}</pre>
        </template>
        <p v-else-if="s.busy" class="dim" role="status">Reading&hellip;</p>
        <div class="acts">
          <button v-if="text && !s.again" type="button" class="plain withicon" style="margin-right:auto" @click="copy"><Icon name="copy" />Copy</button>
          <button v-if="s.lost" type="button" class="plain" style="margin-right:auto" @click="dropLostDocs">Leave {{ s.lost === 1 ? "that document" : "those documents" }} out</button>
          <button type="button" class="plain" :disabled="s.busy && !!s.review" @click="close">{{ s.again || !s.review ? "Close" : "Cancel" }}</button>
          <button v-if="s.review && !s.again" ref="go" class="solid withicon" :disabled="s.busy"><Icon name="play" />{{ s.busy ? "Saving\u2026" : "Save" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
