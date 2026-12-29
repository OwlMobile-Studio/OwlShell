<script setup lang="ts">
import Icon from "../../shared/Icon.vue";
import DocValue from "./DocValue.vue";
import { brief, canType, clashes, hasMore, opens, type Hand } from "./docs.ts";
import type { DocNode } from "../../../../types/db.ts";

// The fields of a document, or the items of a list, each on a line. One that has
// something in it unfolds, and is drawn by this again.
const props = defineProps<{ kids: NonNullable<DocNode["kids"]>; list?: boolean; path: number[]; names: string[]; depth: number; open: Record<string, true | undefined>; hand?: Hand | null }>();
const emit = defineEmits<{ fold: [path: number[], node: DocNode]; more: [path: number[], node: DocNode]; menu: [at: { x: number; y: number }, path: number[], names: string[], node: DocNode] }>();
const id = (i: number) => [...props.path, i].join(".");
const pad = (more: number) => ({ paddingLeft: `${(props.depth + more) * 18 + 6}px` });
const namesOf = (i: number) => [...props.names, props.kids[i]!.name];
const own = (i: number) => !!props.hand && (props.depth > 0 || props.kids[i]!.name !== "_id");
const edited = (i: number) => !!props.hand && props.hand.editing === JSON.stringify(namesOf(i));
const edit = (i: number) => { const v = props.kids[i]!.value; if (own(i) && (canType(v) || !v.kids) && v.mark !== "gone") props.hand!.edit(namesOf(i), v, [...props.path, i]); };
const menu = (e: MouseEvent, i: number) => emit("menu", { x: e.clientX, y: e.clientY }, [...props.path, i], [...props.names, props.kids[i]!.name], props.kids[i]!.value);
</script>

<template>
  <template v-for="(k, i) in kids" :key="i">
    <div class="docline" :class="k.value.mark" :style="pad(0)" @contextmenu.prevent.stop="menu($event, i)">
      <button v-if="opens(k.value)" class="tw" :aria-expanded="!!open[id(i)]" :aria-label="`${open[id(i)] ? 'Close' : 'Open'} ${k.name}`" @click="emit('fold', [...path, i], k.value)"><Icon name="down" :class="{ shut: !open[id(i)] }" /></button>
      <span v-else class="tw" />
      <span class="dk">{{ k.name === "" ? '""' : k.name }}</span>
      <DocValue v-if="edited(i)" :node="k.value" :label="k.name" :bad="hand!.bad" @set="(t, s) => hand!.set(namesOf(i), t, s)" @cancel="hand!.cancel(namesOf(i))" />
      <span v-else-if="!(open[id(i)] && !k.value.kids)" class="dv" :class="k.value.t" :title="k.value.was !== undefined ? `${k.value.t}, was ${k.value.was}` : k.value.t" @dblclick="edit(i)">{{ brief(k.value) }}</span>
      <span v-else class="dim small">text, {{ (k.value.size || k.value.text.length).toLocaleString() }} characters</span>
      <span v-if="k.value.was !== undefined && hand && clashes(hand.clash, namesOf(i))" class="docthere small">there now: {{ k.value.was }}</span>
      <span v-if="own(i) && !edited(i)" class="docacts">
        <button v-if="k.value.mark" class="icon" :title="`Put ${k.name} back`" :aria-label="`Put ${k.name} back`" @click="hand!.back(namesOf(i))"><Icon name="undo" /></button>
        <button v-if="k.value.mark !== 'gone'" class="icon" :title="list ? 'Take this item out' : `Remove ${k.name}`" :aria-label="list ? `Take item ${k.name} out` : `Remove ${k.name}`" @click="hand!.drop(namesOf(i))"><Icon name="x" /></button>
      </span>
    </div>
    <template v-if="open[id(i)]">
      <pre v-if="!k.value.kids" class="doctext" :style="pad(1)">{{ k.value.text }}<template v-if="k.value.cut">&hellip;</template></pre>
      <template v-else>
        <DocLines :kids="k.value.kids" :list="k.value.t === 'array'" :path="[...path, i]" :names="[...names, k.name]" :depth="depth + 1" :open="open" :hand="k.value.mark === 'gone' ? null : hand"
                  @fold="(p, n) => emit('fold', p, n)" @more="(p, n) => emit('more', p, n)" @menu="(a, p, n, v) => emit('menu', a, p, n, v)" />
        <div v-if="hasMore(k.value)" class="docline" :style="pad(1)"><span class="tw" /><button class="link small" @click="emit('more', [...path, i], k.value)">Show more: {{ k.value.kids.length.toLocaleString() }} of {{ (k.value.size || 0).toLocaleString() }}</button></div>
      </template>
    </template>
  </template>
</template>
