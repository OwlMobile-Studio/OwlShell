// How big a panel gets when its edge is dragged. 0 is a size nobody chose, and
// the style sheet has one for that.
export const fitEdge = (px: number, least: number, room: number, whole: number): number =>
  Math.round(Math.max(least, Math.min(px, whole - room)));

// From the settings file, which can hold anything.
export const readEdge = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
