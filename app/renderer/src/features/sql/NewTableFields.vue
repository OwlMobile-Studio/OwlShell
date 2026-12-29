<script setup lang="ts">
import { nextTick, ref } from "vue";
import Icon from "../../shared/Icon.vue";
import { canAuto, newColumn, settled } from "./dbshape.ts";
import type { NewColumn, TableBlank, TableShape } from "../../../../types/db.ts";

// The columns of a table that is not there yet, a line for each.
const props = defineProps<{ to: TableShape; blank: TableBlank }>();
const box = ref<HTMLElement | null>(null);
const set = (i: number, over: Partial<NewColumn>) => { props.to.columns[i] = settled({ ...props.to.columns[i], ...over }); };
const text = (e: Event) => (e.target as HTMLInputElement).value;
const on = (e: Event) => (e.target as HTMLInputElement).checked;
// A key that another table refers to has to be of the same type.
function refer(i: number, table: string) {
  const k = props.blank.keys.find(x => x.table === table);
  set(i, k ? { refers: { table: k.table, column: k.column }, type: k.type } : { refers: null });
}
async function add() {
  props.to.columns.push(newColumn(props.blank.types[0]));
  await nextTick();
  box.value?.querySelector<HTMLInputElement>("tbody tr:last-child input")?.focus();
}
</script>

<template>
  <div ref="box">
    <label class="fl newname">Name<input class="field" v-model="to.name" autofocus autocomplete="off" spellcheck="false"></label>
    <span class="fl qlabel">Columns</span>
    <div class="newcols">
      <table>
        <thead><tr><th>Name</th><th>Type</th><th>Primary key</th><th title="The database gives each new row the next number">Auto number</th><th>Nullable</th><th>Default, as SQL</th><th>Refers to</th><th><span class="sr">remove</span></th></tr></thead>
        <tbody>
          <tr v-for="(c, i) in to.columns" :key="i">
            <td><input class="field" :value="c.name" :aria-label="`Name, column ${i + 1}`" autocomplete="off" spellcheck="false" @input="set(i, { name: text($event) })"></td>
            <td><input class="field" :value="c.type" :aria-label="`Type, column ${i + 1}`" list="dbnewtypes" autocomplete="off" spellcheck="false" @input="set(i, { type: text($event) })"></td>
            <td class="mid"><input type="checkbox" :checked="c.key" :aria-label="`Primary key, column ${i + 1}`" @change="set(i, { key: on($event) })"></td>
            <td class="mid"><input type="checkbox" :checked="c.auto" :disabled="!canAuto(c)" :aria-label="`Auto number, column ${i + 1}`" @change="set(i, { auto: on($event) })"></td>
            <td class="mid"><input type="checkbox" :checked="c.nullable" :disabled="c.key" :aria-label="`Nullable, column ${i + 1}`" @change="set(i, { nullable: on($event) })"></td>
            <td><input class="field" :value="c.default" :disabled="c.auto" placeholder="none" :aria-label="`Default, column ${i + 1}`" autocomplete="off" spellcheck="false" @input="set(i, { default: text($event) })"></td>
            <td><select class="field" :value="c.refers?.table || ''" :aria-label="`Refers to, column ${i + 1}`" @change="refer(i, text($event))"><option value="">nothing</option><option v-for="k in blank.keys" :key="k.table">{{ k.table }}</option></select></td>
            <td><button type="button" class="icon" :disabled="to.columns.length < 2" title="Remove this column" :aria-label="`Remove column ${i + 1}`" @click="to.columns.splice(i, 1)"><Icon name="x" /></button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <datalist id="dbnewtypes"><option v-for="x in blank.types" :key="x" :value="x" /></datalist>
    <button type="button" class="plain newadd" @click="add">Add column</button>
  </div>
</template>
