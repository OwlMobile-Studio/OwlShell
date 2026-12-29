<script setup lang="ts">
import * as Terminals from "../terminal/terminals.ts";
import { setEnabled as setSuggest } from "../terminal/suggest.ts";
import { state, savePrefs, setRerun } from "../../store.ts";

// The field an event is about.
const field = (e: Event) => e.target as HTMLInputElement;

function setSuggestions(e: Event) {
  savePrefs({ suggest: field(e).checked });
  setSuggest(field(e).checked);
}
function setScrollback(e: Event) {
  const v = Math.max(200, Math.min(200000, +field(e).value || 10000));
  field(e).value = String(v);
  savePrefs({ scrollback: v });
  Terminals.setBehaviour({ scrollback: v });
}
</script>

<template>
  <div class="drow">
    <div class="grow1">
      <div>Reopen tabs when OwlShell starts</div>
      <div class="dim small">Each one where it was, with a new shell. Agents, commands and
        servers come back ready to start, and start nothing on their own.</div>
    </div>
    <input type="checkbox" :checked="state.prefs.reopen" @change="savePrefs({ reopen: field($event).checked })">
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Offer to rerun a reopened tab's last command</div>
      <div class="dim small">Keeps the last command typed in each open tab on this computer. One that starts
        with a space is not kept. Local bash tabs only.</div>
    </div>
    <input type="checkbox" :checked="state.prefs.rerun" @change="setRerun(field($event).checked)">
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Suggest commands while typing</div>
      <div class="dim small">From this project and your history. Right arrow accepts. Local bash tabs only.</div>
    </div>
    <input type="checkbox" :checked="state.prefs.suggest" @change="setSuggestions">
  </div>

  <div class="drow">
    <div class="grow1">
      <div>Scrollback lines</div>
      <div class="dim small">Applies to tabs you open from now on</div>
    </div>
    <input class="num" type="number" min="200" max="200000" step="1000"
           :value="state.prefs.scrollback" @change="setScrollback">
  </div>
</template>
