<script setup lang="ts">
// Read from package.json as the window is built, so a release has one number to change.
import { version } from "../../../../../package.json";
</script>

<template>
  <div class="drow">
    <div class="grow1">Version</div>
    <span class="dim">OwlShell {{ version }}</span>
  </div>
  <div class="drow">
    <div class="grow1">Author</div>
    <span class="dim">QuanTM &lt;quantm@owlmobile.net&gt;</span>
  </div>
  <div class="drow">
    <div class="grow1">Copyright</div>
    <span class="dim">© 2026 OwlMobile Studio</span>
  </div>
  <div class="drow">
    <div class="grow1">License</div>
    <span class="dim">MIT</span>
  </div>
</template>
