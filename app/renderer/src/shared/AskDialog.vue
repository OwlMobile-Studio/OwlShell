<script setup lang="ts">
import { ref, watch, nextTick } from "vue";
import BaseDialog from "./BaseDialog.vue";
import { ui } from "../store.ts";

const text = ref("");
const field = ref<HTMLInputElement | null>(null);

watch(() => ui.ask, async a => {
  if (!a) return;
  text.value = a.value || "";
  await nextTick();
  field.value?.select();
});

// A dismissed prompt resolves with null, so callers can await it without
// having to care how it was closed.
function finish(value: string | null) {
  const a = ui.ask;
  ui.ask = null;
  a?.resolve(value);
}
const save = () => finish(text.value.trim() || null);
</script>

<template>
  <BaseDialog id="ask" :open="!!ui.ask" @close="finish(null)">
    <form method="dialog" @submit.prevent="save">
      <div class="dhead"><h2>{{ ui.ask?.title }}</h2></div>
      <div class="dbody">
        <input class="field" ref="field" v-model="text" list="askList" autocomplete="off">
        <datalist id="askList">
          <option v-for="o in ui.ask?.options || []" :key="o" :value="o" />
        </datalist>
        <div class="acts">
          <button class="plain" type="button" @click="finish(null)">Cancel</button>
          <button class="solid">Save</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
