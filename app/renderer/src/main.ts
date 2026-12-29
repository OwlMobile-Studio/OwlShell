import { createApp } from "vue";
import "@xterm/xterm/css/xterm.css";
import "./styles/index.css";
import App from "./App.vue";
import * as Terminals from "./features/terminal/terminals.ts";
import * as store from "./store.ts";
import { applyTheme, darkQuery } from "./features/settings/theme.ts";
import { noSession } from "./shared/util.ts";

declare global {
  interface Window { __owl: unknown }
}

Terminals.setLinkHandler({
  openUrl: url => window.owl.openUrl(url),
  async hover(key, token) {
    const tab = store.byKey.value.get(key);
    return !!tab && !noSession(tab) && !!(await store.askStat(tab, token)).exists;   // also warms the cache for the click
  },
  async open(key, token) {
    const tab = store.byKey.value.get(key);
    if (!tab || noSession(tab)) return;
    const st = await store.askStat(tab, token);
    if (!st.exists) return;              // not there: do nothing, say nothing
    store.openFile({ tab, path: token, stat: st });
  },
});

// System mode means system mode: if the desktop switches at dusk, so do we.
darkQuery.addEventListener("change", () => {
  if (store.state.prefs.theme === "system") applyTheme(store.state.prefs);
});

store.state.own = window.owl.own;
store.listen();
createApp(App).mount("#app");
store.start();

// The handle the test harnesses drive the app through. It exposes nothing the
// preload bridge does not already expose to this page.
window.__owl = { store, Terminals, applyTheme, mouseMode: () => Terminals.mouseMode() };
