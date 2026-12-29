// Reading a file to look at it, on this machine or someone else's.
//
// This grants no privilege that a shell does not already grant: a device that
// may open a session here can already `cat` anything this account can read.
// The one real boundary is the sandbox -- a sandboxed session that could read
// the host filesystem would make the sandbox a lie -- so that is enforced here
// rather than trusted to callers. See docs/remote-control.md §6b.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { codeOf } from "./errors.ts";
import { expandHome } from "./paths.ts";
import os from "node:os";
import type { Entry, FileKind, FileText, Listing, Located, Measure, Named, Ok, Preview, Saved, Stat, Tree, Where } from "./types/ipc.ts";
import type { TabSandbox } from "./types/settings.ts";

// What this has to know of the tab a path was seen in.
type Session = { cwd?: string; sandbox?: TabSandbox | null } | null | undefined;
type Place = { abs: string; root: string };

const require = createRequire(import.meta.url);   // for Electron, only once it is needed

const MAX_DECODE = 64 * 1024 * 1024;   // do not try to decode a huge file
// A preview must fit in one protocol frame. base64 costs a third, so keep well
// under protocol.MAX_PAYLOAD (1 MiB) rather than discovering the limit on the
// wire, where it tears the link down.
const MAX_PREVIEW_B64 = 700 * 1024;
export const MAX_TEXT = 256 * 1024;           // a preview, not an editor
export const MAX_EDIT = 1024 * 1024;          // the whole file, for one that is
export const PREVIEW_PX = 1200;
// A picture up to this big is sent as it is to this computer's own window, so
// that zooming in finds something. The window draws it, and not this process.
export const MAX_PICTURE = 20 * 1024 * 1024;

const IMAGE = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".avif"]);
const TEXTY = new Set([".txt", ".md", ".log", ".json", ".yml", ".yaml", ".toml", ".ini",
                       ".csv", ".sh", ".js", ".ts", ".py", ".rs", ".go", ".c", ".h",
                       ".css", ".html", ".xml", ".conf", ".env", ".sql"]);

// The path with every symlink resolved. For something that does not exist yet,
// resolve the deepest parent that does, so a missing file is still judged by
// where it would actually be.
function real(p: string): string {
  try { return fs.realpathSync(p); }
  catch (e) {
    if (codeOf(e) !== "ENOENT") throw e;
    const parent = path.dirname(p);
    if (parent === p) return p;
    return path.join(real(parent), path.basename(p));
  }
}

export const kindOf = (p: string): FileKind => {
  const e = path.extname(p).toLowerCase();
  if (e === ".svg") return "svg";
  return IMAGE.has(e) ? "image" : TEXTY.has(e) ? "text" : "other";
};

// Text is decided by content, not by extension: Makefile, Dockerfile, .bashrc
// and a log called .out are all text, and none of them say so in their name.
// A NUL byte means binary -- no real text file has one -- and a scattering of
// replacement characters means it decoded as something else.
export function looksLikeText(buf: Buffer): boolean {
  if (buf.includes(0)) return false;
  const s = buf.toString("utf8");
  let bad = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0xfffd) bad++;
  return bad / Math.max(1, s.length) < 0.01;
}

// For anything that is not text, showing the bytes beats refusing to look.
function hexDump(buf: Buffer, limit = 2048): string {
  const b = buf.subarray(0, limit);
  const lines: string[] = [];
  for (let off = 0; off < b.length; off += 16) {
    const row = b.subarray(off, off + 16);
    const hex = [...row].map(x => x.toString(16).padStart(2, "0")).join(" ").padEnd(47);
    const txt = [...row].map(x => (x >= 32 && x < 127 ? String.fromCharCode(x) : ".")).join("");
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex}  |${txt}|`);
  }
  return lines.join("\n");
}

// Where a path typed in THIS session actually lives on disk.
//
// A sandboxed session sees the group's folder as /work, so /work/x is the
// host's <folder>/x and nothing outside <folder> exists for it at all.
export function resolveIn(session: Session, p: string): { abs: string; root: string | null } {
  if (!p) throw new Error("no path");
  const sb = session?.sandbox;
  const base = session?.cwd || process.cwd();

  if (!sb) {
    const abs = path.resolve(base, p);
    return { abs, root: null };
  }

  const root = path.resolve(sb.folder);
  // Inside the container the mount is /work; map it back before resolving.
  let rel = p;
  if (path.posix.isAbsolute(p)) {
    if (p === "/work" || p.startsWith("/work/")) rel = p.slice("/work".length).replace(/^\//, "");
    else throw new Error(`${p} is outside the sandbox`);
  }
  const abs = path.resolve(root, rel);

  // resolve() collapses .. but does NOT follow symlinks, and a link inside the
  // folder pointing out of it would otherwise be readable -- which it was, and
  // it read an ssh key. Compare real paths, not spelled ones.
  const realRoot = real(root);
  const realAbs = real(abs);
  if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) {
    throw new Error(`${p} is outside the sandbox`);
  }
  return { abs: realAbs, root: realRoot };
}

// A group's file explorer is rooted at that group's folder and cannot leave
// it. This is deliberately not resolveIn: that one answers "where does a path
// typed in this session live", and an explorer has no session. Containment is
// checked on REAL paths, so a symlink inside the folder cannot aim the
// explorer -- or a native open -- at something outside it.
export function resolveUnder(root: string, rel: string | null | undefined): Place {
  const realRoot = real(path.resolve(expandHome(root)));
  const abs = path.resolve(realRoot, rel ? rel.replace(/^[/\\]+/, "") : ".");
  const realAbs = real(abs);
  if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) {
    throw new Error("that path is outside the folder");
  }
  return { abs: realAbs, root: realRoot };
}

// How the system's file manager shows a path: a folder is opened, and a file
// is pointed at in the folder it sits in. On a Mac a folder can be an app or
// a document, "Some.app", and opening that would run it, so it is pointed at.
export function howToShow(root: string, rel: string | null | undefined, platform: string = process.platform): { abs: string; open: boolean } {
  const { abs } = resolveUnder(root, rel);
  return { abs, open: fs.statSync(abs).isDirectory() && !(platform === "darwin" && path.extname(abs)) };
}

// A path typed into the explorer's address bar, placed inside the group folder.
// Absolute, from ~, or relative to the folder on show, the way cd reads it. A
// sandboxed group's folder is /work to its shells, so that spelling is
// understood too. The fence is resolveUnder's, and it is checked before
// anything says whether the path exists.
export function locate(root: string, cur: string | null | undefined, typed: unknown, { sandboxed = false } = {}): Located {
  const text = String(typed ?? "").trim();
  if (!text) throw new Error("no path");
  const realRoot = real(path.resolve(expandHome(root)));
  let want = expandHome(text);
  if (sandboxed && /^\/work(\/|$)/.test(want)) want = path.join(realRoot, want.slice("/work".length));

  let abs: string;
  try {
    abs = real(path.resolve(realRoot, cur || "", want));
    resolveUnder(realRoot, path.relative(realRoot, abs));
  } catch (e) {
    if (codeOf(e)) throw new Error(`Cannot open ${text}`);
    throw new Error(`That is outside this group's folder, ${realRoot}`);
  }
  let st;
  try { st = fs.statSync(abs); }
  catch (e) { throw new Error(codeOf(e) === "ENOENT" ? `There is nothing at ${text}` : `Cannot open ${text}`); }

  // A file is answered as the folder it sits in and its name, which is how
  // the explorer's own rows spell it.
  const dir = st.isDirectory();
  return {
    path: path.relative(realRoot, dir ? abs : path.dirname(abs)),
    file: dir ? null : { name: path.basename(abs), bytes: st.size },
  };
}

// One directory, for the explorer. Folders first, then names, the same order
// the preview listing uses.
export function list(root: string, rel: string | null | undefined): Listing {
  const { abs, root: realRoot } = resolveUnder(root, rel);
  const st = fs.statSync(abs);
  if (!st.isDirectory()) throw new Error("not a folder");

  const all = fs.readdirSync(abs, { withFileTypes: true })
    // git's own storage is not content: showing it invites browsing into
    // internals and opening them with host apps, and it is never what you
    // came to the folder for.
    .filter(d => !(d.name === ".git" && d.isDirectory()))
    .map((d): Entry => {
      const dir = d.isDirectory() ||
        (d.isSymbolicLink() && (() => { try { return fs.statSync(path.join(abs, d.name)).isDirectory(); }
                                        catch { return false; } })());
      let bytes: number | null = null, mtime = 0;
      if (!dir) {
        try { const s = fs.statSync(path.join(abs, d.name)); bytes = s.size; mtime = s.mtimeMs; }
        catch { /* vanished or unreadable; still worth listing */ }
      }
      return { name: d.name, dir, bytes, mtime, kind: dir ? "dir" : kindOf(d.name),
               link: d.isSymbolicLink(), hidden: d.name.startsWith(".") };
    })
    .sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name));

  const rePath = path.relative(realRoot, abs);
  return {
    root: realRoot,
    path: rePath,                       // "" at the root
    atRoot: rePath === "",
    entries: all.slice(0, 500),
    total: all.length,
    truncated: all.length > 500,
  };
}

// Which file that is, however it was come by: its real path, always with / in
// it, is the same from a shell and from the explorer. A shell's folder changes,
// so what was typed there is also given back as a path that will not.
const asKey = (abs: string) => (path.sep === "/" ? abs : abs.split(path.sep).join("/"));
export function where(session: Session, p: string): Where {
  const { abs, root } = resolveIn(session, p);
  return { real: asKey(real(abs)), path: root === null ? abs : path.posix.join("/work", asKey(path.relative(root, abs))) };
}
// One that has just gone is still said to be where it was.
export const whereUnder = (root: string, rel: string): Where => ({ real: asKey(resolveUnder(root, rel).abs), path: rel });

export function stat(session: Session, p: string): Stat {
  const { abs } = resolveIn(session, p);
  let st;
  try { st = fs.statSync(abs); }
  catch { return { exists: false }; }
  if (st.isDirectory()) return { exists: true, dir: true, name: path.basename(abs) };
  return {
    exists: true, dir: false, name: path.basename(abs),
    bytes: st.size, kind: kindOf(abs), mtime: st.mtimeMs,
  };
}

// Electron's nativeImage, when we are inside Electron. Nothing is installed for
// this: Chromium already decodes these formats.
function nativeImage(): typeof import("electron").nativeImage | null {
  try { return (require("electron") as typeof import("electron")).nativeImage; } catch { return null; }
}

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".ico": "image/x-icon", ".svg": "image/svg+xml" };
export const pictureOf = (name: string, buf: Buffer): Preview => {
  const ext = path.extname(name).toLowerCase();
  return { kind: "image", name, bytes: buf.length, full: true, mime: MIME[ext] ?? "image/" + ext.slice(1), data: buf.toString("base64") };
};

// A look, not a copy: the full file is not sent for a preview, but for a
// picture where `whole` asks for one. Over the relay nothing does.
type Look = { width?: number; whole?: boolean };
export function preview(session: Session, p: string, opts: Look = {}): Preview {
  const { abs } = resolveIn(session, p);
  return previewAbs(abs, opts);
}

// The explorer has no session, so it resolves against the group's folder and
// previews the same way everything else does.
export function previewUnder(root: string, rel: string | null | undefined, opts: Look = {}): Preview {
  const { abs } = resolveUnder(root, rel);
  return previewAbs(abs, opts);
}

function previewAbs(abs: string, { width = PREVIEW_PX, whole = false }: Look = {}): Preview {
  const st = fs.statSync(abs);
  const name = path.basename(abs);

  // A folder is worth showing too: you clicked it, and ls is a keystroke away
  // but the point is not having to leave what you were doing.
  if (st.isDirectory()) {
    const all = fs.readdirSync(abs, { withFileTypes: true });
    const entries = all.slice(0, 500).map(d => {
      let size: number | null = null;
      try { if (d.isFile()) size = fs.statSync(path.join(abs, d.name)).size; } catch {}
      return { name: d.name, dir: d.isDirectory(), bytes: size };
    }).sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name));
    return { kind: "dir", name, entries, total: all.length, truncated: all.length > 500 };
  }

  const kind = kindOf(abs);

  if (whole && (kind === "image" || kind === "svg") && st.size <= MAX_PICTURE) return pictureOf(name, fs.readFileSync(abs));

  // SVG is text that draws. Shown through <img>, which renders it without
  // running scripts or fetching anything -- the safe way to display one.
  if (kind === "svg") {
    if (st.size > MAX_TEXT) throw new Error("that SVG is too large to preview");
    return { kind: "image", name, bytes: st.size, full: true, mime: "image/svg+xml",
             data: fs.readFileSync(abs).toString("base64") };
  }

  // Read a head of the file and let the bytes decide what it is.
  if (kind !== "image") {
    const want = Math.min(st.size, MAX_TEXT);
    const fd = fs.openSync(abs, "r");
    const buf = Buffer.alloc(want);
    try { fs.readSync(fd, buf, 0, want, 0); } finally { fs.closeSync(fd); }
    if (looksLikeText(buf)) {
      return { kind: "text", name, bytes: st.size,
               text: buf.toString("utf8"), truncated: st.size > MAX_TEXT };
    }
    return { kind: "hex", name, bytes: st.size, text: hexDump(buf),
             truncated: st.size > 2048 };
  }
  if (st.size > MAX_DECODE) throw new Error("image is too large to preview");

  const ni = nativeImage();
  if (!ni) {
    // Outside Electron (tests, a headless host) send the original if it is
    // small, rather than pretending we downscaled it.
    // Nothing here can downscale, so only send what certainly fits.
    if (st.size * 4 / 3 > MAX_PREVIEW_B64) throw new Error("no image support on that device");
    return { kind: "image", name: path.basename(abs), bytes: st.size,
             full: true, mime: "image/" + path.extname(abs).slice(1),
             data: fs.readFileSync(abs).toString("base64") };
  }

  const img = ni.createFromPath(abs);
  const size = img.getSize();
  if (!size.width) throw new Error("could not read that image");

  // Shrink until it fits the frame. A big screenshot encodes far larger than a
  // photograph of the same pixel size, so the width alone cannot predict this.
  let w = Math.min(width, size.width), small: typeof img, out: Buffer, useJpeg: boolean, b64: number;
  for (let tries = 0; ; tries++) {
    small = w < size.width ? img.resize({ width: w, quality: "good" }) : img;
    // Photographs win on JPEG, screenshots and line art on PNG. Encoding both
    // and keeping the smaller costs a few ms and avoids guessing wrong.
    const jpeg = small.toJPEG(tries ? 74 : 82);
    const png = small.toPNG();
    useJpeg = jpeg.length <= png.length;
    out = useJpeg ? jpeg : png;
    b64 = Math.ceil(out.length / 3) * 4;
    if (b64 <= MAX_PREVIEW_B64) break;
    if (tries >= 3) throw new Error("image is too large to preview");
    w = Math.round(w * 0.7);
  }

  return {
    kind: "image", name: path.basename(abs), bytes: st.size,
    width: size.width, height: size.height,
    previewWidth: small.getSize().width,
    full: small.getSize().width === size.width,
    mime: useJpeg ? "image/jpeg" : "image/png",
    data: out.toString("base64"),
  };
}

// Pasting an image means putting it somewhere the shell can actually open and
// handing back the path AS THAT SHELL SEES IT. Those differ: a sandboxed
// session can only reach the group's folder, and sees it as /work.
export function writeImage(session: Session, buf: Buffer, ext = "png"): { path: string; abs: string; bytes: number } {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const file = `paste-${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const sb = session?.sandbox;

  let dir: string, shown: string;
  if (sb) {
    // Inside the container nothing outside the mount exists, so a temp file on
    // the host would be a path the shell cannot open.
    dir = path.join(real(path.resolve(sb.folder)), ".owlshell");
    shown = path.posix.join("/work", ".owlshell", file);
  } else {
    dir = path.join(os.tmpdir(), "owlshell");
    shown = path.join(dir, file);
  }
  fs.mkdirSync(dir, { recursive: true });
  const abs = path.join(dir, file);
  fs.writeFileSync(abs, buf, { mode: 0o600 });
  return { path: shown, abs, bytes: buf.length };
}

// ---- editing ------------------------------------------------------------
// A preview reads a head of the file and says so. Saving from a head would
// delete everything past it, so editing has its own read: the whole file, or
// a refusal. Nothing here truncates.
function readAbs(abs: string): FileText {
  const st = fs.statSync(abs);
  if (st.isDirectory()) throw new Error("that is a folder");
  if (st.size > MAX_EDIT) {
    throw new Error(`that file is ${Math.round(st.size / 1024)} KB -- too large to edit here`);
  }
  const buf = fs.readFileSync(abs);
  if (!looksLikeText(buf)) throw new Error("that is not a text file");
  return { text: buf.toString("utf8"), bytes: st.size, mtime: st.mtimeMs };
}

// Write beside the file and rename over it, so a crash or a full disk leaves
// the original whole rather than half of it. The mode is carried across: a
// script that was executable still is after a save.
//
// The shell next to this editor works on the same files, so a save that would
// land on top of someone else's is refused and reported instead. mtime is
// compared with a second of slack, which is all some filesystems record.
type Mtime = number | null | undefined;
function writeAbs(abs: string, text: string, mtime: Mtime): Ok<Saved> {
  const st = fs.statSync(abs);
  if (st.isDirectory()) throw new Error("that is a folder");
  if (mtime != null && Math.abs(st.mtimeMs - mtime) > 1000) {
    return { stale: true, mtime: st.mtimeMs };
  }
  const tmp = path.join(path.dirname(abs), `.owlshell-save-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(tmp, text, { mode: st.mode & 0o777 });
    fs.renameSync(tmp, abs);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* never written, or already gone */ }
    throw err;
  }
  const now = fs.statSync(abs);
  return { ok: true, bytes: now.size, mtime: now.mtimeMs };
}

export const readText = (session: Session, p: string): FileText => readAbs(resolveIn(session, p).abs);
export const readTextUnder = (root: string, rel: string): FileText => readAbs(resolveUnder(root, rel).abs);
export const writeText = (session: Session, p: string, text: string, mtime?: Mtime): Ok<Saved> =>
  writeAbs(resolveIn(session, p).abs, text, mtime);
export const writeTextUnder = (root: string, rel: string, text: string, mtime?: Mtime): Ok<Saved> =>
  writeAbs(resolveUnder(root, rel).abs, text, mtime);

// ---- changing what is in a folder ---------------------------------------
// The first things here that are not about one file's contents. Three rules
// hold for all of them: a name that is taken is refused rather than replaced,
// nothing recurses, and the group's folder is still the fence -- resolveUnder
// resolves symlinks before it decides, and it copes with a name that does not
// exist yet by resolving the parent.

const taken = (name: string) => new Error(`There is already something called "${name}" here.`);

// Like resolveUnder, but the last part of the path is left as written. A
// symlink is a thing in this folder as well as a way to another, and removing
// or renaming one touches only the folder it sits in -- following it first
// would mean a link pointing outside could never be tidied away. Everything
// above it is still resolved, so no link in the middle can lead out.
function resolveNameUnder(root: string, rel: string | null | undefined): Place {
  const name = path.basename(String(rel ?? ""));
  if (!name || name === "." || name === "..") return resolveUnder(root, rel);
  const { abs: dir, root: realRoot } = resolveUnder(root, path.dirname(String(rel)));
  return { abs: path.join(dir, name), root: realRoot };
}

export function nameOf(value: unknown): string {
  const name = String(value ?? "").trim();
  // A separator would put it somewhere else, which is a move and not a name.
  if (!name || /[/\\]/.test(name) || name === "." || name === "..") {
    throw new Error("That is not a name a file can have.");
  }
  if (Buffer.byteLength(name) > 255) throw new Error("That name is too long.");
  return name;
}

export function createUnder(root: string, rel: string | null | undefined, name: unknown): Ok<Named> {
  const clean = nameOf(name);
  const { abs } = resolveUnder(root, path.posix.join(rel || "", clean));
  // "wx" is the whole of the guarantee: asking and creating are one step, so
  // nothing can appear in between.
  try { fs.closeSync(fs.openSync(abs, "wx")); }
  catch (e) { throw codeOf(e) === "EEXIST" ? taken(clean) : e; }
  return { ok: true, name: clean };
}

// ---- a whole folder, to be carried somewhere else ------------------------
// What is under a folder, as paths relative to it, in the order it should be
// made: folders before what goes in them. Counted before anything is sent, so
// the size can be said first, and walked once so that what was counted and
// what is sent cannot disagree. See docs/ssh.md section 7a.
//
// Not `.git`, for the reason list() gives: git's own storage is not content,
// and a copy that disagrees with the pane it was started from is the surprise.
// Not symbolic links, which are counted instead: following one leads out of
// the folder, or around in a circle. Nor anything that is neither a file nor a
// folder, which there is no way to send.
export function walkTree(abs: string): Tree {
  const out: Tree = { dirs: [], files: [], bytes: 0, links: 0, odd: 0, git: false };
  const go = (at: string, under: string) => {
    const here = fs.readdirSync(at, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const d of here) {
      const rel = under ? `${under}/${d.name}` : d.name;
      // Asked before isDirectory(), which follows a link to a folder.
      if (d.isSymbolicLink()) { out.links++; continue; }
      if (d.isDirectory()) {
        if (d.name === ".git") { out.git = true; continue; }
        out.dirs.push(rel);
        go(path.join(at, d.name), rel);
        continue;
      }
      if (!d.isFile()) { out.odd++; continue; }
      // It can go between the listing and the stat; one that cannot be read
      // is not one to send.
      let bytes;
      try { bytes = fs.statSync(path.join(at, d.name)).size; } catch { out.odd++; continue; }
      out.files.push({ rel, bytes });
      out.bytes += bytes;
    }
  };
  go(abs, "");
  return out;
}

// The same, for a folder of a group, counted rather than listed: the window
// says how much is about to go, and has no use for every name.
export function measureUnder(root: string, rel: string | null | undefined): Measure {
  const { abs } = resolveUnder(root, rel);
  if (!fs.statSync(abs).isDirectory()) throw new Error("that is not a folder");
  const t = walkTree(abs);
  return { name: path.basename(abs), files: t.files.length, dirs: t.dirs.length,
           bytes: t.bytes, links: t.links, odd: t.odd, git: t.git };
}

// Where a file carried in from somewhere else goes: inside the folder, under
// a name of its own that is cleaned up the same way a typed one is. It is not
// made here -- whoever writes it opens it exclusively, which is the only
// thing that really refuses a name already in use.
export const placeUnder = (root: string, rel: string | null | undefined, name: unknown): string =>
  resolveUnder(root, path.posix.join(rel || "", nameOf(name))).abs;

// A name nothing in `folder` has yet, as a browser picks one for a download:
// "a.txt", then "a (1).txt". Whoever writes it still opens it exclusively.
export function freeIn(folder: string, name: unknown): string {
  const clean = nameOf(name), { name: stem, ext } = path.parse(clean);
  for (let n = 0; ; n++) {
    const at = path.join(folder, n ? `${stem} (${n})${ext}` : clean);
    // lstat, so that a link to nothing counts as a name in use, which it is.
    if (!fs.lstatSync(at, { throwIfNoEntry: false })) return at;
  }
}

export function renameUnder(root: string, rel: string | null | undefined, name: unknown): Ok<Named> {
  const clean = nameOf(name);
  const { abs, root: realRoot } = resolveNameUnder(root, rel);
  if (abs === realRoot) throw new Error("That is the folder itself.");
  const { abs: to } = resolveNameUnder(root, path.posix.join(path.dirname(String(rel ?? "")), clean));
  if (to === abs) return { ok: true, name: clean };
  // Unlike the exclusive create above, this cannot be one step: rename
  // replaces without asking and POSIX offers nothing that refuses. The gap
  // between looking and moving is tiny and local, and the alternative -- link
  // then unlink -- does not work for a folder. Over SFTP there is no gap, the
  // protocol's own rename having always refused a name in use.
  if (fs.existsSync(to)) throw taken(clean);
  fs.renameSync(abs, to);
  return { ok: true, name: clean };
}

export function removeUnder(root: string, rel: string | null | undefined): { ok: true } {
  const { abs, root: realRoot } = resolveNameUnder(root, rel);
  if (abs === realRoot) throw new Error("That is the folder itself.");
  // lstat, so a link is the thing removed rather than what it points at.
  const st = fs.lstatSync(abs);
  if (st.isDirectory()) {
    const left = fs.readdirSync(abs).length;
    if (left) {
      throw new Error(`"${path.basename(abs)}" still has ${left} item${left === 1 ? "" : "s"} in it.\n\n` +
                      "Empty it first: nothing here deletes a folder and what is under it in one go.");
    }
    fs.rmdirSync(abs);
  } else {
    fs.unlinkSync(abs);
  }
  return { ok: true };
}
