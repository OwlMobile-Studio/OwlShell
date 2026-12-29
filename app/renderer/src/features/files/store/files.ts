// ---- the file panel ----------------------------------------------------
import { fileKey, moved, serverOf, afterClose, reorder, type Source } from "../filetabs.ts";
import { isLocalTab } from "../../../shared/util.ts";
import { state, ui } from "../../../shared/store/state.ts";
import { savePrefs } from "../../../shared/store/saving.ts";
import type { FileSource, OpenFile } from "../../../../../types/state.ts";

// Every way of opening a file ends here: a click in the explorer, Ctrl+click
// on a name in terminal output, the right-click menu. They all land in the
// dock on the right, where files stay while you keep working -- one tab each,
// so reading two of them is not two round trips.
let nextFile = 0;

// Opening a file already open brings its tab forward rather than making a
// second one -- including when it is being edited, where a second copy of the
// same text would be a way to lose work.
export async function openFile(from: FileSource): Promise<OpenFile> {
  const src = await placed(from);
  const open = openAlready(src);        // after the wait, so two clicks are one tab
  if (open) return (ui.file = open);
  ui.files.push({ ...src, id: `V${++nextFile}`, name: src.stat?.name || src.path, dirty: false });
  return (ui.file = ui.files[ui.files.length - 1]);
}

export function openAlready(src: FileSource): OpenFile | undefined {
  const key = fileKey(src);
  return ui.files.find(f => fileKey(f) === key);
}

// The same, knowing which file it is. One that main cannot place is opened all
// the same, and the view says what is wrong with it.
export async function placed(src: FileSource): Promise<FileSource> {
  const { tab, path, explorer } = src;
  if (serverOf(src)) return src.stat?.path ? { ...src, path: src.stat.path } : src;
  const r = explorer?.group ? await window.owl.files.whereIn(explorer.group, path)
    : isLocalTab(tab) ? await window.owl.files.where(tab.sessionId, path) : null;
  return r && r.error === undefined ? { ...src, path: r.path, real: r.real } : src;
}

// An edit in progress is the one thing worth stopping for, and the view that
// owns the text is what marks its own tab.
const mayDrop = (list: OpenFile[]) => !list.some(f => f.dirty) ||
  confirm(list.filter(f => f.dirty).map(f => f.name).join(", ") +
          (list.filter(f => f.dirty).length > 1 ? " have" : " has") +
          " changes you have not saved.\n\nDiscard them?");

export function closeFiles(list: OpenFile[]): void {
  if (!list.length || !mayDrop(list)) return;
  const next = afterClose(ui.files, list, ui.file);
  ui.files = ui.files.filter(f => !list.includes(f));
  ui.file = next;
}

export const closeFile = (f = ui.file) => f && closeFiles([f]);

// Dragging one tab past another. Which file is on screen does not change: it
// is the same object, in a new place.
export const moveFile = (from: number, to: number) => { ui.files = reorder(ui.files, from, to); };
export const selectFile = (f: OpenFile) => { ui.file = f; };

// ---- when a file is renamed or deleted under an open tab -----------------
// The panel on the right holds paths, and the explorer has just changed what
// those paths mean. Without this a renamed file keeps its old name on the tab
// and saves into thin air.

//
// Asked for once it has gone, which main can still answer.
async function wasAt(source: Source, path: string): Promise<string | null> {
  if (source.server || !source.group) return null;
  const r = await window.owl.files.whereIn(source.group, path);
  return r.error === undefined ? r.real : null;
}

export async function fileRenamed(source: Source, from: string, to: string): Promise<void> {
  const real = await wasAt(source, from);
  for (const f of ui.files) {
    const now = moved(f, source, from, to, real);
    if (!now) continue;
    Object.assign(f, now, { name: now.path.split(/[/\\]/).pop() || now.path });
  }
}

export async function fileRemoved(source: Source, path: string): Promise<void> {
  const real = await wasAt(source, path);
  // closeFiles asks before dropping anything unsaved, which is worth keeping
  // here: the file has gone, so the text in the editor is the last of it.
  const gone = ui.files.filter(f => moved(f, source, path, path, real));
  if (gone.length) closeFiles(gone);
}

// ---- files moving to and from a server ----------------------------------
export const dropTransfer = (job: number) => { ui.transfers = ui.transfers.filter(x => x.job !== job); };
export const stopTransfer = (job: number) => window.owl.sftp.cancel(job);

// The same menu the tab strip across the top has, for the same reasons: the
// lists are worked out on the click, since a tab can go while it is open.
export function fileMenu(f: OpenFile, x: number, y: number): void {
  const left = () => ui.files.slice(0, Math.max(0, ui.files.indexOf(f)));
  const right = () => (ui.files.includes(f) ? ui.files.slice(ui.files.indexOf(f) + 1) : []);
  const others = () => ui.files.filter(o => o !== f);
  const group = f.explorer?.group;
  ui.menu = { x, y, items: [
    { label: "Close", action: () => closeFile(f) },
    { sep: true },
    { label: "Close all", action: () => closeFiles([...ui.files]) },
    { label: "Close all to the left", disabled: !left().length, action: () => closeFiles(left()) },
    { label: "Close all to the right", disabled: !right().length, action: () => closeFiles(right()) },
    { label: "Close all but this", disabled: !others().length, action: () => closeFiles(others()) },
    // Only the explorer knows a group, and only a group can be resolved to a
    // folder on this computer. A sandboxed one is refused by the host, which
    // says so better than a greyed-out item would.
    ...(group ? [
      { sep: true as const },
      { label: "Open with the default app", action: async () => {
        const r = await window.owl.files.openNative(group, f.path);
        if (r.error !== undefined) alert(r.error);
      } },
    ] : []),
  ] };
}

// Narrow enough and it is not a file view; wide enough and the terminal is
// not a terminal. Both ends are held here so no caller has to remember them.
const MIN_FILE = 260;
export const clampFileWidth = (px: number): number =>
  Math.round(Math.max(MIN_FILE, Math.min(px, Math.max(MIN_FILE, innerWidth - 420))));

// Dragging writes to state on every move; only the release is written to disk.
export function setFileWidth(px: number, save?: boolean): void {
  const w = clampFileWidth(px);
  if (save) savePrefs({ fileWidth: w });
  else state.prefs.fileWidth = w;
}
