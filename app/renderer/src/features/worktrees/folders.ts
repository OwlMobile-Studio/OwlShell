// Which folders are in a worktree, as checkboxes. What is kept is those that are
// not, with none of them inside another.
import type { TreeChoice } from "../../../../types/settings.ts";
import type { WorktreeDir } from "../../../../types/ipc.ts";

const inside = (dir: string, of: string) => dir.startsWith(`${of}/`);
const parent = (dir: string) => dir.slice(0, Math.max(0, dir.lastIndexOf("/")));
export const childrenOf = (dirs: WorktreeDir[], of: string): WorktreeDir[] => dirs.filter(d => parent(d.dir) === of).sort((a, b) => b.size - a.size);

export const partOf = (dir: string, without: string[]): "in" | "out" | "part" =>
  without.some(w => w === dir || inside(dir, w)) ? "out" : without.some(w => inside(w, dir)) ? "part" : "in";

export function toggle(dir: string, dirs: WorktreeDir[], without: string[]): string[] {
  const rest = without.filter(w => w !== dir && !inside(w, dir));
  if (partOf(dir, without) === "in") return [...rest, dir].sort();
  // Inside one that is left out: then all beside the way to it stay out.
  const top = rest.find(w => inside(dir, w));
  if (!top) return rest.sort();
  const out = rest.filter(w => w !== top);
  for (let at = dir; at !== top; at = parent(at)) out.push(...childrenOf(dirs, parent(at)).map(d => d.dir).filter(d => d !== at));
  return out.sort();
}

export function sizeWithout(total: number, dirs: WorktreeDir[], without: string[]): number {
  const size = new Map(dirs.map(d => [d.dir, d.size]));
  return total - without.reduce((n, w) => n + (size.get(w) || 0), 0);
}

// From the settings, which anybody can edit.
export function readChoices(v: unknown): Record<string, TreeChoice> {
  const out: Record<string, TreeChoice> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [repo, c] of Object.entries(v as Record<string, unknown>)) {
    if (!c || typeof c !== "object") continue;
    const { on, without, copy, run } = c as Partial<Record<keyof TreeChoice, unknown>>;
    const texts = (l: unknown) => (Array.isArray(l) ? l.filter((d): d is string => typeof d === "string") : []);
    out[repo] = { on: on === true, without: texts(without), copy: texts(copy), run: typeof run === "string" ? run : "" };
  }
  return out;
}

// What is copied and run in a new one, in a few words.
export const sayPrepare = (c: Pick<TreeChoice, "copy" | "run">): string =>
  [c.copy.length ? `Copy ${c.copy.join(", ")}` : "", c.run ? `${c.copy.length ? "run" : "Run"} ${c.run}` : ""].filter(Boolean).join(", then ") || "Nothing";
export const filesIn = (text: string): string[] => [...new Set(text.split(",").map(f => f.trim()).filter(Boolean))];
