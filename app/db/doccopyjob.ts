// The main process's side of copying collections. It goes between the processes of both
// connections, so the two servers never have to reach each other. See doccopy.ts.
import type { DocCopyAnswer, DocCopyPlan, DocCopyStep, DocCopyWish, DocShape } from "../types/db.ts";
import type { MoreAnswer, PutAnswer } from "./doccopy.ts";
import type { AskDocs } from "./docjobs.ts";
import type { DocAsk, Said } from "./link.ts";
import { Refusal } from "./process.ts";

// `fresh`: a database that is made with its first collection.
export interface DocSide { ask: AskDocs; readOnly: boolean; fresh?: { no(): Promise<string | undefined>; keep(): void; drop(): void } }
interface Plan { id: number; from: DocSide; to: DocSide; wish: DocCopyWish; shown: DocCopyPlan }
interface Job { stopped: boolean; to: DocSide }
class Failed extends Error { said: Said; constructor(said: Said) { super(said.error); this.said = said; } }
const STOPPED = "Stopped.", num = (n: number): string => n.toLocaleString("en");

export class DocCopier {
  plans = new Map<string, Plan>();
  jobs = new Map<string, Job>();
  turn = 0;
  async plan(job: string, from: DocSide, to: DocSide, wish: DocCopyWish): Promise<DocCopyPlan> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const mine = ++this.turn, no = (text: string): DocCopyPlan => ({ id: 0, items: [], commands: "", say: [], check: false, old: null, no: text });
    this.plans.delete(job);
    if (to.readOnly) return no("That group is read-only.");
    const wrong = await to.fresh?.no();
    if (wrong) return no(wrong);
    if (!wish.items.length) return no("Choose at least one collection.");
    const shapes = await from.ask<DocShape[]>({ what: "copyShapes", names: wish.items.map(i => i.from) });
    const shown = await to.ask<DocCopyPlan>({ what: "copyPlan", tab: job, wish, shapes });
    if (mine === this.turn && !this.jobs.has(job)) this.plans.set(job, { id: shown.id, from, to, wish, shown });
    return shown;
  }

  async run(job: string, id: number, tell: (s: DocCopyStep) => void): Promise<DocCopyAnswer> {
    const p = this.plans.get(job);
    if (!p || p.id !== id || p.shown.no) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const { from, to, wish, shown } = p, me: Job = { stopped: false, to }, tab = job;
    this.jobs.set(job, me);
    this.plans.delete(job);
    const go = <T>(s: DocSide, a: DocAsk): Promise<T> => { if (me.stopped) throw new Error(STOPPED); return s.ask<T>(a); };
    const work = shown.items.map((item, nth) => ({ item, nth, docs: 0 })).filter(w => w.item.as !== "skip"), begun: string[] = [];
    let added = 0, replaced = 0, skipped = 0, cut = false;
    // The next part is read while this one is written.
    const each = async (collection: string, ids: boolean, use: (m: MoreAnswer) => Promise<void>): Promise<void> => {
      await go(from, { what: "copyRead", tab, collection, ids });
      for (let next = go<MoreAnswer>(from, { what: "copyMore", tab }); ;) {
        const m = await next;
        if (!m.over) { next = go<MoreAnswer>(from, { what: "copyMore", tab }); next.catch(() => {}); }        // heard when it is waited for
        if (m.n) await use(m);
        if (m.over) return;
      }
    };
    try {
      for (const [n, w] of work.entries()) {
        const { item, nth } = w, at = (doing: DocCopyStep["doing"], docs: number): void => tell({ name: item.to, nth: n, of: work.length, docs, about: item.about, doing });
        if (shown.check) {
          let seen = 0, there = 0;
          const some: string[] = [];
          at("check", 0);
          await each(item.from, true, async m => {
            const r = await go<{ n: number; some: string[] }>(to, { what: "copyCheck", tab, id, nth, docs: m.docs });
            there += r.n; some.push(...r.some.slice(0, 3 - some.length));
            at("check", seen += m.n);
          });
          if (there) throw new Failed({ error: `${num(there)} document${there === 1 ? " is" : "s are"} there already, by _id: ${some.join(", ")}${there > some.length ? " and others" : ""}. Choose what to do with those.` });
        }
        at("docs", 0);
        if (item.as === "new") begun.push(item.to);
        await go(to, { what: "copyMake", tab, id, nth });
        if (wish.what !== "made" && item.kind !== "view") {
          let seen = 0;
          await each(item.from, false, async m => {
            const r = await go<PutAnswer>(to, { what: "copyPut", tab, id, nth, docs: m.docs });
            added += r.added; replaced += r.replaced; skipped += r.skipped; w.docs += r.added + r.replaced;
            if (r.cut) cut = true;
            if (r.failed) throw new Failed(r.failed);
            at("docs", seen += m.n);
          });
        }
        if (item.as === "new" && item.kind !== "view") { at("indexes", w.docs); await go(to, { what: "copyEnd", tab, id, nth }); }
      }
      if (me.stopped) throw new Error(STOPPED);
      const made = work.filter(w => w.item.as === "new").length;
      to.fresh?.keep();
      return { done: { made, into: work.length - made, added, replaced, skipped } };
    } catch (err) {
      const said = me.stopped ? { error: STOPPED } : err instanceof Refusal || err instanceof Failed ? err.said : { error: err instanceof Error ? err.message : String(err) };
      // It may be the other connection that went, and then this one can still tidy up.
      let gone = false;
      const stays = begun.length ? await to.ask<string[]>({ what: "copyUndo", tab }).catch(() => { gone = true; return begun; })
        : await to.ask({ what: "leave", tab }).then(() => [], () => { gone = true; return []; });
      if (stays.length) try { to.fresh?.keep(); } catch { /* it is named in the answer */ }
      return { failed: { error: said.error, ...(said.detail ? { detail: said.detail } : {}) }, stays, unsure: cut || gone,
               left: work.filter(w => w.item.as === "add" && w.docs).map(w => ({ name: w.item.to, docs: w.docs })) };
    } finally {
      this.jobs.delete(job);
      for (const s of [from, to]) s.ask({ what: "leave", tab }).catch(() => { /* gone with the connection */ });
      to.fresh?.drop();
    }
  }
  // What is being written is waited for: then it is known how much is in. Making an index
  // can take long, and is ended there.
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.stopped) return;
    j.stopped = true;
    j.to.ask({ what: "stop", tab: job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string): void {
    const p = this.plans.get(job);
    this.turn++;
    if (this.jobs.has(job) || !p) return;
    this.plans.delete(job);
    p.to.ask({ what: "leave", tab: job }).then(() => p.to.fresh?.drop(), () => { /* gone with the connection */ });
  }
}
