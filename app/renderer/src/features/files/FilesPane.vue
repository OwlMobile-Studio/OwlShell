<script setup lang="ts">
import { ref, watch, computed, nextTick } from "vue";
import Icon from "../../shared/Icon.vue";
import { state, ui, ask, savePrefs, openFile, fileRenamed, fileRemoved,
         dropTransfer, stopTransfer, toggleBeside } from "../../store.ts";
import { movedTo, sameSource } from "./filetabs.ts";
import { size, joinPath } from "../../shared/util.ts";
import { buildRows, folderOf, within, type EntryRow, type Row } from "./filetree.ts";
import { carries, carry, handlerOf } from "../../shared/drag.ts";
import type { Listing, RepoInfo, Transfer } from "../../../../types/ipc.ts";
import type { FilesSide, FilesTab, LocalGroup } from "../../../../types/state.ts";

// `place` is the side of a two-pane explorer this one is showing. Without it
// the pane is the tab's own, which is how every single-pane tab opens; the
// tab is itself a FilesSide, so there is one shape either way.
const props = defineProps<{ tab: FilesTab; place?: FilesSide | null }>();
const here = computed<FilesSide>(() => props.place ?? props.tab);
// Only the tab's own pane names the tab. The one beside it is showing another
// machine, and renaming the tab after it would say the wrong thing.
const own = computed(() => !props.place);

// Every folder this tab has read, keyed by its path inside the group folder
// ("" is the group folder itself). One listing per folder is what the tree
// needs and what the flat list needs, so both read the same map.
const folders = ref(new Map<string, Listing>());
const cur = ref("");                  // the folder the pane is rooted at
const pending = ref(new Set<string>());       // folders being read right now
type Repo = Extract<RepoInfo, { repoRoot: string }>;
const git = ref<Repo | null>(null);   // null until we know whether this is a repo
const error = ref("");
const busy = ref(false);

const listing = computed(() => folders.value.get(cur.value) || null);
const group = computed(() => state.groups.find((g): g is LocalGroup =>
  g.device === undefined && g.tabs.includes(props.tab)));
// Main turns this into a folder and a policy from what it has stored, so the
// window never names a path of its own. It refuses a group that is gone.
const groupId = () => group.value?.id ?? "";
// A pane opened on a server browses that server instead of a folder here.
// Everything below reads this rather than asking what kind of tab it is.
const server = computed(() => here.value.server || null);

// Which folders are open in the tree. It lives on the tab, not here, so that
// switching to a shell and back does not collapse everything you opened --
// this component is keyed by tab and remounts each time.
const openList = () => (here.value.open ||= []);
const isOpen = (rel: string) => openList().includes(rel);

// Reading one folder. The answer is keyed by the path the host resolved, not
// the one we asked with, so separators and "." can never split a folder into
// two entries in the map.
async function read(rel: string) {
  if (!group.value && !server.value) return null;
  pending.value.add(rel);
  const r = server.value
    ? await window.owl.sftp.list(server.value.id, rel)
    : await window.owl.files.list(groupId(), rel);
  pending.value.delete(rel);
  if (r.error !== undefined) return r;
  folders.value.set(r.path, r);
  return r;
}

async function load(rel = "") {
  if (!group.value && !server.value) return;
  busy.value = true;
  error.value = "";
  const r = await read(rel);
  busy.value = false;
  if (!r) return;
  if (r.error !== undefined) { error.value = r.error; return; }
  show(r);
}

// Root the pane at a folder that has just been read.
function show(r: Listing) {
  error.value = "";
  cur.value = r.path;
  here.value.rel = r.path;
  loadGit();
  if (own.value) {
    // The tab is named for what it is showing, which is what tells two of
    // them apart once there are two.
    const leaf = r.path ? r.path.split(/[/\\]/).filter(Boolean).pop()
                        : (r.root || "").split(/[/\\]/).filter(Boolean).pop();
    props.tab.name = leaf || "Files";
    // The tab's cwd is what the tooltip and the search dialog show.
    props.tab.cwd = r.path || "/";
  }
  fillOpen();
}

// The open folders are remembered, their contents are not. After a load, read
// back whatever is open underneath so the tree comes up as it was left.
async function fillOpen() {
  if (!state.prefs.fileTree) return;
  const want = openList().filter(rel => inside(rel) && !folders.value.has(rel));
  await Promise.all(want.map(read));
}

const inside = (rel: string) => !cur.value || rel === cur.value ||
  rel.startsWith(cur.value.endsWith("/") ? cur.value : cur.value + "/");

watch(here, side => {
  folders.value.clear();
  cur.value = side.rel || "";
  load(side.rel || "");
}, { immediate: true });

// Dragged into another group, the tab browses THAT group's folder, and a path
// from the old one means nothing there.
watch(group, (now, was) => {
  if (!was || now === was) return;
  here.value.rel = "";
  here.value.open = [];
  folders.value.clear();
  git.value = null;
  stopTyping();
  load("");
});

// Git is asked for separately: it is slower than a listing, and a folder that
// is not a repository should still appear at once.
async function loadGit() {
  // Reading a server's repository would be a command run over there, which is
  // a different thing from reading its files.
  if (!group.value || server.value) { git.value = null; return; }
  const r = await window.owl.git.info(groupId());
  git.value = r.error === undefined && r.repo ? r : null;
}

// Everything on disk may have moved: drop the lot and read back what is open.
async function refresh() {
  folders.value.clear();
  await load(cur.value);
  if (error.value && cur.value) await load("");
}

// ---- the rows -----------------------------------------------------------
// Dotfiles are noise in a project folder nine visits out of ten, so they are
// off until asked for, and the choice is remembered.
const rows = computed(() => buildRows(folders.value, cur.value, {
  tree: state.prefs.fileTree,
  hidden: state.prefs.showHidden,
  isOpen,
}));

const hiddenCount = computed(() =>
  (listing.value?.entries || []).filter(e => e.hidden).length);

// ---- what a row does ----------------------------------------------------
// In the tree a folder opens in place; in the flat list it replaces what you
// are looking at, which is the whole difference between the two modes.
async function enter(row: EntryRow) {
  if (!row.dir) {
    // A file goes to the panel on the right, not over the top of everything:
    // the folder you are working through stays where it is, and so does the
    // shell, so the next file is one click away rather than Esc and a click.
    return openFile({ tab: props.tab, path: row.rel, side: { server: server.value ?? undefined },
                      stat: { name: row.name, bytes: row.e.bytes ?? undefined },
                      explorer: { group: groupId() } });
  }
  if (!state.prefs.fileTree) return load(row.rel);

  const list = openList();
  const at = list.indexOf(row.rel);
  if (at >= 0) return list.splice(at, 1);
  list.push(row.rel);
  // A folder that cannot be read is not left looking open. The failure is
  // this folder's, not the pane's, so it is said and the rest stays up --
  // setting the pane's error would blank a tree that is otherwise fine.
  if (!folders.value.has(row.rel)) {
    const r = await read(row.rel);
    if (!r || r.error !== undefined) {
      const i = list.indexOf(row.rel);
      if (i >= 0) list.splice(i, 1);
      if (r?.error) alert(r.error);
    }
  }
}

// Which row the panel on the right is showing. Two explorers can be open on
// two groups, and two panes of one tab on two machines, so where the file
// came from has to match as well as the path.
const showing = (row: EntryRow) =>
  !row.dir && !!ui.file && sameSource(ui.file, source()) && ui.file.path === row.rel;

async function openNative(row: EntryRow) {
  // Handing a path on another machine to this one's file manager would open
  // whatever happens to sit at the same path here, or nothing.
  if (server.value) return alert("That file is on the server, so there is nothing here to open it with.");
  const r = await window.owl.files.openNative(groupId(), row.rel);
  if (r.error !== undefined) alert(r.error);
}

// The system's own file manager: at a file, in a folder, or in the one on show.
async function showNative(row: EntryRow | null) {
  const r = await window.owl.files.showNative(groupId(), row ? row.rel : cur.value);
  if (r.error !== undefined) alert(r.error);
}

// ---- git ----------------------------------------------------------------
// The status code git reports for a row, if any. A folder takes the state of
// anything beneath it, so a changed file deep inside still shows on the way in.
function gitOf(row: EntryRow) {
  const st = git.value?.status;
  if (!st) return null;
  if (st[row.rel]) return st[row.rel];
  if (!row.dir) return null;
  const under = Object.keys(st).find(k => k.startsWith(row.rel + "/"));
  return under ? st[under] : null;
}

const badge = (code: string | null) => {
  if (!code) return null;
  const c = code.trim();
  if (c === "??") return { t: "U", cls: "", title: "Not in git yet" };
  if (c.includes("D")) return { t: "D", cls: "del", title: "Deleted" };
  if (c.includes("A")) return { t: "A", cls: "add", title: "Added" };
  if (c.includes("R")) return { t: "R", cls: "mod", title: "Renamed" };
  return { t: "M", cls: "mod", title: "Changed" };
};

// History and diff only mean something for a file git is tracking.
const tracked = (row: EntryRow) => !row.dir && git.value && (gitOf(row) || "").trim() !== "??";

const openHistory = () =>
  { ui.history = { group: groupId(), branch: git.value?.branch }; };

const openBranches = () =>
  { ui.branches = { group: groupId(), nested: git.value?.nested }; };

const openGit = (row: EntryRow) =>
  { ui.git = { group: groupId(), name: row.name, rel: row.rel,
               branch: git.value?.branch }; };

// After a discard or a switch the listings and the status are both stale. The
// folder being shown may not exist on the other branch, so go back to the top.
watch(() => ui.gitChanged, refresh);

// ---- the head -----------------------------------------------------------
const up = () => {
  const p = cur.value;
  if (!p) return;
  const at = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  // On a server the folder above /etc is /, and "" would be the home folder.
  load(at < 0 ? "" : p.slice(0, at) || (server.value ? "/" : ""));
};

const toggleHidden = () => savePrefs({ showHidden: !state.prefs.showHidden });

// Collapsing everything by hand is tedious once a tree is deep, and leaving
// the mode is not the same as wanting it reset, so this is its own button.
const collapseAll = () => { here.value.open = []; };

function toggleTree() {
  savePrefs({ fileTree: !state.prefs.fileTree });
  if (state.prefs.fileTree) fillOpen();
}

// ---- files to and from the server ---------------------------------------
// The list itself lives in the store, since a transfer outlives this pane.
const mine = computed(() => (server.value
  ? ui.transfers.filter(t => t.server === server.value?.id)
  : []));
const pct = (t: Transfer) => (t.total ? Math.round(((t.done || 0) / t.total) * 100) : 0);

// The folder a drop would land in while something is over the pane, or null.
const dropAt = ref<string | null>(null);
// The folder under the pointer: a folder row is itself, any other row is the
// one it sits in, and off the rows it is the folder on show.
const folderAt = (e: DragEvent): string => (e.target instanceof Element
  ? e.target.closest<HTMLElement>("[data-folder]")?.dataset.folder : undefined) ?? cur.value;
// A row that shows where a drop goes: that folder, and what is open in it.
// The folder on show has no row of its own, so there the pane says it.
const lands = (row: Row) =>
  dropAt.value !== null && dropAt.value !== cur.value && within(row.rel, dropAt.value);
const carryingFiles = (e: DragEvent) => carries(e, "Files");

// ---- dragging one file from one pane to the other -----------------------
// A row carries which pane it left, so the pane it lands on knows whether
// that is a journey at all. Only the types are readable during dragover, so
// the type says "a file from an OwlShell explorer" and the data says which.
const ROW_MIME = "application/x-owlshell-row";
// `group` is the pane it left, not the one it lands on: with two groups side
// by side those differ, and a path inside one means nothing in the other.
interface Carried { pane: string; group: string; server: string | null; rel: string; name: string }
// This pane, told apart from the one beside it in the same tab.
const paneId = `${props.tab.id}${props.place ? ":beside" : ""}`;

function startDrag(e: DragEvent, row: EntryRow) {
  // A folder is a quantity, and a quantity is counted and named before it is
  // sent. The menu is where that happens.
  if (row.dir) return e.preventDefault();
  carry(e, ROW_MIME, JSON.stringify(
    { pane: paneId, group: groupId(), server: server.value?.id ?? null,
      rel: row.rel, name: row.name } satisfies Carried));
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy";
}

const rowIn = (e: DragEvent): Carried | null => {
  try {
    const raw = e.dataTransfer?.getData(ROW_MIME);
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return null;
    const { pane, group, server: on, rel, name } = v as Record<string, unknown>;
    if (typeof pane !== "string" || typeof group !== "string") return null;
    if (typeof rel !== "string" || typeof name !== "string") return null;
    if (on !== null && typeof on !== "string") return null;
    return { pane, group, server: on, rel, name };
  } catch { return null; }
};

// Where a row may be dropped: the other pane of this tab, and not this one.
// Within one pane there is nothing to carry it to, and between two panes on
// the same machine a copy is not what the gesture means.
const takes = (from: Carried | null) =>
  !!from && from.pane !== paneId && from.server !== (server.value?.id ?? null);

// One file, from here to the server. The real path is main's to work out --
// the window names a group and a path inside it, never a path of its own.
async function uploadRow(from: Carried, dir: string) {
  const to = server.value;
  if (!to) return;
  const r = await window.owl.files.whereIn(from.group, from.rel);
  if (r.error !== undefined) return alert(r.error);
  tryTo(() => window.owl.sftp.upload(to.id, dir, [r.real]));
}

// A whole folder, from this computer into the folder the OTHER pane of this
// tab is showing. Only this pane's own side is read from here: the tab holds
// where each side is, so the one on screen over there is `tab.rel`.
//
// What is about to go is counted and said first, as a worktree says its size
// before it is made. Over there it is one job, which cancels.
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function uploadFolder(row: EntryRow) {
  const on = props.tab.server;
  if (!on) return;
  const m = await window.owl.files.measure(groupId(), row.rel);
  if (m.error !== undefined) return alert(m.error);
  const into = props.tab.rel || "/";
  const says = [
    `Upload "${m.name}" into ${into} on ${on.name}?`,
    [some(m.files, "file"), size(m.bytes), ...(m.dirs ? [`in ${some(m.dirs, "folder")}`] : [])].join(", ") + ".",
    ...(m.git ? ["Its .git folder is not sent, as it is not shown here either."] : []),
    ...(m.links ? [`${some(m.links, "symbolic link")} ${m.links === 1 ? "is" : "are"} not followed.`] : []),
    ...(m.odd ? [`${some(m.odd, "other thing")} cannot be sent.`] : []),
    "Nothing over there is replaced: a name already in use is refused.",
  ].join("\n\n");
  if (!confirm(says)) return;
  tryTo(() => window.owl.sftp.uploadFolder(on.id, into, groupId(), row.rel));
}

// One file, from the server into a folder of this computer's.
function downloadRow(from: Carried, dir: string) {
  if (!from.server) return;
  tryTo(() => window.owl.sftp.downloadInto(from.server!, from.rel, groupId(), dir));
}

// The dialogs are main's, and so are the answers; everything after the first
// one arrives as an event. Only a refusal to start is worth an alert.
const tryTo = async (work: () => Promise<{ error?: string }>) => {
  try {
    const r = await work();
    if (r.error !== undefined) alert(r.error);
  } catch (err) { alert(err instanceof Error ? err.message : String(err)); }
};

function download(row: EntryRow) {
  const s = server.value;
  if (s) tryTo(() => window.owl.sftp.download(s.id, row.rel));
}
function downloadHere(row: EntryRow) {
  const s = server.value;
  if (s) tryTo(() => window.owl.sftp.downloadHere(s.id, row.rel));
}
// A row on a server is named by its whole path already.
const copyPath = (row: EntryRow) =>
  navigator.clipboard.writeText(row.rel).catch(() => alert("That could not be copied."));
function upload(files: string[] | null = null, dir = cur.value) {
  const s = server.value;
  if (s) tryTo(() => window.owl.sftp.upload(s.id, dir, files));
}

function onDragOver(e: DragEvent) {
  // From the desktop: only a server takes those, and only to upload them.
  if (server.value && carryingFiles(e)) { e.preventDefault(); dropAt.value = folderAt(e); return; }
  // From the other pane: readable as a type here, as data only on the drop.
  if (!carries(e, ROW_MIME)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  dropAt.value = folderAt(e);
}
// Going from one row to the next also leaves something, and is not leaving.
function onDragLeave(e: DragEvent) {
  const pane = handlerOf(e);
  if (!(e.relatedTarget instanceof Node) || !pane.contains(e.relatedTarget)) dropAt.value = null;
}
function onDrop(e: DragEvent) {
  dropAt.value = null;
  const dir = folderAt(e);
  const from = rowIn(e);
  if (from) {
    e.preventDefault();
    if (!takes(from)) return;
    return server.value ? uploadRow(from, dir) : downloadRow(from, dir);
  }
  if (!server.value || !carryingFiles(e)) return;
  e.preventDefault();
  // A folder among them is refused over there, which says so in the strip.
  const paths = [...(e.dataTransfer?.files || [])]
    .map(f => window.owl.sftp.pathOf(f)).filter(p => !!p) as string[];
  if (paths.length) upload(paths, dir);
}

// What has just landed on this computer is not in the listing yet either.
watch(() => ui.downloaded, () => { if (!server.value) refresh(); });

// What has just landed is not in the listing yet.
watch(() => ui.uploaded, () => { if (server.value) refresh(); });

// ---- making, renaming and removing --------------------------------------
// Whichever side this pane is showing. Every one answers { ok } or { error }.
const act = {
  create: (dir: string, name: string) => (server.value
    ? window.owl.sftp.create(server.value.id, dir, name)
    : window.owl.files.createIn(groupId(), dir, name)),
  rename: (rel: string, name: string) => (server.value
    ? window.owl.sftp.rename(server.value.id, rel, name)
    : window.owl.files.renameIn(groupId(), rel, name)),
  remove: (rel: string) => (server.value
    ? window.owl.sftp.remove(server.value.id, rel)
    : window.owl.files.removeIn(groupId(), rel)),
};

// Which machine and folder this pane is showing, for the sake of the file
// tabs on the right: they hold paths, and these change what paths mean.
const source = () => (server.value ? { server: server.value } : { group: groupId() });

// A sibling path, which is where a rename puts a thing: beside itself.
function beside(rel: string, name: string) {
  const cut = rel.lastIndexOf("/");
  return cut < 0 ? name : rel.slice(0, cut + 1) + name;
}

// What changed is on the far side, so the listing is read again rather than
// patched here: it is the one place that knows what is really there.
async function did(work: () => Promise<{ error?: string }>) {
  const r = await work();
  if (r.error !== undefined) { alert(r.error); return false; }
  await refresh();
  return true;
}

async function newFile(row: EntryRow | null) {
  const name = await ask("New file", "");
  if (name) did(() => act.create(folderOf(row, cur.value), name));
}

async function renameRow(row: EntryRow) {
  const name = await ask(`Rename ${row.name}`, row.name);
  if (!name || name === row.name) return;
  const to = beside(row.rel, name);
  if (!await did(() => act.rename(row.rel, name))) return;
  // A file open on the right follows, and so does a folder left expanded --
  // both still name where it used to be.
  fileRenamed(source(), row.rel, to);
  here.value.open = openList().map(rel => movedTo(rel, row.rel, to) ?? rel);
}

async function removeRow(row: EntryRow) {
  // A folder with anything in it is refused further down, so this only ever
  // asks about one thing going.
  if (!confirm(`Delete ${row.dir ? "the folder " : ""}"${row.name}"?\n\n` +
               "This does not go to a wastebasket.")) return;
  if (!await did(() => act.remove(row.rel))) return;
  fileRemoved(source(), row.rel);
  here.value.open = openList().filter(rel => movedTo(rel, row.rel, row.rel) === null);
}

// `row` is null on the empty space below the list, where only New file makes
// sense -- and it makes it in the folder on show.
// Only from the two-pane view, and only on this computer's side: the item
// names the folder the other pane is showing, which is what makes the
// question "this folder, into that one" rather than "upload, and hope".
const maySend = (row: EntryRow | null): row is EntryRow =>
  !!row?.dir && !server.value && !!props.tab.server && !!props.tab.beside;

function rowMenu(row: EntryRow | null, x: number, y: number) {
  ui.menu = { x, y, items: [
    { label: "New file\u2026", action: () => newFile(row) },
    ...(maySend(row) ? [
      { sep: true as const },
      { label: `Upload this folder into ${props.tab.rel || "/"}\u2026`,
        action: () => uploadFolder(row) },
    ] : []),
    // Not on a server, whose files are not here, nor for a sandboxed group.
    ...(!server.value && listing.value && !listing.value.sandboxed ? [
      { sep: true as const },
      ...(row && !row.dir ? [{ label: "Open file (Native)", action: () => openNative(row) }] : []),
      { label: "Open in File Explorer", action: () => showNative(row) },
    ] : []),
    ...(row && server.value ? [
      { sep: true as const },
      { label: "Copy path", action: () => copyPath(row) },
      ...(row.dir ? [] : [{ label: "Download to Downloads", action: () => downloadHere(row) }]),
    ] : []),
    ...(row ? [
      { sep: true as const },
      { label: "Rename\u2026", action: () => renameRow(row) },
      { label: "Delete\u2026", action: () => removeRow(row) },
    ] : []),
  ] };
}

// Crumbs for the path inside the group folder, root first.
const crumbs = computed(() => {
  const parts = cur.value ? cur.value.split(/[/\\]/).filter(Boolean) : [];
  // A server's paths are absolute; without the slash they would be read from
  // the home folder.
  const top = server.value ? "/" : "";
  return parts.map((name, i) => ({ name, rel: top + parts.slice(0, i + 1).join("/") }));
});

// ---- the address bar ----------------------------------------------------
const typing = ref(false);
const typed = ref("");
const refused = ref("");              // why the path typed was not opened
const field = ref<HTMLInputElement | null>(null);
const trail = ref<HTMLElement | null>(null);
let attempt = 0;                      // leaving the bar abandons a slow answer

// The whole path, so it can be copied out as well as typed over.
const fullPath = () => {
  const l = listing.value;
  if (!l) return "";
  if (server.value) return l.path;
  return l.path ? joinPath(l.root, l.path) : l.root;
};

async function startTyping() {
  if (!typing.value) typed.value = fullPath();
  typing.value = true;
  await nextTick();
  field.value?.focus();
  field.value?.select();
}
function stopTyping() {
  attempt++;
  typing.value = false;
  refused.value = "";
}
// Going to another window to copy a path is not giving up on this one.
const onBlur = () => { if (document.hasFocus()) stopTyping(); };

watch(() => ui.address, startTyping);
watch(typed, () => { refused.value = ""; });
// A path too long for the bar shows its end, which is the part that differs.
watch([crumbs, typing], () => {
  if (trail.value) trail.value.scrollLeft = trail.value.scrollWidth;
}, { flush: "post" });

// What was typed, as { path, file } or { error }. A relative path is read from
// the folder on show, as cd would.
async function find(text: string) {
  if (!server.value) return window.owl.files.locate(groupId(), cur.value, text);
  const at = /^[/~]/.test(text) ? text : joinPath(cur.value || "~", text);
  const st = await window.owl.sftp.stat(server.value.id, at);
  // Not there, or not reachable: listing it is what says which.
  if ("error" in st || !st.exists) return { path: at, file: null };
  const path = st.path || at;
  if (st.dir) return { path, file: null };
  return { path: path.slice(0, path.lastIndexOf("/")) || "/",
           file: { name: st.name, bytes: st.bytes } };
}

// A refusal leaves the folder on show and the text as typed, so a slip can be
// mended rather than typed again.
async function go() {
  const text = typed.value.trim();
  if (!text) return stopTyping();
  const mine = ++attempt;
  refused.value = "";
  const to = await find(text);
  if (mine !== attempt) return;
  const r = to.error !== undefined ? to : await read(to.path);
  if (mine !== attempt) return;
  if (!r || r.error !== undefined) { refused.value = r?.error || "That could not be opened."; return; }
  stopTyping();
  show(r);
  if (to.error === undefined && to.file) {
    openFile({ tab: props.tab, path: r.path ? joinPath(r.path, to.file.name) : to.file.name,
               side: { server: server.value ?? undefined },
               stat: to.file, explorer: { group: groupId() } });
  }
}
</script>

<template>
  <div class="filespane" :class="{ dropping: dropAt !== null && dropAt === cur }"
       @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div class="fphead">
      <button class="icon" :disabled="listing?.atRoot !== false" title="Up one folder"
              aria-label="Up one folder" @click="up">
        <svg viewBox="0 0 16 16"><path d="M8 12.5V4M4 7.5L8 3.5l4 4" /></svg>
      </button>
      <div v-if="typing" class="fpaddr typing" :class="{ bad: refused }">
        <input ref="field" v-model="typed" type="text" aria-label="Path to open"
               spellcheck="false" autocomplete="off" :aria-invalid="!!refused"
               @keydown.enter.prevent="go" @keydown.esc.prevent.stop="stopTyping" @blur="onBlur" />
      </div>
      <div v-else ref="trail" class="fpaddr">
        <button class="crumb" @click="load('')">{{ server ? server.name : group?.name }}</button>
        <template v-for="c in crumbs" :key="c.rel">
          <span class="dim">/</span>
          <button class="crumb" @click="load(c.rel)">{{ c.name }}</button>
        </template>
        <button class="fpedit" title="Type a path (Ctrl+L)" aria-label="Type a path"
                @click="startTyping" />
      </div>
      <button v-if="git" type="button" class="pill pillb" @click="openHistory" :title="git.nested
        ? `On branch ${git.branch}. This folder is inside a larger repository, so only what is under it is shown. Click for its history.`
        : `On branch ${git.branch}. Click for this folder's history.`">{{ git.branch }}<template v-if="git.dirty"> · {{ git.dirty }}</template></button>
      <button v-if="git" class="icon" title="Switch branch" aria-label="Switch branch" @click="openBranches">
        <Icon name="branch" />
      </button>
      <span v-if="listing?.sandboxed" class="pill on" title="Opening with apps on this computer is off for a sandboxed group">sandboxed</span>
      <!-- Only worth offering once something is open to collapse. -->
      <button v-if="state.prefs.fileTree && (here.open || []).length" class="icon"
              title="Collapse every folder" aria-label="Collapse every folder" @click="collapseAll">
        <svg viewBox="0 0 16 16"><path d="M4 6.5L8 3l4 3.5M4 12.5L8 9l4 3.5" /></svg>
      </button>
      <button class="icon" :class="{ on: state.prefs.fileTree }" @click="toggleTree"
              :title="state.prefs.fileTree
                ? 'Show one folder at a time'
                : 'Show folders as a tree'"
              :aria-label="state.prefs.fileTree ? 'Show one folder at a time' : 'Show folders as a tree'"
              :aria-pressed="state.prefs.fileTree">
        <Icon :name="state.prefs.fileTree ? 'tree' : 'list'" />
      </button>
      <button class="icon" :class="{ on: state.prefs.showHidden }" @click="toggleHidden"
              :title="state.prefs.showHidden
                ? 'Hide files that start with a dot'
                : `Show ${hiddenCount} hidden item${hiddenCount === 1 ? '' : 's'}`"
              :aria-label="state.prefs.showHidden ? 'Hide hidden files' : 'Show hidden files'"
              :aria-pressed="state.prefs.showHidden">
        <svg viewBox="0 0 16 16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="1.8" /></svg>
      </button>
      <button v-if="own && server" class="icon" :class="{ on: !!tab.beside }" @click="toggleBeside(tab)"
              :title="tab.beside ? 'Hide this computer\u2019s files' : 'Show this computer\u2019s files beside these'"
              :aria-label="tab.beside ? 'Hide this computer\u2019s files' : 'Show this computer\u2019s files beside these'"
              :aria-pressed="!!tab.beside">
        <Icon name="split" />
      </button>
      <button v-if="server" class="icon" title="Upload a file into this folder"
              aria-label="Upload a file into this folder" @click="upload()">
        <Icon name="upload" />
      </button>
      <button class="icon" title="Refresh" aria-label="Refresh" @click="refresh">
        <svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3" /></svg>
      </button>
    </div>

    <p v-if="refused" class="fpsays" role="alert">{{ refused }}</p>

    <div class="fpbody" @contextmenu.prevent="rowMenu(null, $event.clientX, $event.clientY)">
      <p v-if="error" class="msg">{{ error }}</p>
      <p v-else-if="busy && !listing" class="msg dim">Loading&hellip;</p>
      <p v-else-if="listing && !listing.entries.length" class="msg dim">This folder is empty.</p>
      <p v-else-if="listing && !rows.length" class="msg dim">
        Everything here starts with a dot. Use the eye button to show {{ hiddenCount }} hidden items.
      </p>
      <div v-else-if="listing" class="fplist">
        <template v-for="row in rows" :key="row.rel">
          <p v-if="row.more" class="fpmore" :class="{ lands: lands(row) }" :data-folder="folderOf(row, cur)" :style="{ paddingLeft: 24 + row.depth * 14 + 'px' }">
            First 500 of {{ row.more.total }} items.
          </p>
          <div v-else class="fprow" :class="{ lands: lands(row) }" :data-folder="folderOf(row, cur)" :draggable="!row.dir" @dragstart="startDrag($event, row)"
               @contextmenu.prevent.stop="rowMenu(row, $event.clientX, $event.clientY)">
            <button class="fpopen" @click="enter(row)" :class="{ on: showing(row) }"
                    :style="{ paddingLeft: 10 + row.depth * 14 + 'px' }"
                    :aria-expanded="state.prefs.fileTree && row.dir ? isOpen(row.rel) : undefined"
                    :title="row.dir
                      ? (state.prefs.fileTree
                          ? (isOpen(row.rel) ? `Collapse ${row.name}` : `Expand ${row.name}`)
                          : `Open ${row.name}`)
                      : `View ${row.name}`">
              <!-- The twisty is the tree's one new affordance; without it an
                   indented row says nothing about whether it can open. -->
              <svg v-if="state.prefs.fileTree" viewBox="0 0 16 16" class="twisty"
                   :class="{ open: isOpen(row.rel), none: !row.dir,
                             wait: pending.has(row.rel) }">
                <path v-if="row.dir" d="M6.5 4L10.5 8l-4 4" />
              </svg>
              <svg v-if="row.dir" viewBox="0 0 16 16" class="fpicon dirish">
                <path d="M2 12.5v-9h4l1.5 2H14v7z" />
              </svg>
              <svg v-else viewBox="0 0 16 16" class="fpicon">
                <path d="M4 2h5l3 3v9H4zM9 2v3h3" />
              </svg>
              <span class="cut">{{ row.name }}{{ row.dir ? "/" : "" }}</span>
              <span class="dim small">{{ row.dir ? "" : size(row.e.bytes) }}</span>
              <span v-if="badge(gitOf(row))" class="gstat" :class="badge(gitOf(row))?.cls"
                    :title="badge(gitOf(row))?.title">{{ badge(gitOf(row))?.t }}</span>
            </button>
            <button v-if="tracked(row)" class="icon" title="History and changes"
                    :aria-label="'Git history for ' + row.name" @click.stop="openGit(row)">
              <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="2.2" /><path d="M8 1.5v4.3M8 10.2v4.3M14.5 8h-4.3M5.8 8H1.5" /></svg>
            </button>
            <button v-if="server && !row.dir" class="icon" :title="'Download ' + row.name"
                    :aria-label="'Download ' + row.name" @click.stop="download(row)">
              <Icon name="download" />
            </button>
            <!-- Only for a group whose files this computer's apps may touch. -->
            <button v-if="!server && !row.dir && !listing.sandboxed" class="icon" title="Open with the default app"
                    :aria-label="'Open ' + row.name" @click.stop="openNative(row)">
              <svg viewBox="0 0 16 16"><path d="M6.5 3H3v10h10V9.5M9.5 2.5H13V6M13 3L7.5 8.5" /></svg>
            </button>
          </div>
        </template>
      </div>
    </div>

    <!-- Under the list, so a transfer starting does not shift the rows. -->
    <div v-if="mine.length" class="xfers">
      <div v-for="t in mine" :key="t.job" class="xfer" :class="t.state">
        <Icon :name="t.way === 'up' ? 'upload' : 'download'" />
        <span class="cut">{{ t.name }}</span>
        <template v-if="t.state === 'going'">
          <span class="xbar"><i :style="{ width: pct(t) + '%' }" /></span>
          <span class="dim small">{{ pct(t) }}%</span>
        </template>
        <span v-else-if="t.state === 'failed'" class="xerr cut" :title="t.error || undefined">{{ t.error }}</span>
        <!-- A folder that was stopped says where, as a failure does. -->
        <span v-else-if="t.error" class="xsays dim small cut" :title="t.error">{{ t.error }}</span>
        <span v-else class="dim small">{{ t.state === "stopped" ? "stopped" : "done" }}</span>
        <button class="icon x" :title="t.state === 'going' ? `Stop ${t.name}` : `Dismiss ${t.name}`"
                :aria-label="t.state === 'going' ? `Stop ${t.name}` : `Dismiss ${t.name}`"
                @click="t.state === 'going' ? stopTransfer(t.job) : dropTransfer(t.job)">
          <Icon name="x" />
        </button>
      </div>
    </div>
  </div>
</template>
