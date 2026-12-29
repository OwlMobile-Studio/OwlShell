// The file panel's strip: which of two tabs is the same file, which tab is
// left looking at you once some of them are closed, and where a dragged one
// lands.

import type { FileSource } from "../../../../types/state.ts";

// A dragged file tab carries its own type, so the strip across the top and
// the group rows in the sidebar can tell it is not for them. During dragover
// only the types are readable, not the data, which is exactly enough.
export const FILE_MIME = "application/x-owlshell-file";

// The path alone does not identify a file. The same relative path under two
// groups is two files, and a name typed in two different shells can be two
// files on two machines, so whatever resolves the path is part of the key.
//
// A server comes first, and not the group its explorer was opened from: two
// servers browsed from one group would otherwise share a key, and /etc/hosts
// on one would show you the other's. Two tabs on the same server do share, as
// they should -- one machine, one path, one file.
//
// For a file on this computer main has said which one it is, and that is the
// whole of the key: one opened from a shell and from the explorer is one file.
/**
 * The server a file came from, or null for one on this computer.
 *
 * The tab used to be the whole answer. A tab on a server may now show this
 * computer's files beside them, so the pane says which side it was, and the
 * tab is only asked when nothing did -- every other way a file is opened.
 */
export const serverOf = (f: FileSource): { id: string; name: string; where?: string } | null =>
  (f?.side ? f.side.server ?? null : f?.tab?.server ?? null);

export const fileKey = (f: FileSource): string => {
  const t = f.tab, on = serverOf(f);
  if (f.real && !on) return f.real;
  return `${on?.id || f.explorer?.group || (t && "sessionId" in t && t.sessionId) || t?.id || ""}|${f.path}`;
};

/**
 * `path` with a renamed `from` in front of it swapped for `to`, or null if
 * this path has nothing to do with that rename. A folder takes everything
 * under it along, which is the whole reason this is not an equality check.
 */
export const movedTo = (path: string, from: string, to: string): string | null =>
  (path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : null);

// The machine and folder an explorer is showing.
export interface Source { group?: string; server?: { id: string } | null }

/**
 * Whether an open file came from the machine and folder an explorer is
 * showing, and so is one whose path that explorer can change.
 *
 * A server is matched by the server, since one group may browse several. A
 * group matches only files that are not on a server at all -- an explorer
 * opened from a group still records that group even when it is showing a
 * server, and renaming something here must not reach a file over there.
 */
export const sameSource = (f: FileSource, { group, server }: Source = {}): boolean => (server
  ? serverOf(f)?.id === server.id
  : !!group && f?.explorer?.group === group && !serverOf(f));

const last = (p: string) => p.split("/").pop() || p;

/**
 * Where an open file is after `from` was renamed to `to` in an explorer, or
 * null if it was not that file or under it. `real` is where `from` was, for a
 * file that came from somewhere else and has a path of another form.
 */
export function moved(f: FileSource, source: Source, from: string, to: string, real: string | null): { path: string; real?: string } | null {
  const own = sameSource(f, source) ? movedTo(f.path, from, to) : null;
  const at = real && f.real && !serverOf(f)
    ? movedTo(f.real, real, real.slice(0, real.lastIndexOf("/") + 1) + last(to)) : null;
  if (own !== null) return { path: own, real: at ?? f.real };
  if (at === null || !real || !f.real) return null;
  // A rename changes one name, and what is after it stays. Opened through a
  // link, the path may not have that name in it, and is left alone.
  const rest = f.real.slice(real.length), tail = last(real) + rest;
  const head = f.path.slice(0, -tail.length);
  const same = f.path.endsWith(tail) && (!head || /[/\\]$/.test(head));
  return { path: same ? head + last(to) + rest : f.path, real: at };
}

/**
 * The tab to show after `closing` have gone.
 *
 * Closing a tab you are not looking at leaves you where you were. Closing the
 * one you are looking at moves you right, because the tab that took its place
 * is the one your eye is already on -- except at the end of the strip, where
 * there is nothing to the right and the neighbour is on the left.
 */
export function afterClose<T>(files: T[], closing: T[], current: T | null): T | null {
  const left = files.filter(f => !closing.includes(f));
  if (current !== null && left.includes(current)) return current;
  const at = current === null ? -1 : files.indexOf(current);
  if (!left.length) return null;
  return left[Math.min(Math.max(at, 0), left.length - 1)];
}

/**
 * `list` with the tab at `from` moved to sit at `to`.
 *
 * `to` is an index into the list as it is now -- the gap the tab is dropped
 * into, 0 to length -- not into the list with the tab already taken out. That
 * is what the pointer is actually over, and leaving the arithmetic here is
 * what keeps it out of the drop handler.
 */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (!Number.isInteger(from) || from < 0 || from >= list.length) return list;
  const out = list.slice();
  const [moved] = out.splice(from, 1);
  out.splice(Math.max(0, from < to ? to - 1 : to), 0, moved);
  return out;
}
