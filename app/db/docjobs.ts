// The main process's side of files with documents: it knows which file was chosen,
// writes the one that is made, and asks the process of the connection for one part
// after another. See docfiles.ts, which does the rest.
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { DocExportAnswer, DocExportPlan, DocExportWish, DocImportAnswer, DocImportPlan, DocImportStep, DocImportWish, DocOutline } from "../types/db.ts";
import { begun, remove, unfinished } from "./export.ts";
import type { DocAsk } from "./link.ts";
import { GONE, Refusal } from "./process.ts";

export type AskDocs = <T>(a: DocAsk) => Promise<T>;
const STOPPED = "Stopped.";
interface Job { stopped: boolean; ask: AskDocs }

export class DocExporter {
  plans = new Map<string, { id: number; ask: AskDocs; wish: DocExportWish; shown: DocExportPlan }>();
  jobs = new Map<string, Job>();
  made = 0;
  async plan(job: string, ask: AskDocs, wish: DocExportWish): Promise<DocExportPlan> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const id = ++this.made, { what, as } = wish, name = "steps" in what ? what.steps.collection : what.query.collection;
    this.plans.delete(job);
    const shown: DocExportPlan = { ...await ask<DocOutline>({ what: "outline", tab: job, from: what, as }), id, name: `${name.replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^\.+/, "") || "documents"}.${as.format === "csv" ? (as.separator === "\t" ? "tsv" : "csv") : as.lines ? "jsonl" : "json"}${wish.gzip ? ".gz" : ""}` };
    if (as.format === "csv" && (shown.none || (as.fields && !as.fields.length))) shown.no = shown.none ? "There are no documents, so there are no columns either." : "Choose at least one column.";
    this.plans.set(job, { id, ask, wish, shown });
    return shown;
  }
  suggested(job: string, id: number): string { const p = this.plans.get(job); if (!p || p.id !== id || p.shown.no) throw new Error("That is not what was shown. Look at it again."); return p.shown.name; }
  async run(job: string, id: number, target: string, tell: (docs: number) => void): Promise<DocExportAnswer> {
    this.suggested(job, id);
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const { ask, wish } = this.plans.get(job)!, me: Job = { stopped: false, ask }, part = `${target}.${process.pid}-${id}.part`;
    let docs = 0, say: string[] = [];
    this.jobs.set(job, me);
    type More = { text: string; docs: number; over: boolean; say: string[] };
    async function* text(): AsyncGenerator<string> {
      const more = async (): Promise<More> => { if (me.stopped) throw new Error(STOPPED); return ask<More>({ what: "more", tab: job }); };
      await ask({ what: "give", tab: job, from: wish.what, as: wish.as });
      // The next part is read while this one is written.
      for (let next = more(); ;) {
        const m = await next;
        if (!m.over) { next = more(); next.catch(() => {}); }          // heard when it is waited for
        if (m.text) yield m.text;
        tell(docs = m.docs);
        if (m.over) { ({ say } = m); return; }
      }
    }
    try {
      begun(part);
      const to = fs.createWriteStream(part, { flags: "wx", flush: true }), source = Readable.from(text());
      await (wish.gzip ? pipeline(source, createGzip(), to) : pipeline(source, to));
      if (me.stopped) throw new Error(STOPPED);
      const bytes = fs.statSync(part).size;
      fs.renameSync(part, target);
      unfinished.delete(part);
      this.plans.delete(job);
      return { done: { path: target, bytes, docs, say } };
    } catch (err) {
      remove(part);
      if (me.stopped) return { failed: { error: STOPPED } };
      const code = err instanceof Error && "code" in err ? err.code : "";
      return { failed: err instanceof Refusal ? err.said : code === "ENOSPC" ? { error: "The disk is full." } : code === "EACCES" || code === "EROFS" || code === "EPERM" ? { error: "You may not write there.", detail: target } : { error: err instanceof Error ? err.message : String(err) } };
    } finally {
      this.jobs.delete(job);
      ask({ what: "leave", tab: job }).catch(() => { /* gone with the connection */ });
    }
  }
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.stopped) return;
    j.stopped = true;
    j.ask({ what: "stop", tab: job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void {
    const p = this.plans.get(job);
    if (this.jobs.has(job) || !p) return;
    this.plans.delete(job);
    p.ask({ what: "leave", tab: job }).catch(() => { /* gone with the connection */ });
  }
}

export class DocImporter {
  files = new Map<string, { path: string; ask: AskDocs }>();
  jobs = new Map<string, Job>();
  // `file` was chosen in a dialog of this side, never named by the window.
  async choose(job: string, file: string, ask: AskDocs): Promise<{ file: string; bytes: number }> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    this.files.delete(job);
    const { size } = await fs.promises.stat(file);
    await ask({ what: "fileOpen", tab: job, file });
    this.files.set(job, { path: file, ask });
    return { file: path.basename(file), bytes: size };
  }
  async plan(job: string, ask: AskDocs, wish: DocImportWish): Promise<DocImportPlan> {
    const f = this.files.get(job);
    if (!f) throw new Error("Choose a file first.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const look = () => ask<DocImportPlan>({ what: "fileLook", tab: job, wish });
    try { return await look(); }
    catch (err) {
      // It connected again since, and that is another process.
      if (!(err instanceof Refusal) || err.said.error !== "Choose a file first.") throw err;
      await ask({ what: "fileOpen", tab: job, file: f.path });
      return look();
    }
  }
  async run(job: string, id: number, ask: AskDocs, tell: (s: DocImportStep) => void): Promise<DocImportAnswer> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const me: Job = { stopped: false, ask };
    let sure = 0;
    this.jobs.set(job, me);
    try {
      for (;;) {
        const s = me.stopped ? await ask<DocImportStep | null>({ what: "fileEnd", tab: job }) : await ask<DocImportStep>({ what: "fileStep", tab: job, id });
        if (!s) return { failed: { error: STOPPED }, left: sure };
        sure = s.added + s.replaced;
        if (s.over) return s.over;
        tell(s);
      }
    } catch (err) {
      if (err instanceof Refusal && err.said.error === GONE.error) return { unsure: GONE.error, left: sure };
      throw err;
    } finally { this.jobs.delete(job); }
  }
  // What is on its way is waited for: then it is known how many are in.
  stop(job: string): void { const j = this.jobs.get(job); if (j) j.stopped = true; }
  forget(job: string): void {
    const f = this.files.get(job);
    if (this.jobs.has(job) || !f) return;
    this.files.delete(job);
    f.ask({ what: "leave", tab: job }).catch(() => { /* gone with the connection */ });
  }
}
