// Colour maths, with nothing else attached. The diff window needs the same
// accent handling as the main window but has no terminal in it, and importing
// the theme module would have pulled xterm into that bundle.
export type Mode = "dark" | "light";

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const parseHex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

export const shade = (hex: string, pct: number): string => {
  const [r, g, b] = parseHex(hex), f = pct / 100;
  const mix = (v: number) => clamp(f >= 0 ? v + (255 - v) * f : v * (1 + f));
  return `#${[mix(r), mix(g), mix(b)].map(v => v.toString(16).padStart(2, "0")).join("")}`;
};

// Text on an accent-coloured button has to stay readable whatever colour is
// chosen, so pick by luminance rather than assuming a dark accent.
export const readableOn = (hex: string): string => {
  const [r, g, b] = parseHex(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 150 ? "#241a08" : "#fff8ea";
};

const luminance = (hex: string) => {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// The accent is chosen once and used in both modes, so a colour picked against
// a dark background has to be darkened to stay readable on paper. Without this
// the light palette's own accent was simply overwritten and light mode kept
// the bright amber, which is exactly what it was meant not to do.
export const accentFor = (hex: string, mode: Mode): string =>
  mode === "light" && luminance(hex) > 140 ? shade(hex, -30) : hex;

