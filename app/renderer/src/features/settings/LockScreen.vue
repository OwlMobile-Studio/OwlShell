<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from "vue";
import Icon from "../../shared/Icon.vue";
import { state, resetLock } from "../../store.ts";

// What covers the window while OwlShell is locked. Only a cover: it is main
// that refuses everything until the PIN is right. See docs/app-lock.md.
const dlg = ref<HTMLDialogElement | null>(null), field = ref<HTMLInputElement | null>(null);
const pin = ref(""), error = ref(""), busy = ref(false), sure = ref(false);
const locked = computed(() => state.lock.locked);
const digits = computed(() => state.lock.kind === "digits");

const now = ref(Date.now());
// `now` can be a moment behind `at`, so no wait has to mean none.
const left = computed(() => (state.lock.wait
  ? Math.max(0, Math.ceil((state.lock.at + state.lock.wait - now.value) / 1000)) : 0));
const clock = computed(() => (left.value < 60 ? `${left.value} s`
  : `${Math.floor(left.value / 60)}:${String(left.value % 60).padStart(2, "0")}`));
let timer: ReturnType<typeof setInterval> | undefined;

const focus = async () => { await nextTick(); field.value?.focus(); };

watch(locked, async on => {
  clearInterval(timer);
  pin.value = ""; error.value = ""; sure.value = false; busy.value = false;
  document.documentElement.classList.toggle("locked", on);
  await nextTick();
  if (!on) return dlg.value?.close();
  now.value = Date.now();
  timer = setInterval(() => { now.value = Date.now(); }, 250);
  if (dlg.value && !dlg.value.open) dlg.value.showModal();
  focus();
}, { immediate: true });
watch(left, (n, was) => { if (!n && was) { error.value = ""; focus(); } });
onBeforeUnmount(() => clearInterval(timer));

// Escape twice closes any dialog, whatever its cancel event says.
const closed = () => { if (locked.value) { dlg.value?.showModal(); focus(); } };

async function unlock() {
  if (busy.value || left.value || !pin.value) return;
  busy.value = true; error.value = "";
  const r = await window.owl.lock.unlock(pin.value);
  busy.value = false;
  if (r.error === undefined) return;
  pin.value = "";
  now.value = Date.now();
  error.value = r.error;
  focus();
}

async function reset() {
  busy.value = true;
  const r = await resetLock();
  if (r.error === undefined) return;               // the page is on its way out
  busy.value = false; sure.value = false; error.value = r.error;
}
</script>

<template>
  <Teleport to="body">
    <dialog id="lock" ref="dlg" aria-label="OwlShell is locked" @cancel.prevent @close="closed">
      <form v-if="!sure" class="lockbox" @submit.prevent="unlock">
        <Icon name="owl" class="lockowl" />
        <h2>OwlShell is locked</h2>
        <template v-if="state.lock.damaged">
          <p class="lockerr" role="alert">The lock's file is damaged, so no PIN can open it.</p>
        </template>
        <template v-else>
          <input ref="field" class="field" type="password" autocomplete="off" v-model="pin"
                 :inputmode="digits ? 'numeric' : 'text'" :maxlength="digits ? 12 : 256"
                 :placeholder="digits ? 'PIN' : 'Password'" :aria-label="digits ? 'PIN' : 'Password'"
                 :readonly="busy || !!left">
          <button class="solid" :disabled="busy || !!left || !pin">{{ busy ? "Checking…" : "Unlock" }}</button>
          <p class="lockerr" role="alert">{{ left ? "Too many wrong tries." : error }}</p>
          <p v-if="left" class="dim small">Try again in {{ clock }}</p>
        </template>
        <p class="dim small">Programs keep running while it is locked.</p>
        <button v-if="!state.own" class="plain" type="button" :disabled="busy" @click="sure = true">
          Forgot {{ digits ? "the PIN" : "the password" }}?
        </button>
      </form>
      <div v-else class="lockbox">
        <Icon name="owl" class="lockowl" />
        <h2>Turn the lock off without it?</h2>
        <p>This deletes the saved SSH and database passwords and the SQL of your query tabs, and ends every program running here. Unsaved edits are lost.</p>
        <p class="dim small">Groups, tabs, settings, the server list and key files are kept.</p>
        <div class="lockacts">
          <button class="plain" type="button" :disabled="busy" @click="sure = false; focus()">Cancel</button>
          <button class="plain danger" type="button" :disabled="busy" @click="reset">Reset</button>
        </div>
      </div>
    </dialog>
  </Teleport>
</template>
