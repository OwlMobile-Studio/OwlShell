// Turning folders into rows, for the group explorer.
//
// Both of the explorer's modes draw the same thing: a list of rows, each with
// a depth. The flat mode is the tree with nothing expanded, so there is one
// function rather than two code paths that must be kept looking alike.
//
// Rendering a flat array, rather than a component per folder, keeps one
// element per file: scroll position, keyboard order and the row the file panel
// has open all follow from the order of this array.
import { joinPath } from "../../shared/util.ts";
import type { Entry, Listing } from "../../../../types/ipc.ts";

// A folder whose listing was cut short reports it as a row of its own, under
// the entries it does have, so the count belongs to that folder rather than to
// the bottom of the pane.
export const MORE = "\u0000more";

export type Folder = Pick<Listing, "entries" | "total" | "truncated">;
export interface EntryRow { e: Entry; rel: string; depth: number; name: string; dir: boolean; more?: undefined }
export interface MoreRow { more: Folder; rel: string; depth: number; dir: false; e?: undefined; name?: undefined }
export type Row = EntryRow | MoreRow;

/**
 * The folder a row belongs to, which is where something made or dropped on it
 * goes: a folder row is its own, any other is the one it sits in, and no row
 * at all is `cur`. Works for both kinds of path, a relative one here and an
 * absolute one on a server.
 */
export function folderOf(row: Row | null, cur: string): string {
  if (!row) return cur;
  if (row.more) return row.rel.slice(0, -MORE.length);
  if (row.dir) return row.rel;
  const cut = row.rel.lastIndexOf("/");
  return cut < 0 ? "" : (cut === 0 ? "/" : row.rel.slice(0, cut));
}

/** Whether `rel` is `folder` or something under it. */
export const within = (rel: string, folder: string): boolean => !folder || rel === folder ||
  rel.startsWith(folder.endsWith("/") ? folder : folder + "/") || rel === folder + MORE;

interface Options { tree?: boolean; hidden?: boolean; isOpen?: (rel: string) => boolean }

/**
 * @param folders  Map of rel path -> listing, "" being the group folder.
 * @param cur      The folder the pane is rooted at.
 * @param tree     Expand folders in place, instead of one folder at a time.
 * @param hidden   Include names that start with a dot.
 * @param isOpen   rel -> whether that folder is expanded.
 */
export function buildRows(folders: Map<string, Folder>, cur = "",
                          { tree = false, hidden = false, isOpen = () => false }: Options = {}): Row[] {
  const out: Row[] = [];
  const seen = new Set<string>();          // a link back up a tree is a loop, not rows

  const walk = (rel: string, depth: number) => {
    const l = folders.get(rel);
    if (!l || seen.has(rel)) return;
    seen.add(rel);
    for (const e of l.entries) {
      if (e.hidden && !hidden) continue;
      const at = rel ? joinPath(rel, e.name) : e.name;
      out.push({ e, rel: at, depth, name: e.name, dir: e.dir });
      if (tree && e.dir && isOpen(at)) walk(at, depth + 1);
    }
    if (l.truncated) out.push({ more: l, rel: rel + MORE, depth, dir: false });
  };

  walk(cur, 0);
  return out;
}
