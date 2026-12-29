// One database of a group, in the process of its connection. It has a
// connection to itself, whichever engine it is: what is slow in one database
// keeps no other waiting, and a name without its database means this one.
//
// It is made on the first question, and made again on the next one if it was
// lost by itself while the group's own connection stayed.
import type { SqlEngine } from "../types/settings.ts";
import { Browse } from "./browse.ts";
import { Accounts } from "./accounts.ts";
import { Granter } from "./granting.ts";
import { hexed, type Ask, type Facts, type Link, type Tried } from "./link.ts";
import { Giver, Taker } from "./move.ts";
import { Runner } from "./runner.ts";
import { inWords } from "./plain.ts";
import { whoName } from "./rules.ts";
import { Saver, fromServer } from "./save.ts";
import { Shaper } from "./shape.ts";
import { notReading, split } from "./statements.ts";

const TRY_BYTES = 256 * 1024;        // of the sample rows together, so one long value does not leave none

export type Opener = (onLost: () => void) => Promise<Link>;
// Said of a tab that is done with. Not worth a connection.
export const isGoodbye = (a: Ask): boolean => a.what === "back" || a.what === "forget" || a.what === "shut" || a.what === "given" || a.what === "halt";

export class Place {
  open: Opener;
  runner: Runner;
  saver: Saver;
  shaper: Shaper;
  granter: Granter;
  accounts: Accounts;
  givers = new Map<string, Giver>();
  takers = new Map<string, Taker>();
  #more: Opener;
  browse: Browse | null = null;
  #link: Promise<Link> | null = null;
  over = false;

  // `more` is for the connections of its tabs, `open` for the one of its own.
  constructor(engine: SqlEngine, more: Opener, open: Opener = more) {
    this.open = open;
    this.#more = more;
    this.runner = new Runner(engine, more);
    this.accounts = new Accounts(() => more(() => {}));
    this.granter = new Granter(() => more(() => {}));
    this.saver = new Saver(() => more(() => {}));
    this.shaper = new Shaper(() => more(() => {}), this.runner.running);
  }

  link(): Promise<Link> {
    if (this.#link) return this.#link;
    const drop = () => { if (this.#link === mine) this.#link = null; };
    const mine: Promise<Link> = this.open(() => drop()).then(link => {
      if (this.over) { link.close(); throw new Error("This database was closed."); }
      if (this.browse) this.browse.link = link; else this.browse = new Browse(link);
      return link;
    });
    this.#link = mine;
    mine.catch(drop);
    return mine;
  }

  async answer(a: Ask): Promise<unknown> {
    const { runner, saver, shaper } = this;
    if (isGoodbye(a)) return this.#goodbye(a);
    const link = await this.link(), browse = this.browse!;
    switch (a.what) {
      case "databases": return link.databases();
      case "roles": return link.roles();
      case "role": {
        const r = await link.role(a.who);
        if (!r) throw new Error(`There is nobody called ${whoName(a.who)} on the server any more.`);
        return r;
      }
      case "grants": return this.granter.review(link, a.tab, a.wish);
      case "grant": return this.granter.apply(a.tab, a.id);
      case "account": return this.accounts.review(link, a.tab, a.wish);
      case "saveAccount": return this.accounts.apply(a.tab, a.id, a.password);
      case "alone": {
        const own = await this.#more(() => {});
        try { await own.change(a.sql, []); } finally { own.close(); }
        return null;
      }
      case "schemas": return link.schemas();
      case "objects": return link.objects(a.schema);
      case "page": runner.close(a.tab); return browse.page(a.tab, a.query);
      case "count": return browse.count(a.tab, a.query);
      // A table's tab can show the result of SQL typed above its rows.
      case "value": return runner.kept.has(a.at.tab) ? runner.value(a.at) : browse.value(a.at);
      case "save": return runner.kept.has(a.at.tab) ? runner.save(a.at, a.file) : browse.save(a.at, a.file);
      case "bytes": return runner.kept.has(a.at.tab) ? runner.bytes(a.at, a.whole) : browse.bytes(a.at, a.whole);
      case "linked": return browse.look(a.tab, a.at, a.text, a.typed);
      case "run": return runner.run(a.tab, a.sql, a.size);
      case "columns": return link.columns(a.schema, a.table);
      case "indexes": return link.indexes(a.schema, a.table);
      case "peek": return runner.peek(a.tab, a.sql, a.rows);
      case "result": return runner.result(a.tab, a.query);
      case "cancel": {
        const at = runner.running.get(a.tab) || (browse.now === a.tab ? link : null);
        if (!at) return false;
        await runner.cancel(at);
        if (at === link) { await link.settle(); runner.stops.delete(link); }
        return true;
      }
      case "review": return saver.review(link, a.tab, a.changes, a.files);
      case "apply": return saver.apply(a.tab, a.id);
      case "structure": return link.structure(a.schema, a.table);
      case "object": {
        const made = a.kind === "view" ? await link.view(a.schema, a.name) : await link.sequence(a.schema, a.name);
        if (!made) throw new Error(`There is no ${a.kind} called "${a.name}" any more.`);
        return made;
      }
      case "blank": return link.blank(a.schema);
      case "shape": return shaper.review(link, a.tab, { schema: a.schema, table: a.table }, a.to);
      case "match": return shaper.match(link, a.tab, a.schema, a.changes);
      case "rematch": return shaper.applyMatch(a.tab, a.id, a.steps, a.backups);
      case "reshape": return shaper.apply(a.tab, a.id);
      case "facts": {
        const ties = await link.ties(a.schema, a.table);
        const [n] = link.finalEach ? await link.rows("SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema = ? AND table_name = ? AND constraint_type = 'FOREIGN KEY'", [a.schema, a.table]) : [];
        return { links: Number(n?.[0] || 0), bytes: await link.size(a.schema, a.table), refer: ties?.refer || [], atomic: await link.atomic(a.schema, a.table) } satisfies Facts;
      }
      case "size": return link.size(a.schema, a.table);
      case "give": {
        let g = this.givers.get(a.job);
        if (!g) {
          g = new Giver(await this.#more(() => {}));
          this.givers.set(a.job, g);
          await g.link.snapshot();
        }
        g.read(a.sql);
        return null;
      }
      case "kept": return runner.about(a.tab);
      case "keeps": return runner.part(a.tab, a.id, a.sort, a.from, a.most);
      case "again": {
        const sql = runner.sqlOf(a.tab, a.id), g = new Giver(await this.#more(() => {}));
        this.givers.set(a.job, g);
        await g.link.readOnly(true);
        g.read(sql, true);
        return null;
      }
      // SQL of your own, straight into a file. Its columns and a few rows first,
      // on a connection of its own that is closed again, so that nothing of it
      // stays behind when the dialog is left.
      case "try": {
        const no = notReading(a.sql, runner.engine);
        if (no) throw new Error(no);
        const own = await this.#more(() => {});
        try {
          await own.readOnly(true);
          const got = await own.run(split(a.sql, runner.engine)[0], { rows: a.rows, bytes: TRY_BYTES, enough: () => { runner.cancel(own); } });
          return { columns: got.columns || [], rows: got.rows.map(r => r.map(hexed)), more: got.capped } satisfies Tried;
        } finally {
          await runner.settled(own).catch(() => { /* it was never stopped */ });
          own.close();
        }
      }
      case "own": {
        const no = notReading(a.sql, runner.engine);
        if (no) throw new Error(no);
        const g = new Giver(await this.#more(() => {}));
        this.givers.set(a.job, g);
        await g.link.readOnly(true);
        g.read(split(a.sql, runner.engine)[0], true);
        return null;
      }
      case "more": return this.#end(this.givers, a.job).more();
      case "take": {
        const t = new Taker(await this.#more(() => {}));
        this.takers.set(a.job, t);
        await t.begin(a.steps);
        return null;
      }
      case "script": {
        const t = new Taker(await this.#more(() => {}));
        this.takers.set(a.job, t);
        await t.script(a.whole);
        return null;
      }
      case "does": return this.#end(this.takers, a.job).does(a.sql);
      case "put": return this.#end(this.takers, a.job).put(a.into, a.each, a.rows, a.free, a.after);
      case "edits": return this.#end(this.takers, a.job).edits(a.list);
      case "also": await this.#end(this.takers, a.job).run(a.sql, a.free); return null;
      case "look": return this.#end(this.takers, a.job).link.rows(a.sql, []);
      case "keep": {
        const t = this.#end(this.takers, a.job);
        try { await t.link.commit(); }
        catch (err) { if (fromServer(err)) throw err; this.takers.delete(a.job); return { unsure: inWords(err).error }; }
        this.takers.delete(a.job);
        t.link.close();
        return null;
      }
      case "undo": return this.#undo(a.job);
      case "back": case "forget": case "shut": case "given": case "halt": return null;
      default: throw a satisfies never;
    }
  }
  #end<T>(ends: Map<string, T>, job: string): T {
    const e = ends.get(job);
    if (!e) throw new Error("Stopped.");
    return e;
  }
  async #undo(job: string): Promise<string[]> {
    const t = this.takers.get(job);
    if (!t) return [];
    this.takers.delete(job);
    await this.runner.settled(t.link);
    const left = await t.back(() => this.#more(() => {}));
    t.link.close();
    return left;
  }
  // The server would go on with a big table, though nobody is waiting for it.
  async #given(job: string): Promise<void> {
    const g = this.givers.get(job);
    this.givers.delete(job);
    if (!g) return;
    if (g.over) { g.link.close(); return; }
    await this.runner.cancel(g.link);
    this.runner.stops.delete(g.link);
    g.cut();
  }
  #goodbye(a: Ask): null {
    if (a.what === "given") this.#given(a.job);
    else if (a.what === "halt") {
      const t = this.takers.get(a.job);
      if (t) t.halted = true;
      for (const e of [this.givers.get(a.job), t]) if (e) this.runner.cancel(e.link);
    }
    else if (a.what === "shut") this.rest();
    else if (a.what === "back" || a.what === "forget") this.runner.close(a.tab);
    if (a.what === "forget") { this.saver.forget(a.tab); this.shaper.forget(a.tab); this.granter.plans.delete(a.tab); this.browse?.seen.delete(a.tab); }
    return null;
  }

  // Stops what the server is still at. It would go on with it after the
  // connection is gone, until it had something to send.
  async stop(): Promise<void> {
    const busy = [...this.runner.running.values()];
    if (this.browse?.now) busy.push(this.browse.link);
    const taking = [...this.takers.entries()];
    busy.push(...taking.map(([, t]) => { t.halted = true; return t.link; }));
    await Promise.all([...busy.map(l => this.runner.cancel(l)), ...[...this.givers.keys()].map(j => this.#given(j))]);
    await Promise.all(taking.map(([job]) => this.#undo(job)));
  }
  // Ends what its tabs have open, and keeps its own.
  rest(): void {
    for (const tab of [...this.runner.links.keys()]) this.runner.close(tab);
    this.runner.kept.clear();
    for (const job of [...this.givers.keys()]) this.#given(job);
    for (const [job, t] of [...this.takers]) { t.halted = true; this.runner.cancel(t.link).then(() => this.#undo(job)).catch(() => {}); }
    this.saver.plans.clear();
    this.shaper.plans.clear();
    this.granter.plans.clear();
    this.accounts.plans.clear();
    this.shaper.matches.clear();
    this.browse?.seen.clear();
  }
  close(): void {
    this.over = true;
    this.rest();
    this.#link?.then(l => l.close()).catch(() => { /* it never opened */ });
    this.#link = null;
  }
}
