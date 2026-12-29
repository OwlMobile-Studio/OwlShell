<script setup lang="ts">
import { ref, computed } from "vue";
import ToggleSwitch from "../../shared/ToggleSwitch.vue";
import { state, lockNow } from "../../store.ts";
import type { LockKind } from "../../../../types/ipc.ts";

const IDLE: [minutes: number, label: string][] = [[0, "Never"], [5, "5 minutes"], [15, "15 minutes"], [60, "1 hour"]];
const KINDS: [LockKind, string][] = [["digits", "Digits only"], ["any", "Any characters"]];

type Doing = "on" | "change" | "off";
const doing = ref<Doing | null>(null);
const kind = ref<LockKind>("digits");
const current = ref(""), pin = ref(""), twice = ref("");
const error = ref(""), busy = ref(false);

const word = (k: LockKind) => (k === "digits" ? "PIN" : "password");
const nowWord = computed(() => word(state.lock.kind));
const newWord = computed(() => word(kind.value));

function begin(what: Doing) {
  doing.value = doing.value === what ? null : what;
  kind.value = state.lock.on ? state.lock.kind : "digits";
  clear();
}
function clear() { current.value = pin.value = twice.value = error.value = ""; }
const setIdle = (e: Event) => window.owl.lock.setIdle(Number((e.target as HTMLSelectElement).value));
function choose(k: LockKind) { kind.value = k; pin.value = twice.value = error.value = ""; }

async function save() {
  if (busy.value) return;
  if (doing.value !== "off" && pin.value !== twice.value) {
    error.value = `The two ${newWord.value}s are not the same.`;
    return;
  }
  busy.value = true; error.value = "";
  const { lock } = window.owl;
  const r = doing.value === "on" ? await lock.enable(pin.value, kind.value)
    : doing.value === "change" ? await lock.change(current.value, pin.value, kind.value)
      : await lock.disable(current.value);
  busy.value = false;
  if (r.error !== undefined) { error.value = r.error; return; }
  doing.value = null;
  clear();
}
</script>

<template>
  <div class="drow">
    <div class="grow1">
      <div>Master PIN</div>
      <div class="dim small">Asked for when OwlShell starts and when you lock it. It covers OwlShell only:
        lock your desktop to protect the computer.</div>
    </div>
    <ToggleSwitch :on="state.lock.on" label="Master PIN" @change="begin(state.lock.on ? 'off' : 'on')" />
  </div>

  <form v-if="doing" id="lockform" @submit.prevent="save">
    <div v-if="doing !== 'off'" class="segmented" role="group" aria-label="What it is made of">
      <button v-for="[k, label] in KINDS" :key="k" type="button" class="seg" :class="{ on: kind === k }"
              :aria-pressed="kind === k" @click="choose(k)">{{ label }}</button>
    </div>
    <label v-if="doing !== 'on'" class="fl">Current {{ nowWord }}
      <input class="field" type="password" autocomplete="off" v-model="current">
    </label>
    <template v-if="doing !== 'off'">
      <label class="fl">New {{ newWord }}, {{ kind === "digits" ? "6 to 12 digits" : "6 characters or more" }}
        <input class="field" type="password" autocomplete="off" v-model="pin"
               :inputmode="kind === 'digits' ? 'numeric' : 'text'">
      </label>
      <label class="fl">The same again
        <input class="field" type="password" autocomplete="off" v-model="twice"
               :inputmode="kind === 'digits' ? 'numeric' : 'text'">
      </label>
      <p class="dim small">It cannot be recovered. If you forget it, resetting the lock deletes your saved SSH and database passwords, and the SQL of your query tabs.</p>
    </template>
    <p v-if="error" class="lockerr" role="alert">{{ error }}</p>
    <div class="acts">
      <button class="plain" type="button" :disabled="busy" @click="begin(doing)">Cancel</button>
      <button class="solid" :disabled="busy">
        {{ busy ? "Working…" : { on: "Turn on", change: "Change", off: "Turn off" }[doing] }}
      </button>
    </div>
  </form>

  <template v-if="state.lock.on">
    <div class="drow">
      <div class="grow1">
        <div>Lock after a time without use</div>
        <div class="dim small">Programs keep running</div>
      </div>
      <select class="field" aria-label="Lock after a time without use" :value="state.lock.idle"
              @change="setIdle">
        <option v-for="[v, label] in IDLE" :key="v" :value="v">{{ label }}</option>
      </select>
    </div>
    <div class="drow">
      <button class="plain" @click="begin('change')">Change {{ nowWord }}…</button>
      <button class="plain" @click="lockNow">Lock now</button>
      <span class="dim small">Ctrl+Shift+L</span>
    </div>
  </template>
</template>
