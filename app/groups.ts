// What main knows of a group: the folder and the sandbox stored for it. Looked
// up by an id and never by its name, since two groups may be called the same
// and one must not be opened under the other's rules.
import { randomUUID } from "node:crypto";
import type { SavedGroup } from "./types/settings.ts";

// One out of the settings file. Only its id has been looked at: the rest is
// still whatever is in there.
export type FoundGroup = { id: string } & { [K in Exclude<keyof SavedGroup, "id">]?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

// Every group with an id of its own. A list that needs nothing is returned as
// it is, which is how the caller knows there is nothing to write.
export function withIds(groups: unknown): unknown {
  if (!Array.isArray(groups)) return groups;
  const seen = new Set<string>();
  let changed = false;
  const out = groups.map((g: unknown) => {
    if (!isObject(g)) return g;
    if (typeof g.id === "string" && g.id && !seen.has(g.id)) { seen.add(g.id); return g; }
    changed = true;
    const id = randomUUID();
    seen.add(id);
    return { ...g, id };
  });
  return changed ? out : groups;
}

export const findById = (groups: unknown, id: unknown): FoundGroup | null =>
  (typeof id === "string" && id && Array.isArray(groups) &&
   groups.find((g: unknown): g is FoundGroup => isObject(g) && !g.device && g.id === id)) || null;
