<script setup lang="ts">
// The consent surface: at the bottom of the sidebar while another device is
// using this computer, and only then. NetIcon says which mode this is in.
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { state, ui } from "../../store.ts";

const hostedHere = computed(() => state.net?.hostedHere?.length || 0);
const inUse = computed(() => !state.net?.localOnly && hostedHere.value > 0);

// Vue templates do not expose `window`, so the bridge call lives here.
const stopHosting = () => window.owl.remote.setAllowIncoming(false);
</script>

<template>
  <button v-if="inUse" id="devbar" class="alert" aria-label="Devices" @click="ui.devices = true">
    <Icon name="eye" style="color: var(--rust)" />
    <div class="cut">
      <div>Another device is using this computer</div>
      <div class="dim small">
        {{ hostedHere }} session{{ hostedHere > 1 ? "s" : "" }} · click to manage
      </div>
    </div>
    <button class="stopbtn" @click.stop="stopHosting">Stop</button>
  </button>
</template>
