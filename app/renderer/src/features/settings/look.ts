// Applying the chosen look to a window that is not the main one.
import { shade, readableOn, accentFor, type Mode } from "../../shared/colors.ts";
import type { Theme } from "../../../../types/settings.ts";

export function applyLook({ theme = "dark", accent = "#f2a93b" }: { theme?: Theme; accent?: string } = {}): Mode {
  const mode: Mode = theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme;
  const a = accentFor(accent, mode);
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.style.setProperty("--accent", a);
  root.style.setProperty("--accent-hi", shade(a, mode === "dark" ? 18 : -18));
  root.style.setProperty("--on-accent", readableOn(a));
  return mode;
}
