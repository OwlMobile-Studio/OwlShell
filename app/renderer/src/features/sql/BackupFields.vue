<script setup lang="ts">
import { computed } from "vue";
import { BIG, sizeOf } from "./dbcompare.ts";
import type { Backup } from "../../../../types/db.ts";

// Which tables are copied before something is done to them, and how big those are.
const props = defineProps<{ list: Backup[]; pg: boolean; warn?: string }>();
const copy = defineModel<string[]>({ required: true });
const saved = computed(() => props.list.filter(b => copy.value.includes(b.table)));
const sum = computed(() => (props.list.every(b => b.bytes === null) ? null : props.list.reduce((s, b) => s + (b.bytes ?? 0), 0)));
const all = computed({ get: () => saved.value.length === props.list.length, set: on => { copy.value = on ? props.list.map(b => b.table) : []; } });
</script>

<template>
  <div v-if="list.length" class="matchcopy">
    <label class="cb"><input type="checkbox" v-model="all" :indeterminate="saved.length > 0 && !all"><span><b>Back up first</b>, {{ sizeOf(sum) }}{{ sum !== null && list.some(b => b.bytes === null) ? " and more" : "" }} in all</span></label>
    <div class="matchof"><label v-for="b in list" :key="b.table" class="cb of"><input type="checkbox" v-model="copy" :value="b.table"><span><span class="mono">{{ b.table }}</span> <small class="dim">{{ sizeOf(b.bytes) }}, as <span class="mono">{{ b.as }}</span></small></span></label></div>
    <p v-if="(sum ?? 0) >= BIG" class="small brerr">These tables are big. A copy takes as much room again on the server, and time. A backup you make yourself, with {{ pg ? "pg_dump" : "mysqldump" }} or a snapshot, may be the better way.</p>
    <p v-if="warn && saved.length < list.length" class="small brerr" role="status">{{ warn }}</p>
    <p class="small dim">Each is copied into a table beside it, on the same server: its rows, without its indexes. The size is an estimate. Remove the copies yourself when you no longer need them.{{ pg ? "" : " Rows saved between the copy and the change are not in it." }}</p>
  </div>
</template>
