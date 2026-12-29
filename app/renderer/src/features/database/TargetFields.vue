<script setup lang="ts">
import { fullName } from "../../store.ts";
import { NEW } from "./target.ts";
import type { Pick } from "./target.ts";

// The selects of target.ts. What else a dialog asks for goes behind them.
const props = defineProps<{ pick: Pick }>();
const p = props.pick;
</script>

<template>
  <div class="srvform">
    <label class="fl wide">Connection<select class="field" v-model="p.group" autofocus>
      <option v-for="g in p.groups" :key="g.id" :value="g.id" :disabled="p.off(g)">{{ fullName(g) }}{{ g === p.from ? " (this one)" : "" }}{{ p.off(g) ? " (read-only)" : "" }}</option></select></label>
    <template v-if="p.since !== null">
      <label class="fl" :class="{ wide: p.db?.engine !== 'postgres' }">Database<select class="field" v-model="p.database"><option v-for="d in p.db?.databases" :key="d">{{ d }}</option><option v-if="p.writable" :value="NEW">New database&hellip;</option></select></label>
      <label v-if="p.db?.engine === 'postgres' && p.isNew" class="fl">Schema in it<input class="field" v-model="p.named" autocomplete="off" spellcheck="false"></label>
      <label v-if="p.db?.engine === 'postgres' && !p.isNew" class="fl">Schema<select class="field" v-model="p.schema"><option v-for="x in p.schemas" :key="x">{{ x }}</option></select></label>
      <label v-if="p.isNew" class="fl wide">Name of the new database<input class="field" v-model="p.fresh" autocomplete="off" spellcheck="false"></label>
      <slot />
    </template>
  </div>
  <div v-if="p.since === null && p.other" class="dbsay small">
    <span v-if="p.link?.answer" class="brerr">{{ "error" in p.link.answer && p.link.answer.error ? p.link.answer.error : `${p.other.name} needs you to sign in first. Close this, and connect to it in its own group.` }}</span>
    <span v-else class="dim">{{ p.other.name }} is not connected.</span>
  </div>
  <p v-if="p.error" class="dbbad" role="alert">{{ p.error }}</p>
</template>
