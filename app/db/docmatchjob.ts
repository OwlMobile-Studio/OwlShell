// The main process's side of comparing collections and making them alike: it goes between
// the processes of both connections. See doccompare.ts.
import type { DocMatchAnswer, DocMatchPlan, DocPart, DocShape } from "../types/db.ts";
import type { StepAnswer } from "./doccompare.ts";
import type { AskDocs } from "./docjobs.ts";
import { GONE, Refusal } from "./process.ts";

export interface MatchSide { ask: AskDocs; readOnly: boolean }
const shapesOf = async (s: MatchSide, names: string[]): Promise<DocShape[]> => {
  const all = await s.ask<DocShape[]>({ what: "copyShapes", names });
  return names.map(n => { const x = all.find(y => y.name === n); if (!x) throw new Error(`There is no collection called ${n} that you may read.`); return x; });
};
export async function comparePair(here: MatchSide, a: string, there: MatchSide, b: string): Promise<DocPart[]> {
  const [[x], [y]] = await Promise.all([shapesOf(here, [a]), shapesOf(there, [b])]);
  return here.ask<DocPart[]>({ what: "pair", here: x!, there: y! });
}

export class DocMatcher {
  plans = new Map<string, { id: number; to: MatchSide; shown: DocMatchPlan }>();
  jobs = new Map<string, { stopped: boolean; to: MatchSide }>();
  turn = 0;
  async plan(job: string, model: MatchSide, to: MatchSide, pairs: { from: string; to: string }[]): Promise<DocMatchPlan> {
    if (this.jobs.has(job)) throw new Error("It is still running.");
    if (to.readOnly) throw new Error("That group is read-only.");
    const mine = ++this.turn;
    this.plans.delete(job);
    const shapes = await shapesOf(model, pairs.map(p => p.from));
    const shown = await to.ask<DocMatchPlan>({ what: "matchPlan", tab: job, model: shapes, names: pairs.map(p => p.to) });
    if (mine === this.turn) this.plans.set(job, { id: shown.id, to, shown });
    return shown;
  }
  // One after another. MongoDB cannot take them back together, so each stays as it runs.
  async run(job: string, id: number, steps: number[], tell: (nth: number, of: number) => void): Promise<DocMatchAnswer> {
    const p = this.plans.get(job);
    if (!p || p.id !== id || !steps.length || steps.some(n => !p.shown.steps[n] || p.shown.steps[n].no)) throw new Error("That is not what was shown. Look at it again.");
    if (this.jobs.has(job)) throw new Error("It is still running.");
    const me = { stopped: false, to: p.to };
    let done = 0;
    this.jobs.set(job, me);
    this.plans.delete(job);
    try {
      for (const nth of [...new Set(steps)].sort((a, b) => a - b)) {
        if (me.stopped) return { failed: { error: "Stopped." }, done };
        tell(done, steps.length);
        const r = await p.to.ask<StepAnswer>({ what: "matchStep", tab: job, id, nth });
        if ("cut" in r) return { unsure: r.cut.error, done, at: nth };
        if ("failed" in r) return { failed: { error: r.failed.error, ...(r.failed.detail ? { detail: r.failed.detail } : {}) }, done, at: nth, ...(r.back ? { back: r.back } : {}) };
        done++;
      }
      return { done };
    } catch (err) {
      if (err instanceof Refusal && err.said.error === GONE.error) return { unsure: GONE.error, done };
      return { failed: err instanceof Refusal ? { error: err.said.error, ...(err.said.detail ? { detail: err.said.detail } : {}) } : { error: err instanceof Error ? err.message : String(err) }, done };
    } finally {
      this.jobs.delete(job);
      p.to.ask({ what: "leave", tab: job }).catch(() => { /* gone with the connection */ });
    }
  }
  // Making an index can take long, and is ended there.
  stop(job: string): void {
    const j = this.jobs.get(job);
    if (!j || j.stopped) return;
    j.stopped = true;
    j.to.ask({ what: "stop", tab: job }).catch(() => { /* gone with the connection */ });
  }
  forget(job: string, to: MatchSide): void {
    this.turn++;
    if (this.jobs.has(job)) return;
    this.plans.delete(job);
    to.ask({ what: "leave", tab: job }).catch(() => { /* gone with the connection */ });       // and what it was looking up
  }
}
