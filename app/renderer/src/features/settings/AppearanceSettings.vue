<script setup lang="ts">
import { computed, ref } from "vue";
import * as Terminals from "../terminal/terminals.ts";
import { state, savePrefs } from "../../store.ts";
import { ACCENTS } from "../../shared/util.ts";
import { monospaceFonts } from "./fonts.ts";
import { applyTheme, resolvedMode } from "./theme.ts";
import type { Theme } from "../../../../types/settings.ts";

const MODES: [Theme, string][] = [["system", "System"], ["dark", "Dark"], ["light", "Light"]];
const themeNote = computed(() => state.prefs.theme === "system"
  ? `Following your desktop, currently ${resolvedMode(state.prefs)}`
  : "Fixed");
const fontSize = ref(Terminals.getFontSize());
const fonts = ref<string[]>([]);
monospaceFonts().then(f => { fonts.value = f; });
// The one in use stays listed even if it is no longer installed.
const fontNames = computed(() => {
  const now = state.prefs.fontFamily;
  return now && !fonts.value.includes(now) ? [now, ...fonts.value] : fonts.value;
});

// The field an event is about.
const field = (e: Event) => e.target as HTMLInputElement;

function setTheme(v: Theme) { savePrefs({ theme: v }); applyTheme(state.prefs); }
function setAccent(c: string) { savePrefs({ accent: c }); applyTheme(state.prefs); }
function setFamily(e: Event) {
  savePrefs({ fontFamily: field(e).value });
  Terminals.setFontFamily(field(e).value);
}
function setFont() {
  const v = Terminals.setFontSize(+fontSize.value);
  fontSize.value = v;
  window.owl.settings.set({ fontSize: v });
}
function setBlink(e: Event) {
  savePrefs({ cursorBlink: field(e).checked });
  Terminals.setBehaviour({ cursorBlink: field(e).checked });
}
</script>

<template>
  <div class="drow">
    <div class="grow1"><div>Theme</div><div class="dim small">{{ themeNote }}</div></div>
    <div class="segmented">
      <button v-for="[val, label] in MODES" :key="val" class="seg"
              :class="{ on: state.prefs.theme === val }" @click="setTheme(val)">{{ label }}</button>
    </div>
  </div>

  <div class="drow">
    <div class="grow1"><div>Accent colour</div></div>
    <div class="swatches">
      <button v-for="c in ACCENTS" :key="c" class="sw"
              :class="{ on: state.prefs.accent.toLowerCase() === c }"
              :style="{ background: c }" :aria-label="'Accent ' + c" @click="setAccent(c)" />
      <input class="colour" type="color" title="Any other colour"
             :value="state.prefs.accent" @input="setAccent(field($event).value)">
    </div>
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Font</div>
      <div class="dim small">Fixed-width fonts installed on this computer</div>
    </div>
    <select class="field" aria-label="Terminal font" :value="state.prefs.fontFamily" @change="setFamily">
      <option value="">Default</option>
      <option v-for="f in fontNames" :key="f" :value="f">{{ f }}</option>
    </select>
  </div>

  <div class="drow">
    <div class="grow1"><div>Font size</div><div class="dim small">Ctrl + and Ctrl - also work</div></div>
    <input class="num" type="number" aria-label="Terminal font size" min="8" max="32" v-model="fontSize" @change="setFont">
  </div>

  <div class="drow">
    <div class="grow1"><div>Blinking cursor</div></div>
    <input type="checkbox" :checked="state.prefs.cursorBlink" @change="setBlink">
  </div>
</template>
