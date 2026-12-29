// Files on a server, over SFTP. See docs/ssh.md section 7.
//
// The terminal tab is the system's own ssh. This is a second connection to the
// same machine, made by sshclient.ts, whose rules keep the answer to "can
// OwlShell read this server's files" narrower than the tab's, never wider.
import fs from "node:fs";
import path, { posix } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Readable, Writable } from "node:stream";
import type { Client as Connection, FileEntryWithStats, SFTPWrapper, Stats } from "ssh2";
import { codeOf, messageOf, STOPPED } from "./errors.ts";
import type { Entry, FileText, Listing, Named, Ok, Preview, Saved, Stat } from "./types/ipc.ts";
import { signIn, type SignIn } from "./sshclient.ts";
import { kindOf, looksLikeText, nameOf, pictureOf, walkTree, MAX_EDIT, MAX_PICTURE } from "./files.ts";

export const IDLE = 5 * 60 * 1000;      // a connection nobody is using is dropped
const MAX_ENTRIES = 500;
const MAX_LINKS = 100;           // following every link in a huge folder is a round trip each

const say = {
  taken: (name: string) => `There is already something called "${name}" there.\n\n` +
    "Rename it, or rename yours, and upload again.",
  // One at a time a folder goes nowhere: up it goes through the menu on the
  // folder itself, which counts it first, and down it does not go at all.
  folderUp: "A folder is not uploaded one at a time. Right-click it, with this computer's files beside the server's.",
  folderDown: "Folders are not downloaded, only files.",
  notMade: (name: string, why: string) => `"${name}" could not be made there: ${why}`,
  notFolder: "That is not a folder.",
  stoppedAt: (rel: string, why: string) =>
    `${why}\n\nIt stopped at "${rel}". What had gone up before that is there, ` +
    "and is not taken back: there is no undoing a write to a server.",
  // One line, since it is something you did and not something that went wrong.
  haltedAt: (rel: string) => `stopped at "${rel}". What had gone up before that is there, and is not taken back.`,
  there: (name: string) => `There is already something called "${name}" there.`,
  stopped: "stopped",
};

// SFTP answers in numbers. 2 is "no such file", 3 is "permission denied";
// anything else keeps whatever the server said.
export function plain(err: unknown): Error {
  const code = codeOf(err);
  if (code === 2) return new Error("that is not there any more");
  if (code === 3) return new Error("the server would not let you read that");
  return err instanceof Error ? err : new Error(String(err));
}

// One request, and its answer.
type Back<T> = (err?: Error | null, out?: T) => void;
const call = <T = void>(ask: (back: Back<T>) => void): Promise<T> =>
  new Promise((ok, no) => ask((err, out) => (err ? no(plain(err)) : ok(out as T))));
const statOf = (sftp: SFTPWrapper, at: string) => call<Stats>(back => sftp.stat(at, back));

interface Live {
  id: string;
  client: Connection;
  sftp: SFTPWrapper;
  home: string;
  busy: number;                    // requests under way
  timer?: NodeJS.Timeout;
  posixRename?: boolean;           // false once the server turned out not to have it
  opening?: undefined;
}
type Opening = { opening: Promise<Live> };
type Progress = (p: { job: number; done: number; total: number }) => void;
type Carried = { ok: true; bytes: number };

// Plain SFTP rename refuses to replace a file that is already there, so a save
// would have to delete first -- and lose the file if the rename then failed.
// OpenSSH's own rename replaces in one step.
//
// The care here is in telling two failures apart. ssh2 throws before sending
// anything when the server never offered the extension: that, and only that,
// is worth trying another way for. A server that has the extension and then
// refuses has told us something real, and deleting the target after it said no
// would destroy the file we were asked to save.
export async function replace(live: { sftp: Pick<SFTPWrapper, "ext_openssh_rename" | "unlink" | "rename">; posixRename?: boolean }, from: string, to: string): Promise<void> {
  if (live.posixRename !== false) {
    const { promise: answered, resolve: ok, reject: no } = Promise.withResolvers<void>();
    let sent = false;
    try {
      // Called out here, not inside the executor above, so that a synchronous
      // throw stays synchronous instead of becoming a rejection like any other.
      live.sftp.ext_openssh_rename(from, to, err => (err ? no(plain(err)) : ok()));
      sent = true;
      return await answered;
    } catch (err) {
      if (sent) throw err;
      live.posixRename = false;              // ask once per connection, not once per save
    }
  }
  // Without it there is a moment when nothing is at the name. Small, and the
  // alternative is refusing to save at all.
  await call(back => live.sftp.unlink(to, back)).catch(() => { /* may not be there */ });
  return call(back => live.sftp.rename(from, to, back));
}

interface Options {
  signIn: (id: string) => Promise<SignIn>;     // all it takes, looked up by whoever may
  idle?: number;
  onClosed?: () => void;                       // a connection ended, by itself or not
}

// For each connection there is a process that runs this: see sftphost.ts.
const haltedAt = (rel: string) => Object.assign(new Error(say.haltedAt(rel)), { code: STOPPED });

export class Sftp {
  signIn: Options["signIn"];
  idle: number;
  onClosed: () => void;
  live = new Map<string, Live | Opening>();
  jobs = new Map<number, () => void>();

  constructor({ signIn, idle = IDLE, onClosed = () => {} }: Options) {
    this.signIn = signIn;
    this.idle = idle;
    this.onClosed = onClosed;
  }

  // ---- the connection ----------------------------------------------------

  async #open(id: string): Promise<Live> {
    const client = await signIn(await this.signIn(id));
    try {
      const sftp = await call<SFTPWrapper>(back => client.sftp(back));
      const home = await call<string>(back => sftp.realpath(".", back));
      const entry: Live = { id, client, sftp, home, busy: 0 };
      client.once("close", () => { if (this.live.get(id) === entry) { this.live.delete(id); this.onClosed(); } });
      this.live.set(id, entry);
      return entry;
    } catch (err) { client.end(); throw err; }
  }

  // One connection per server, opened when first wanted. Two calls racing to
  // open it must not make two.
  #live(id: string): Promise<Live> {
    const have = this.live.get(id);
    if (have) return have.opening || Promise.resolve(have);
    const opening = this.#open(id).catch(err => { this.live.delete(id); throw err; });
    this.live.set(id, { opening });
    return opening;
  }

  async #use<T>(id: string, fn: (live: Live) => Promise<T>): Promise<T> {
    const live = await this.#live(id);
    clearTimeout(live.timer);
    live.busy++;
    try {
      return await fn(live);
    } catch (err) {
      // A connection that has gone must not sit in the pool poisoning the
      // next call; the one after this opens a fresh one.
      if (/closed|ECONNRESET|not connected|No response/i.test(messageOf(err))) this.close(id);
      throw err;
    } finally {
      live.busy--;
      const still = this.live.get(id);
      // Counted, not just cleared and reset: a listing finishing beside a long
      // upload would otherwise start the idle clock on the upload, and five
      // minutes later close the connection out from under it.
      if (still === live && live.busy === 0) {
        live.timer = setTimeout(() => this.close(id), this.idle).unref?.();
      }
    }
  }

  close(id: string): void {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    if (live.opening) return;
    clearTimeout(live.timer);
    try { live.client.end(); } catch { /* already gone */ }
    this.onClosed();
  }
  closeAll(): void { for (const id of [...this.live.keys()]) this.close(id); }

  // ---- paths -------------------------------------------------------------
  // There is no fence here, unlike a local group: the account you signed in as
  // is the fence, and the shell in the tab beside this can reach exactly the
  // same files. A relative path is read from the home folder, as it would be
  // at that shell's prompt.
  #at(live: Live, p: unknown): string {
    const raw = String(p ?? "").trim();
    if (raw === "~") return live.home;
    const rel = raw.startsWith("~/") ? raw.slice(2) : raw;
    return posix.normalize(rel === raw && raw.startsWith("/") ? raw : posix.join(live.home, rel || "."));
  }

  // ---- what the renderer asks for ---------------------------------------

  async list(id: string, dir: string): Promise<Listing> {
    return this.#use(id, async live => {
      const at = this.#at(live, dir);
      const raw = await call<FileEntryWithStats[]>(back => live.sftp.readdir(at, back));

      const rows = raw
        .filter(e => !(e.filename === ".git" && e.attrs.isDirectory()))
        .map((e): Entry => ({
          name: e.filename,
          hidden: e.filename.startsWith("."),
          kind: "other",                     // told below, once links were followed
          dir: e.attrs.isDirectory(),
          link: e.attrs.isSymbolicLink(),
          bytes: e.attrs.isDirectory() ? null : e.attrs.size,
          mtime: (e.attrs.mtime || 0) * 1000,
        }));

      // readdir does not follow links, so a link to a folder would sort and
      // behave as a file. Worth a round trip each, for a bounded few.
      const links = rows.filter(r => r.link).slice(0, MAX_LINKS);
      await Promise.all(links.map(async r => {
        try {
          const st = await statOf(live.sftp, posix.join(at, r.name));
          r.dir = st.isDirectory();
          if (r.dir) r.bytes = null;
        } catch { /* a link to nowhere is still a link */ }
      }));

      for (const r of rows) r.kind = r.dir ? "dir" : kindOf(r.name);
      rows.sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name));

      return { root: live.home, path: at, atRoot: at === "/",
               entries: rows.slice(0, MAX_ENTRIES), total: rows.length };
    });
  }

  async read(id: string, p: string): Promise<FileText> {
    return this.#use(id, async live => {
      const at = this.#at(live, p);
      const st = await statOf(live.sftp, at);
      if (st.isDirectory()) throw new Error("that is a folder");
      if (st.size > MAX_EDIT) {
        throw new Error(`that file is ${Math.round(st.size / 1024)} KB -- too large to edit here`);
      }
      const buf = await call<Buffer>(back => live.sftp.readFile(at, back));
      if (!looksLikeText(buf)) throw new Error("that is not a text file");
      return { text: buf.toString("utf8"), bytes: st.size, mtime: (st.mtime || 0) * 1000, path: at };
    });
  }

  // To look at rather than to edit: a picture as it is, which the window draws,
  // and anything else as read() has it.
  async preview(id: string, p: string): Promise<Preview> {
    const name = posix.basename(p), kind = kindOf(name);
    if (kind !== "image" && kind !== "svg") {
      const { text, bytes } = await this.read(id, p);
      return { kind: "text", name, text, bytes, truncated: false };
    }
    return this.#use(id, async live => {
      const at = this.#at(live, p);
      const st = await statOf(live.sftp, at);
      if (st.isDirectory()) throw new Error("that is a folder");
      if (st.size > MAX_PICTURE) {
        throw new Error(`that picture is ${Math.round(st.size / 1024 / 1024)} MB -- too large to show here. Download it instead.`);
      }
      return pictureOf(name, await call<Buffer>(back => live.sftp.readFile(at, back)));
    });
  }

  async write(id: string, p: string, text: string, mtime?: number | null): Promise<Ok<Saved>> {
    return this.#use(id, async (live): Promise<Ok<Saved>> => {
      const at = this.#at(live, p);
      const st = await statOf(live.sftp, at);
      if (st.isDirectory()) throw new Error("that is a folder");
      // Someone else -- quite possibly the shell in the tab beside this -- may
      // have written since it was opened. Compared exactly, not within a
      // second as the local copy does: both numbers come from this one
      // server's stat, so there is no clock of ours to differ from, and SFTP
      // counts in whole seconds, which a second's slack would swallow whole.
      //
      // What it cannot catch is two writes inside one second, there being
      // nothing finer to compare.
      if (mtime != null && (st.mtime || 0) * 1000 !== mtime) {
        return { stale: true, mtime: (st.mtime || 0) * 1000 };
      }
      const tmp = posix.join(posix.dirname(at), `.owlshell-save-${process.pid}-${Date.now()}`);
      try {
        await call(back => live.sftp.writeFile(tmp, text, { mode: st.mode & 0o777, encoding: "utf8" }, back));
        await replace(live, tmp, at);
      } catch (err) {
        await call(back => live.sftp.unlink(tmp, back)).catch(() => { /* never written */ });
        throw err;
      }
      const now = await statOf(live.sftp, at);
      return { ok: true, bytes: now.size, mtime: (now.mtime || 0) * 1000 };
    });
  }

  // ---- whole files, in and out ------------------------------------------
  // Apart from read and write above, which belong to the editor and are
  // therefore capped and text-only. A transfer has no business looking at what
  // is inside, or at how big it is.

  // Counting bytes as they go past, rather than listening for "data" on the
  // source: that would start it flowing before the far end was ready.
  #counted(job: number, total: number, onProgress?: Progress): Transform {
    let done = 0, last = 0;
    return new Transform({
      transform(chunk: Buffer, _enc, next) {
        done += chunk.length;
        const now = Date.now();
        // Often enough to look live, seldom enough not to flood the renderer.
        if (now - last >= 120 || done === total) { last = now; onProgress?.({ job, done, total }); }
        next(null, chunk);
      },
    });
  }

  async #carry(job: number, { total, from, to, onProgress }:
    { total: number; from: Readable; to: Writable; onProgress?: Progress }): Promise<Carried> {
    const count = this.#counted(job, total, onProgress);
    // Destroying the source unwinds the whole pipeline, far end included.
    let stopped = false;
    this.jobs.set(job, () => { stopped = true; from.destroy(new Error(say.stopped)); });
    try {
      await pipeline(from, count, to);
      return { ok: true, bytes: total };
    } catch (err) {
      // Closing the file can fail after that, and its error would come instead.
      throw stopped ? new Error(say.stopped) : err;
    } finally {
      this.jobs.delete(job);
    }
  }

  // The local end is chosen by a save dialog, which asks about replacing
  // anything already there, so this does not ask again. `fresh` is for the
  // other way in -- a drop, which chose a folder and no name and so has
  // asked nobody about anything -- and refuses a name already in use.
  async download(job: number, id: string, remote: string, into: string, onProgress?: Progress, fresh = false): Promise<Carried> {
    return this.#use(id, async live => {
      const at = this.#at(live, remote);
      const st = await statOf(live.sftp, at);
      if (st.isDirectory()) throw new Error(say.folderDown);
      // Opened exclusively, so the filesystem and not a check here is what
      // refuses: between asking and opening there is room for a file to
      // appear. `open` fires only when this stream made the file.
      let made = false;
      const to = fs.createWriteStream(into, fresh ? { flags: "wx" } : {});
      to.once("open", () => { made = fresh; });
      try {
        return await this.#carry(job, { total: st.size, onProgress, from: live.sftp.createReadStream(at), to });
      } catch (err) {
        if (codeOf(err) === "EEXIST") throw new Error(say.there(posix.basename(at)));
        // Half a file this made is its own to clear up. One that was already
        // there was never opened, so there is none of anyone else's to lose.
        if (made) { try { fs.unlinkSync(into); } catch { /* never written, or gone */ } }
        throw err;
      }
    });
  }

  async upload(job: number, id: string, local: string, dir: string, onProgress?: Progress): Promise<Carried> {
    const st = fs.statSync(local);
    if (st.isDirectory()) throw new Error(say.folderUp);
    const name = local.split(/[/\\]/).pop() ?? "";

    return this.#use(id, async live => {
      const at = posix.join(this.#at(live, dir), name);
      // Asked first for the sake of saying something useful, and opened
      // exclusively anyway so that the server, not this check, is what
      // actually refuses: between the two there is room for the file to
      // appear.
      try {
        await statOf(live.sftp, at);
        throw new Error(say.taken(name));
      } catch (err) {
        if (messageOf(err) === say.taken(name)) throw err;   // it was there
      }
      const to = live.sftp.createWriteStream(at, { flags: "wx", mode: st.mode & 0o777 });
      try {
        return await this.#carry(job, {
          total: st.size, onProgress,
          from: fs.createReadStream(local),
          to,
        });
      } catch (err) {
        // The exclusive open is what guarantees it, so its refusal has to
        // read as the same thing the check above would have said.
        throw /\bfailure\b/i.test(messageOf(err)) ? new Error(say.taken(name)) : err;
      }
    });
  }

  // A whole folder, in one job. Everything in it goes under a folder of the
  // same name, which must not be there already: refusing before anything is
  // written is what keeps the bargain a single file keeps with "wx", without
  // inventing what merging two trees would mean. See docs/ssh.md section 7a.
  //
  // One walk, taken before anything is sent, is both what is counted and what
  // goes, so the two cannot disagree.
  async uploadTree(job: number, id: string, local: string, dir: string, onProgress?: Progress): Promise<Carried> {
    if (!fs.statSync(local).isDirectory()) throw new Error(say.notFolder);
    const name = path.basename(local);
    const tree = walkTree(local);

    return this.#use(id, async live => {
      const top = posix.join(this.#at(live, dir), name);
      // Asked first for the sake of saying something useful. mkdir is what
      // really refuses, below, so a folder appearing in between is caught.
      try {
        await statOf(live.sftp, top);
        throw new Error(say.taken(name));
      } catch (err) {
        if (messageOf(err) === say.taken(name)) throw err;
      }

      let sent = 0, last = 0, stopped = false;
      let cut: (() => void) | null = null;          // stops the file in flight
      this.jobs.set(job, () => { stopped = true; cut?.(); });
      const halt = (rel: string) => { if (stopped) throw rel ? haltedAt(rel) : new Error(say.stopped); };
      const tell = (done: number, force = false) => {
        const now = Date.now();
        if (force || now - last >= 120) { last = now; onProgress?.({ job, done, total: tree.bytes }); }
      };

      try {
        tell(0, true);
        for (const rel of ["", ...tree.dirs]) {
          halt(rel);
          const at = rel ? posix.join(top, rel) : top;
          try { await call(back => live.sftp.mkdir(at, back)); }
          catch (err) {
            if (!rel) {
              // It appeared in between, or it cannot be made at all. A server
              // may say no more than "Failure" to either, so look.
              const there = await statOf(live.sftp, top).then(() => true, () => false);
              throw new Error(there ? say.taken(name) : say.notMade(name, messageOf(err)));
            }
            throw new Error(say.stoppedAt(rel, messageOf(err)));
          }
        }
        for (const f of tree.files) {
          halt(f.rel);
          const from = fs.createReadStream(path.join(local, ...f.rel.split("/")));
          cut = () => from.destroy(new Error(say.stopped));
          const at = posix.join(top, f.rel);
          const was = sent;
          const count = new Transform({
            transform(chunk: Buffer, _enc, next) { sent += chunk.length; tell(sent); next(null, chunk); },
          });
          try {
            // As a single file does, so that a script can still be run there.
            const mode = fs.statSync(path.join(local, ...f.rel.split("/"))).mode & 0o777;
            await pipeline(from, count, live.sftp.createWriteStream(at, { flags: "wx", mode }));
          } catch (err) {
            if (stopped) throw haltedAt(f.rel);
            throw new Error(say.stoppedAt(f.rel, messageOf(err)));
          } finally { cut = null; }
          sent = was + f.bytes;             // the count is the file's, not the stream's
          tell(sent, true);
        }
        return { ok: true, bytes: tree.bytes };
      } finally {
        this.jobs.delete(job);
      }
    });
  }

  // Whoever started it may stop it. A job that has already finished is not an
  // error: the click and the last byte can cross.
  cancel(job: number): { ok: true; stopped: boolean } {
    const stop = this.jobs.get(job);
    if (stop) stop();
    return { ok: true, stopped: !!stop };
  }

  // ---- changing what is in a folder -------------------------------------
  // The same three rules as the local side: a name in use is refused, nothing
  // recurses, and the account you signed in as is the fence. Here the first of
  // those is the protocol's own doing -- SFTP create and rename both refuse a
  // name already in use, so there is no gap between asking and acting.

  async create(id: string, dir: string, name: string): Promise<Ok<Named>> {
    const clean = nameOf(name);
    return this.#use(id, async (live): Promise<Ok<Named>> => {
      const at = posix.join(this.#at(live, dir), clean);
      try {
        const h = await call<Buffer>(back => live.sftp.open(at, "wx", back));
        await call(back => live.sftp.close(h, back));
      } catch (err) {
        throw /\bfailure\b/i.test(messageOf(err)) ? new Error(say.there(clean)) : err;
      }
      return { ok: true, name: clean };
    });
  }

  async rename(id: string, p: string, name: string): Promise<Ok<Named>> {
    const clean = nameOf(name);
    return this.#use(id, async (live): Promise<Ok<Named>> => {
      const at = this.#at(live, p);
      if (at === "/") throw new Error("That is the folder itself.");
      const to = posix.join(posix.dirname(at), clean);
      if (to === at) return { ok: true, name: clean };
      try {
        await call(back => live.sftp.rename(at, to, back));
      } catch (err) {
        throw /\bfailure\b/i.test(messageOf(err)) ? new Error(say.there(clean)) : err;
      }
      return { ok: true, name: clean };
    });
  }

  async remove(id: string, p: string): Promise<{ ok: true }> {
    return this.#use(id, async (live): Promise<{ ok: true }> => {
      const at = this.#at(live, p);
      if (at === "/") throw new Error("That is the folder itself.");
      // lstat, so a link is what goes rather than what it points at.
      const st = await call<Stats>(back => live.sftp.lstat(at, back));
      if (!st.isDirectory()) {
        await call(back => live.sftp.unlink(at, back));
        return { ok: true };
      }
      const left = (await call<FileEntryWithStats[]>(back => live.sftp.readdir(at, back))).length;
      if (left) {
        throw new Error(`"${posix.basename(at)}" still has ${left} item${left === 1 ? "" : "s"} in it.\n\n` +
                        "Empty it first: nothing here deletes a folder and what is under it in one go.");
      }
      await call(back => live.sftp.rmdir(at, back));
      return { ok: true };
    });
  }

  async stat(id: string, p: string): Promise<Stat> {
    return this.#use(id, async (live): Promise<Stat> => {
      const at = this.#at(live, p);
      try {
        const st = await statOf(live.sftp, at);
        const same = { path: at, bytes: st.size, mtime: (st.mtime || 0) * 1000, name: posix.basename(at) };
        return st.isDirectory() ? { exists: true, dir: true, kind: "dir", ...same }
          : { exists: true, dir: false, kind: kindOf(at), ...same };
      } catch { return { exists: false }; }
    });
  }
}
