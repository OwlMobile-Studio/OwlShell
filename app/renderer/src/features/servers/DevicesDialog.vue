<script setup lang="ts">
import { computed } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import ToggleSwitch from "../../shared/ToggleSwitch.vue";
import { state, ui, ask } from "../../store.ts";
import type { Device } from "../../../../types/ipc.ts";

const localOnly = computed(() => !!state.net?.localOnly);
const devices = computed(() => state.net?.devices || []);

const setLocalOnly = (v: boolean) => window.owl.remote.setLocalOnly(v);
const copyPin = () => navigator.clipboard?.writeText(state.net?.pin || "");
const revoke = (d: Device) => {
  if (confirm(`Stop trusting "${d.name}"?`)) window.owl.remote.unpair(d.pin);
};
async function addDevice() {
  ui.devices = false;
  const pin = await ask("Paste the device pin", "");
  if (!pin) return;
  const res = await window.owl.remote.pair(pin, "");
  if (res.error !== undefined) alert(res.error);
  ui.devices = true;
}
const setAllowIncoming = (e: Event) =>
  window.owl.remote.setAllowIncoming((e.target as HTMLInputElement).checked);
</script>

<template>
  <BaseDialog id="devices" label="Devices" :open="ui.devices" @close="ui.devices = false">
    <div class="dhead">
      <h2>Devices</h2>
      <button class="icon" aria-label="Close" @click="ui.devices = false">
        <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <div class="dbody" id="devBody">
      <div class="drow big">
        <div class="grow1">
          <div>Local only</div>
          <div class="dim small">
            Nothing in or out. This computer will not connect to the relay, so no
            device can reach it and it cannot reach any device.
          </div>
        </div>
        <ToggleSwitch :on="localOnly" label="Local only" @change="setLocalOnly" />
      </div>

      <h3>This computer</h3>
      <p v-if="state.net?.identityError" class="dim small" style="white-space:pre-wrap">
        {{ state.net.identityError }}
      </p>
      <template v-else>
        <div class="drow">
          <div class="grow1"><div>This computer</div><div class="pin">{{ state.net?.pin }}</div></div>
          <button class="plain" @click="copyPin">Copy pin</button>
        </div>
        <p class="dim small">
          Give this pin to your other machine. It is a hash of a public key &mdash;
          safe to share. Your private key never leaves this computer.
        </p>
      </template>

      <h3>Paired devices</h3>
      <p v-if="!devices.length" class="dim small">None yet.</p>
      <div v-for="d in devices" :key="d.pin" class="drow">
        <span class="dot" :class="d.online ? 'on' : 'off'" />
        <div class="grow1">
          <div>{{ d.name }}</div>
          <div class="dim small">
            {{ d.online ? (d.linked ? "connected" : "online") : "offline" }}&nbsp;&nbsp;·&nbsp;&nbsp;{{ d.pin }}
          </div>
        </div>
        <button class="plain" @click="revoke(d)">Revoke</button>
      </div>

      <div class="drow">
        <div class="grow1">
          <div>Add a device</div>
          <div class="dim small">Paste the pin it shows under This computer</div>
        </div>
        <button class="solid" @click="addDevice">Add</button>
      </div>

      <h3>Let other devices use this computer</h3>
      <label class="drow">
        <div class="grow1">
          <div>Allow remote sessions</div>
          <div class="dim small">
            {{ localOnly
              ? "Overridden while Local only is on."
              : "Lets a trusted device open a shell here. A banner always shows while one is connected." }}
          </div>
        </div>
        <input type="checkbox" :checked="!!state.net?.allowIncoming && !localOnly"
               :disabled="localOnly" @change="setAllowIncoming">
      </label>

      <p v-if="state.net?.lastError" class="dim small">{{ state.net.lastError }}</p>
    </div>
  </BaseDialog>
</template>
