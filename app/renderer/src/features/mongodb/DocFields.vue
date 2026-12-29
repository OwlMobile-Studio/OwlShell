<script setup lang="ts">
import { computed } from "vue";
import { databaseOf, docsOf, docFieldsOf, findDocs, readFields, stopDocs } from "../../store.ts";
import { canAsk, keyText } from "./docs.ts";
import { typeName } from "./mongosuggest.ts";
import type { DocField } from "../../../../types/db.ts";
import type { DocTab, LocalGroup } from "../../../../types/state.ts";

// Which fields the documents have, from a sample. Read when you ask for it.
const props = defineProps<{ group: LocalGroup; tab: DocTab }>();
const view = computed(() => docFieldsOf(props.tab));
const made = computed(() => view.value?.made || null);
const live = computed(() => !!databaseOf(props.group)?.link?.open);
const kind = computed(() => docsOf(props.group)?.in[props.tab.database]?.list?.find(o => o.name === props.tab.collection)?.kind);
const n = (x: number) => x.toLocaleString();
const part = (a: number, b: number) => (a === b ? "100%" : `${Math.min(99, Math.max(1, Math.round(a / b * 100)))}%`);
const show = (filter: string) => { props.tab.side = "docs"; findDocs(props.group, props.tab, { filter, fields: "", sort: "" }); };
const name = (f: DocField) => keyText(f.path.join("."));
const without = (f: DocField) => show(`{ ${name(f)}: { $exists: false } }`);
const odd = (f: DocField) => f.types.at(-1)!;
const withType = (f: DocField) => show(`{ ${name(f)}: { $type: "${typeName(odd(f).t)}" } }`);
</script>

<template>
  <div v-if="view?.busy" class="dbnone"><div class="dbrun"><span class="dim" role="status">Reading a sample&hellip;</span><button class="plain" :disabled="!live" @click="stopDocs(group, tab)">Stop</button></div></div>
  <div v-else-if="view?.error || !made" class="dbnone"><div class="dbrun">
    <div v-if="view?.error" class="dbbad" role="alert">{{ view.error.error }}<pre v-if="view.error.detail">{{ view.error.detail }}</pre></div>
    <span v-else class="dim">See which fields the documents have, and of what type. It reads 1,000 of them, chosen by chance.{{ kind === "view" ? " In a view, the server may have to read everything for that." : "" }}</span>
    <button class="solid" :disabled="!live" @click="readFields(group, tab)">{{ view?.error ? "Try again" : "Read a sample" }}</button></div></div>
  <template v-else>
    <div class="gridbox" tabindex="0" aria-label="Fields">
      <table class="grid docfields">
        <thead><tr><th>field</th><th>type</th><th>present in</th><th>values</th></tr></thead>
        <tbody><tr v-for="(f, i) in made.fields" :key="i">
          <td :style="{ paddingLeft: `${12 + (f.path.length - 1) * 16}px` }" :title="f.path.join('.')">{{ f.path.at(-1) || '""' }}</td>
          <td :class="{ mixed: f.types.length > 1 }">{{ f.types.map(t => (f.types.length > 1 ? `${typeName(t.t)} ${part(t.n, f.n)}` : typeName(t.t))).join(", ") }}
            <button v-if="f.types.length > 1 && canAsk(f.path)" class="link small" :disabled="!live" :title="`Show the documents where it is ${typeName(odd(f).t)}`" @click="withType(f)">find {{ typeName(odd(f).t) }}</button></td>
          <td><span class="meter" aria-hidden="true"><i :style="{ width: `${f.n / f.of * 100}%` }" /></span>{{ part(f.n, f.of) }}
            <button v-if="f.n < f.of && f.path.length === 1 && canAsk(f.path)" class="link small" :disabled="!live" title="Show the documents without it" @click="without(f)">find the others</button></td>
          <td class="dim" :title="f.values.join(', ')">{{ f.values.join(", ") }}</td>
        </tr></tbody>
      </table>
      <p v-if="!made.fields.length" class="dim small dbempty">There are no documents in it.</p>
    </div>
    <div class="dbtools dbfoot"><span class="dim small grow1">From a sample of {{ n(made.docs) }}{{ made.docs === 1 ? " document" : " documents" }}, so a rare field can be missing here.{{ made.more ? " It has more fields than are shown." : "" }}{{ made.fields.some(f => f.types.length > 1) ? " A coloured type is mixed, which can be a mistake." : "" }}</span>
      <button class="plain" :disabled="!live" @click="readFields(group, tab)">Read another sample</button></div>
  </template>
</template>
