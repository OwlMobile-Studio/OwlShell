import { BRAND, BRAND_BOX } from "./brands.ts";
import type { AgentKind } from "../../../types/settings.ts";

// Icon bodies. Constant strings, rendered with v-html by Icon.vue; nothing
// here ever comes from a file, a device or the network.
// The owl was drawn on a 24-unit grid; everything else on 16. Squeezing it
// into the wrong box mangled it.
export const VIEWBOX: Record<string, string> = { owl: "0 0 24 24", ...BRAND_BOX };

export const ICON: Record<string, string> = {
  running: '<path d="M8 2a6 6 0 1 1-6 6"/>',
  done: '<path d="M3 8.5l3.2 3.2L13 5"/>',
  failed: '<path d="M8 3v6M8 12.4v.1"/>',
  idle: '<path d="M5 4.5L9 8l-4 3.5"/>',
  database: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 2.7 10 2.7 10 0V4M3 8c0 2.7 10 2.7 10 0"/>',
  shell: '<path d="M3 4.5L6.5 8 3 11.5M8.5 12H13"/>',
  key: '<circle cx="5" cy="8" r="2.6"/><path d="M7.6 8H14v2.4M11.4 8v2"/>',
  query: '<path d="M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.500 4"/>',
  table: '<rect x="2" y="3" width="12" height="10" rx="1"/><path d="M2 6.5h12M6.5 6.5V13"/>',
  timeseries: '<path d="M2 13.500h12M2.500 10l3-3.500 3 2 4.500-5.500"/>',
  view: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.8"/>',
  sequence: '<path d="M2.5 12.5h3v-3h3v-3h3v-3h2"/>',
  schema: '<path d="M2 4.500h4.500L8 6h6v7H2zM2 4.500V3h4"/>',
  group: '<circle cx="6" cy="5.5" r="2.3"/><path d="M1.8 13c.3-2.7 2-3.9 4.2-3.9s3.9 1.200 4.200 3.900M10.500 3.500a2.300 2.300 0 0 1 0 4M12 9.500c1.400.5 2.200 1.700 2.400 3.500"/>',
  role: '<circle cx="8" cy="5.3" r="2.6"/><path d="M3 13.5c.4-3 2.4-4.4 5-4.4s4.6 1.4 5 4.400"/>',
  compare: '<rect x="2" y="3" width="4.6" height="10" rx="1"/><rect x="9.4" y="3" width="4.6" height="10" rx="1"/>',
  sort: '<path d="M5 6.5L8 3.5l3 3M5 9.5l3 3 3-3"/>',
  more: '<path d="M9.500 2.500h4v4M13.500 2.500L9 7M6.500 13.500h-4v-4M2.500 13.500L7 9"/>',
  // the menu an ⋯ stands for, as against `more`, which opens something out
  dots: '<path d="M3.4 8h.1M8 8h.1M12.6 8h.1"/>',
  ...BRAND,
  plus: '<path d="M8 3v10M3 8h10"/>',
  undo: '<path d="M3 6h7a3.5 3.5 0 0 1 0 7H6M5.5 3L3 6l2.5 3"/>',
  x: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  box: '<path d="M2.5 5L8 2l5.5 3v6L8 14l-5.5-3z"/><path d="M2.5 5L8 8l5.5-3M8 8v6"/>',
  // distinct from `box`: the badge says a group IS sandboxed, this configures it
  sliders: '<path d="M2 5h12M2 11h12"/><circle cx="6" cy="5" r="1.9"/><circle cx="10.5" cy="11" r="1.9"/>',
  devices: '<path d="M2 4h7v6H2zM10.5 6.5h3.5v7h-3.5zM4 12h3"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-4 3.6-4 8.4 0 12M8 2c4 3.6 4 8.4 0 12"/>',
  globeoff: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-4 3.6-4 8.4 0 12M8 2c4 3.6 4 8.4 0 12"/><path d="M2 2l12 12"/>',
  globewait: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.8M8 11v.1"/>',
  eye: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.8"/>',
  lock: '<path d="M4 7V5a4 4 0 0 1 8 0v2"/><rect x="3" y="7" width="10" height="6.5" rx="1.5"/>',
  link: '<path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2-2a2.5 2.5 0 0 0-3.5-3.5l-.6.6"/><path d="M9.5 6.5a2.5 2.5 0 0 0-3.5 0l-2 2a2.5 2.5 0 0 0 3.5 3.5l.6-.6"/>',
  plug: '<path d="M5.8 2v3.2M10.2 2v3.2M3.8 5.2h8.4v2.3a4.2 4.2 0 0 1-8.4 0zM8 11.7V14"/>',
  owl: '<path d="M4 3l4 3h8l4-3v10a8 8 0 0 1-16 0z"/><circle cx="8.7" cy="11" r="2.4"/><circle cx="15.3" cy="11" r="2.4"/><path d="M12 13.5v2"/>',
  // one closed outline: teeth drawn as separate rays read as a sun
  gear: '<path d="M6.68 3.28L6.94 1.28L9.06 1.28L9.32 3.28L11.43 4.5L13.28 3.72L14.35 5.56L12.75 6.78L12.75 9.22L14.35 10.44L13.28 12.28L11.43 11.5L9.32 12.72L9.06 14.72L6.94 14.72L6.68 12.72L4.57 11.5L2.72 12.28L1.65 10.44L3.25 9.22L3.25 6.78L1.65 5.56L2.72 3.72L4.57 4.5z"/><circle cx="8" cy="8" r="2"/>',
  server: '<rect x="2.5" y="3" width="11" height="4.2" rx="1"/><rect x="2.5" y="8.8" width="11" height="4.2" rx="1"/><path d="M5 5.1v.1M5 10.9v.1"/>',
  // An arrow onto a line, and off one. The line is what keeps the upload arrow
  // from reading as up-one-folder, which has none.
  download: '<path d="M8 2.2v7.4M4.8 6.4L8 9.6l3.2-3.2"/><path d="M2.8 13.3h10.4"/>',
  upload: '<path d="M8 9.6V2.2M4.8 5.4L8 2.2l3.2 3.2"/><path d="M2.8 13.3h10.4"/>',
  // A folder with a server in it. The plain folder means this computer's
  // files, and the two must not be the same picture.
  serverfiles: '<path d="M2 12.5v-9h4l1.5 2H14v7z"/><rect x="4.6" y="7.6" width="6.8" height="3.8" rx="1"/><path d="M6.3 9.5v.1"/>',
  // Filled, unlike the rest of the set: at 14px a triangle and a square drawn
  // as hairlines read as wire frames rather than as transport controls. The
  // attribute beats the `fill:none` the stylesheet puts on the svg, which is
  // inherited and so loses to a declaration on the shape itself.
  play: '<path fill="currentColor" d="M5 3.2v9.6L12.8 8z"/>',
  rerun: '<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3"/>',
  // Any agent, before one is chosen: each has a mark of its own below.
  spark: '<path d="M7 3C7.500 6.500 8.500 7.500 12 8 8.500 8.500 7.500 9.500 7 13 6.500 9.500 5.500 8.500 2 8 5.500 7.500 6.500 6.500 7 3zM12.500 2v3M11 3.500h3"/>',
  stop: '<rect fill="currentColor" x="4" y="4" width="8" height="8" rx="1"/>',
  branch: '<circle cx="4.5" cy="3.5" r="1.7"/><circle cx="4.5" cy="12.5" r="1.7"/><circle cx="11.5" cy="5" r="1.7"/><path d="M4.5 5.2v5.6M11.5 6.7c0 2.6-4.5 2-7 3.4"/>',
  newgroup: '<path d="M2 12.5v-9h4l1.5 2H14v7zM8 7.5v3M6.5 9h3"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2L14 14"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  split: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M8 3v10"/>',
  scratch: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 8.6h12M4.5 10.9h4"/>',
  sideleft: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><rect x="3" y="4" width="4.6" height="8"/>',
  sideright: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><rect x="8.4" y="4" width="4.6" height="8"/>',
  sidebar: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6.4 3v10"/>',
  layers: '<path d="M8 2.5l6 3-6 3-6-3z"/><path d="M2 8.5l6 3 6-3"/><path d="M2 11.2l6 3 6-3"/>',
  list: '<path d="M6 4h7M6 8h7M6 12h7"/><path d="M3.2 4h.1M3.2 8h.1M3.2 12h.1"/>',
  tree: '<path d="M2.8 3h10.4"/><path d="M4.6 3v8.5M4.6 7.2h2.2M4.6 11.2h2.2"/><path d="M7.6 7.2h5.6M7.6 11.2h5.6"/>',
  pencil: '<path d="M11.2 2.6l2.2 2.2L5.6 12.6 2.8 13.2l.6-2.8z"/>',
  save: '<path d="M3 3h7.5L13 5.5V13H3z"/><path d="M5.5 3v3.5h5V3M5.5 13v-3.5h5V13"/>',
  copy: '<rect x="5.8" y="5.8" width="7.7" height="7.7" rx="1.5"/><path d="M10.6 3.5H4a1.5 1.5 0 0 0-1.5 1.5v6.6"/>',
};

// Agents, drawn as simple marks in each one's colours rather than copies of
// their logos. Filled, so each part carries its own paint and the strip's
// stroke style does not reach it.
const rays = (n: number, r0: number, r1: number) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * 2 * Math.PI - Math.PI / 2, r = i % 2 ? r1 - 0.9 : r1;
  const p = (q: number) => (8 + q * Math.cos(a)).toFixed(2) + " " + (8 + q * Math.sin(a)).toFixed(2);
  return `M${p(r0)}L${p(r)}`;
}).join("");
const petals = Array.from({ length: 6 }, (_, i) =>
  `<ellipse cx="8" cy="5.4" rx="2.1" ry="3.4" transform="rotate(${i * 60} 8 8)"/>`).join("");

export const AGENT_ICON: Record<AgentKind, string> = {
  claude: `<path d="${rays(12, 1.2, 6.6)}" stroke="#d97757" stroke-width="1.7" stroke-linecap="round"/>`,
  codex: `<g stroke="currentColor" stroke-width="1.1" fill="none">${petals}</g>`,
  gemini: '<defs><linearGradient id="owl-gem" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#4d8cf5"/><stop offset="1" stop-color="#a771ee"/></linearGradient></defs>' +
    '<path d="M8 1C8.5 5 11 7.5 15 8C11 8.5 8.5 11 8 15C7.5 11 5 8.5 1 8C5 7.5 7.5 5 8 1Z" ' +
    'fill="url(#owl-gem)" stroke="none"/>',
  opencode: '<path d="M3 1.5H13V14.5H3ZM5.5 4V12H10.5V4Z" fill="currentColor" fill-rule="evenodd" stroke="none"/>' +
    '<path d="M5.5 6.5H10.5V12H5.5Z" fill="currentColor" opacity=".4" stroke="none"/>',
};
Object.assign(ICON, Object.fromEntries(Object.entries(AGENT_ICON).map(([k, v]) => [`agent-${k}`, v])));
export const AGENT_KINDS: [AgentKind, string][] = [["claude", "Claude Code"], ["codex", "Codex"], ["gemini", "Gemini"], ["opencode", "OpenCode"]];
