import * as Terminals from "../terminal/terminals.ts";
import { shade, readableOn, accentFor, type Mode } from "../../shared/colors.ts";
import type { Settings } from "../../../../types/settings.ts";

export { shade, readableOn, accentFor };

export const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

export const resolvedMode = (prefs: Pick<Settings, "theme">): Mode =>
  prefs.theme === "system" ? (darkQuery.matches ? "dark" : "light") : prefs.theme;

export function applyTheme(prefs: Pick<Settings, "theme" | "accent">): Mode {
  const mode = resolvedMode(prefs);
  const accent = accentFor(prefs.accent, mode);
  const root = document.documentElement;
  root.dataset.theme = mode;
  // The accent is one token; everything accented reads from it.
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-hi", shade(accent, mode === "dark" ? 18 : -18));
  root.style.setProperty("--on-accent", readableOn(accent));
  Terminals.setTheme(mode, accent);
  return mode;
}
