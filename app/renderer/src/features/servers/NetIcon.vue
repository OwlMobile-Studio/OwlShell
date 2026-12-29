<script setup lang="ts">
// Beside the name: whether OwlShell is on the network at all. It says so and
// opens Devices; it does not switch anything, so a stray click cannot put this
// computer online. The shape changes too, not only the colour.
import { computed } from "vue";
import Icon from "../../shared/Icon.vue";
import { state, ui } from "../../store.ts";

const now = computed(() => {
  const n = state.net;
  if (!n) return null;
  if (n.localOnly) return { mode: "local", icon: "globeoff", says: "Local only: not on the network" };
  if (!n.connected) return { mode: "waiting", icon: "globewait", says: n.relayHost ? "Online mode, but the relay is not connected" : "Online mode, but no relay is set" };
  const count = (n.devices || []).filter(d => d.online).length;
  return { mode: "online", icon: "globe", says: `Online: ${count} device${count === 1 ? "" : "s"} reachable` };
});
</script>

<template>
  <button v-if="now" id="netmode" class="icon" :class="now.mode"
          :title="now.says + '. Click for devices.'" :aria-label="now.says + '. Open devices'"
          @click="ui.devices = true">
    <Icon :name="now.icon" />
  </button>
</template>
