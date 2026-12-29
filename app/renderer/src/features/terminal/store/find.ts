// ---- finding text in a tab ----------------------------------------------
import { nextTick } from "vue";
import * as Terminals from "../terminals.ts";
import { keyOf, noSession } from "../../../shared/util.ts";
import { isDatabaseGroup } from "../../groups/groups.ts";
import { state, ui } from "../../../shared/store/state.ts";
import { toggleList } from "../../sql/store/tables.ts";

// Only the tab on screen is being searched, so a count that arrives from any
// other terminal is about a buffer nobody is looking at.
Terminals.setFindHandler((key, res) => {
  if (state.current && keyOf(state.current) === key) ui.found = res;
});

// Opened again while it is already open, it reselects what is in the field
// rather than doing nothing, which is what every other find bar does.
export function openFind() {
  const g = state.currentGroup;
  // Beside a table it is the list that is searched, and there is no text to go through.
  if (g && g.device === undefined && isDatabaseGroup(g)) {
    if (g.noList) toggleList(g);
    nextTick(() => { const f = document.querySelector<HTMLInputElement>(".dbfind input"); f?.focus(); f?.select(); });
    return;
  }
  if (!state.current || noSession(state.current)) return;   // nothing to search
  ui.find = { at: Date.now() };
}

export function closeFind() {
  if (!ui.find) return;
  ui.find = null;
  ui.found = null;
  Terminals.findClear();
  // The bar had the keyboard, so the terminal has to be given it back by hand:
  // nothing else closed, so App.vue's watcher on the dialogs will not fire.
  if (state.current) Terminals.show(keyOf(state.current));
}
