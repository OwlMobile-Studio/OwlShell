<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { isSql } from "../../../../db/rules.ts";
import { ui, allowAgent, databaseOf, fullName } from "../../store.ts";

// Asked once for each group, before the first agent there. What is said here
// is what goes to the company behind it.
const run = ref(false);
watch(() => ui.allow, on => { if (on) run.value = false; });
const sql = computed(() => isSql(databaseOf(ui.allow!.group)?.engine || "postgres"));
const close = () => { ui.allow = null; };
</script>

<template>
  <BaseDialog id="allowagents" label="Allow agents" :open="!!ui.allow" @close="close">
    <form v-if="ui.allow" method="dialog" @submit.prevent="allowAgent(run ? 'run' : 'write')">
      <div class="dhead"><h2>Let agents write {{ sql ? "SQL" : "queries" }} in &ldquo;{{ fullName(ui.allow.group) }}&rdquo;?</h2></div>
      <div class="dbody">
        <p style="margin:0 0 10px">{{ ui.allow.agent.name }} can then read {{ sql ? "the names of its tables and columns, the SQL in the tab and its errors" : "the names of its collections and fields, what is typed in the tab and its errors" }}. These go to the company behind the agent.</p>
        <p class="dim" style="margin:0 0 14px">It never gets the password. What it writes in the pane runs only when you press Run.</p>
        <label class="cb"><input type="checkbox" v-model="run">
          <span>Agents can run {{ sql ? "read-only SQL" : "queries that only read" }}<br><span class="dim small">The {{ sql ? "rows" : "documents" }} they read go to that company too{{ databaseOf(ui.allow.group)?.engine === "mariadb" ? ", from any database this user can read" : "" }}.</span></span></label>
        <div class="acts">
          <span class="dim small" style="margin-right:auto;align-self:center">You can change this in the group's settings</span>
          <button type="button" class="plain" @click="close">Cancel</button>
          <button class="solid" autofocus>Allow</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
