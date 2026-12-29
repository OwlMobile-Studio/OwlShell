<script setup lang="ts">
import { filesIn } from "./folders.ts";

// What a new worktree needs before an agent can work in it. Kept in OwlShell's
// settings and never read from the repository, which could name any command.
defineProps<{ disabled?: boolean }>();
const copy = defineModel<string[]>("copy", { required: true });
const run = defineModel<string>("run", { required: true });
</script>

<template>
  <label class="fl">Files to copy from your folder
    <input class="field" :value="copy.join(', ')" :disabled="disabled" placeholder=".env, server/.env" autocomplete="off" spellcheck="false" @change="copy = filesIn(($event.target as HTMLInputElement).value)">
  </label>
  <p class="dim small" style="margin:-6px 0 12px">Only files that git ignores, so that an agent cannot commit them.</p>
  <label class="fl">Command to run before the agent
    <input v-model.trim="run" class="field" :disabled="disabled" placeholder="npm ci" autocomplete="off" spellcheck="false">
  </label>
</template>
