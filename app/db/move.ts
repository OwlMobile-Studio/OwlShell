// The two ends of a copy, each in the process of its connection and on a
// connection to itself. One gives the rows of tables, a part at a time, all as
// they were at one moment. The other takes them, and can take everything back.
import type { Fell, Link, Stream } from "./link.ts";
import { inWords } from "./plain.ts";

export class Giver {
  link: Link;
  #from: Stream | null = null;
  over = true;                       // nothing is on its way
  constructor(link: Link) { this.link = link; }
  read(sql: string, own = false): void { this.#from = this.link.stream(sql, own); this.over = false; }
  async more(): Promise<(string | null)[][]> {
    if (!this.#from) throw new Error("Stopped.");
    const part = await this.#from.next();
    this.over = !part.length;
    return part;
  }
  cut(): void { this.#from?.cut(); }
}

export interface Step { sql: string; undo?: string }     // `undo` where the server cannot take it back by itself
const MOST = 60_000;                 // values in one statement. Both engines number them with 16 bits

export class Taker {
  link: Link;
  undo: string[] = [];
  halted = false;
  constructor(link: Link) { this.link = link; }
  // What cannot be taken back comes before the transaction on such an engine.
  async begin(steps: Step[]): Promise<void> {
    const { link } = this;
    await link.loading();
    if (!link.finalEach) await link.begin();
    for (const s of steps) { await link.change(s.sql, []); if (s.undo && link.finalEach) this.undo.push(s.undo); }
    if (link.finalEach) await link.begin();
  }
  async run(sql: string[], free = false): Promise<void> {
    await this.link.trusting(free);
    for (const s of sql) await this.link.change(s, []); }
  // As the server is set, since a file brings what it needs along. Outside of a
  // transaction each statement stays, as with the mysql program.
  async script(whole: boolean): Promise<void> {
    if (whole) await (this.link.finalEach ? this.link.change("START TRANSACTION", []) : this.link.begin());
  }
  async does(sql: string[]): Promise<Fell | null> {
    for (const [at, s] of sql.entries()) {
      if (this.halted) return { at, said: { error: "Stopped." } };
      try { await this.link.change(s, []); } catch (err) { return { at, said: inWords(err) }; }
    }
    return null;
  }
  async put(into: string, each: string[], rows: (string | null)[][], free: boolean, after = ""): Promise<number> {
    const n = Math.max(1, Math.floor(MOST / each.length));
    let done = 0;
    await this.link.trusting(free);
    for (let i = 0; i < rows.length; i += n) {
      const part = rows.slice(i, i + n), values = part.flat();
      let k = 0;
      const sql = `${into} VALUES ${part.map(() => `(${each.map(e => (this.link.finalEach ? e : e.replace("?", () => `$${++k}`))).join(", ")})`).join(", ")}${after}`;
      done += await this.link.change(sql, values);
    }
    return done;
  }
  async edits(list: { sql: string; params: (string | null)[] }[]): Promise<number> {
    let done = 0;
    await this.link.trusting(false);
    for (const { sql, params } of list) { if (this.halted) throw new Error("Stopped."); done += await this.link.change(sql, params); }
    return done;
  }
  // Answers with what it could not take back.
  async back(again: () => Promise<Link>): Promise<string[]> {
    await this.link.rollback().catch(() => {});
    const left = this.undo.splice(0).reverse();
    if (!left.length) return [];
    let link = this.link, own = false;
    for (let i = 0; i < left.length;) {
      try { await link.change(left[i], []); left.splice(i, 1); }
      catch {
        // Its connection may be what was lost.
        if (own) i++;
        else { own = true; try { link = await again(); } catch { return left; } }
      }
    }
    if (own) link.close();
    return left;
  }
}
