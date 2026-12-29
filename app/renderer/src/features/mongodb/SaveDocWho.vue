<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { closeDocWho, databaseOf, fullName, runDocWho, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";

// The commands that save a user or role of MongoDB, or drop one, before they run.
const s = computed(() => ui.docWhoSaving), db = computed(() => databaseOf(s.value?.group)), who = computed(() => s.value!.wish.who);
const drop = computed(() => !!s.value && "drop" in s.value.wish), make = computed(() => !!s.value && "make" in s.value.wish && s.value.wish.make), sql = computed(() => s.value?.plan?.commands.join("\n") || "");
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines(sql.value.split("\n"), "javascript").join("\n"));
const open = computed(() => !!s.value && "password" in s.value.wish && s.value.wish.password && db.value?.tls === "off" && !db.value.via && !/^(localhost|127\.|::1)/.test(db.value.host));
const go = ref<HTMLButtonElement | null>(null);
watch(() => s.value?.plan, async p => { if (p && !drop.value) { await nextTick(); go.value?.focus(); } });
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (s.value?.busy && s.value.plan) n.value++; else closeDocWho(); }
</script>

<template>
  <BaseDialog :key="n" id="savewho" keep label="Save user or role" :open="!!s" @close="close">
    <form v-if="s" method="dialog" @submit.prevent="runDocWho">
      <div class="dhead"><h2>{{ drop ? `Drop the ${who.kind} ${who.name}?` : make ? `Create the ${who.kind} ${who.name}?` : `Save changes to ${who.name}?` }}</h2></div>
      <div class="dbody">
        <p v-if="s.busy && !s.plan" class="dim" role="status">Reading&hellip;</p>
        <template v-else-if="sql && !s.over">
          <p class="dim saysum">This will run on <b>{{ fullName(s.group) }}</b> ({{ db?.host }}).<template v-if="s.plan!.commands.length > 1"> MongoDB keeps each step as it runs, so if one fails, the ones before it stay.</template></p>
          <pre class="savesql" v-html="coloured"></pre>
          <p v-for="x in s.plan?.notes" :key="x" class="small shapesay">{{ x }}</p>
          <p v-if="open" class="small shapesay">This connection is not encrypted, so somebody on the way could read the password.</p>
        </template>
        <p v-else-if="s.plan && !s.over" class="saysum">It is that way on the server already, so there is nothing to change.</p>
        <div v-if="s.bad" class="dbbad saysum" role="alert">{{ s.bad.error }}<pre v-if="s.bad.detail">{{ s.bad.detail }}</pre></div>
        <div class="acts">
          <button type="button" class="plain" :autofocus="drop" :disabled="s.busy && !!s.plan" @click="close">{{ s.over || !sql ? "Close" : "Cancel" }}</button>
          <button v-if="sql && !s.over" ref="go" class="solid withicon" :disabled="s.busy"><Icon name="play" />{{ s.busy ? "Running\u2026" : drop ? `Drop ${who.kind}` : "Run and save" }}</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
