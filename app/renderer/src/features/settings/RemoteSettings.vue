<script setup lang="ts">
import { ref } from "vue";
import ToggleSwitch from "../../shared/ToggleSwitch.vue";
import { state, ui } from "../../store.ts";

const relayHost = ref(state.net?.relayHost || "");
const relayPort = ref(state.net?.relayPort || 8443);
const setLocalOnly = (v: boolean) => window.owl.remote.setLocalOnly(v);
function openDevices() { ui.settings = false; ui.devices = true; }
const applyRelay = () =>
  window.owl.remote.setRelay(relayHost.value.trim(), +relayPort.value || 8443);
</script>

<template>
  <div class="drow">
    <div class="grow1">
      <div>Local only</div>
      <div class="dim small">Nothing in or out. No device can reach this computer, and it cannot reach any.</div>
    </div>
    <ToggleSwitch :on="!!state.net?.localOnly" label="Local only" @change="setLocalOnly" />
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Devices</div>
      <div class="dim small">Pairing, and whether others may use this computer</div>
    </div>
    <button class="plain" @click="openDevices">Manage…</button>
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Relay address</div>
      <div class="dim small">Where your own relay runs. Empty means no remote control.</div>
    </div>
    <input class="field" v-model="relayHost" placeholder="relay.example.com" @change="applyRelay">
    <input class="num" type="number" min="1" max="65535" v-model="relayPort" @change="applyRelay">
  </div>
</template>
