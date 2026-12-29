import type { Mode } from "../../shared/colors.ts";

// The find bar: what it says about the matches, and the colours they are
// drawn in. The searching itself is xterm's (@xterm/addon-search), which
// already knows how to walk a buffer and how to put a match back together
// when it is split across two rows.

// What the bar reads out beside the field. The addon reports -1 for the
// active match once there are more matches than it will highlight, so a bare
// count has to read sensibly on its own.
export interface Found { index?: number; count?: number }

export function label(query: string, found?: Found | null): string {
  if (!query) return "";
  const count = found?.count || 0;
  if (!found || !count) return "no matches";
  const index = found.index ?? -1;
  if (index < 0) return `${count} match${count === 1 ? "" : "es"}`;
  return `${index + 1} of ${count}`;
}

// Backgrounds, not foregrounds: xterm draws these behind text that keeps the
// colour the program gave it, so a match has to stay readable without knowing
// what colour that is. Hence a dark wash under light text and a light one
// under dark, rather than the accent, which would swallow half the palette.
export const COLOURS: Record<Mode, { match: string; active: string }> = {
  dark: { match: "#4a4433", active: "#6b5a33" },
  light: { match: "#e6ddc8", active: "#d9c795" },
};

// The accent is spent on the active match's border and its mark in the
// overview ruler, where a thin line is all there is to see.
export function decorations(mode: Mode, accent: string) {
  const c = COLOURS[mode] || COLOURS.dark;
  return {
    matchBackground: c.match,
    matchOverviewRuler: c.match,
    activeMatchBackground: c.active,
    activeMatchBorder: accent,
    activeMatchColorOverviewRuler: accent,
  };
}
