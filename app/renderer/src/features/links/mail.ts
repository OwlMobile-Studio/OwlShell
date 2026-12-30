// Who works for whom, and what waits to be said to each. Only the rules: what
// is on screen, typing into a tab and reading a reply are given to it, so that
// all of this can be tried without a window. See docs/agent-tabs.md.
export const MAX_HELPERS = 4;             // for one Claude: they share your limits
export const MAX_QUEUE = 20;              // messages that wait for one helper
export const MAX_ROUNDS = 50;             // how often Claude is woken before you say something
export const MAX_NOTE = 8000;             // of a reply that is brought; read gives all of it

export interface Job { n: number; tag: string; text: string; since: number; begun: boolean }
export interface Link {
  helper: string;                         // the id of its tab
  boss: string;                           // and of the tab it works for
  called: string;                         // its name, for when its tab is gone
  queue: Job[];
  now: Job | null;                        // what it was given and has not finished
  paused: boolean;
  why: string;                            // why it was paused, unless you did it
  count: number;                          // messages so far
  last: { n: number; text: string } | null;
}
export interface Boss { id: string; notes: string[]; rounds: number; stopped: boolean }

export interface World {
  // Whether something can be said to it now: it is up, has nothing to do and
  // nothing half typed in it.
  free: (tab: string) => boolean;
  name: (tab: string) => string | null;                 // null when it is gone
  // Types it in and presses Enter. False when no turn began.
  say: (tab: string, text: string) => Promise<boolean>;
  // Null when it cannot be read. Not every agent says of itself that it failed.
  reply: (tab: string, tag: string, since: number) => Promise<string | null | { failed: string }>;
  tell: (tab: string, what: string) => void;            // you, that something needs you
  tag: () => string;
  now: () => number;
}

const cut = (s: string) => (s.length > MAX_NOTE ? `${s.slice(0, MAX_NOTE)}\n\n[The rest was left out. Call read to see all of it.]` : s);

// The window makes this reactive, and then what is read is not the same object as
// what was put in. So two are compared by an ID, and nothing in here is private.
export class Mail {
  links: Link[] = [];
  bosses: Boss[] = [];
  busy: string[] = [];                    // tabs that are being typed into
  w: World;
  constructor(w: World) { this.w = w; }

  of(boss: string): Link[] { return this.links.filter(l => l.boss === boss); }
  link(helper: string): Link | null { return this.links.find(l => l.helper === helper) ?? null; }
  boss(id: string): Boss | null { return this.bosses.find(b => b.id === id) ?? null; }

  name(id: string): string { return this.w.name(id) ?? this.links.find(l => l.helper === id)?.called ?? "A closed tab"; }

  // Why these two cannot be put together, or null.
  whyNot(helper: string, boss: string): string | null {
    if (helper === boss) return "A tab cannot work for itself.";
    if (this.link(helper)) return `${this.name(helper)} works for ${this.name(this.link(helper)!.boss)} already.`;
    if (this.link(boss)) return `${this.name(boss)} works for ${this.name(this.link(boss)!.boss)} itself.`;
    if (this.of(helper).length) return `Others work for ${this.name(helper)}.`;
    if (this.of(boss).length >= MAX_HELPERS) return `${this.name(boss)} has ${MAX_HELPERS} tabs that work for it, which is as many as it can have.`;
    return null;
  }
  join(helper: string, boss: string): string | null {
    const why = this.whyNot(helper, boss);
    if (why) return why;
    if (!this.boss(boss)) this.bosses.push({ id: boss, notes: [], rounds: 0, stopped: false });
    this.links.push({ helper, boss, called: this.name(helper), queue: [], now: null, paused: false, why: "", count: 0, last: null });
    return null;
  }
  // `why` is for Claude, when something it is waiting for goes with it.
  part(helper: string, why: string): void {
    const l = this.link(helper);
    if (!l) return;
    const lost = l.queue.length + (l.now ? 1 : 0), called = this.name(helper);
    this.links = this.links.filter(x => x.helper !== helper);
    if (lost) this.note(l.boss, `${called} no longer works for you: ${why}. ${lost === 1 ? "One message was" : `${lost} messages were`} not finished.`);
    this.sweep(l.boss);
  }
  // The tab is gone, or not allowed to any more.
  forget(id: string): void {
    this.part(id, "its tab was closed");
    this.links = this.links.filter(l => l.boss !== id);
    this.bosses = this.bosses.filter(b => b.id !== id);
  }
  sweep(id: string): void {
    if (!this.of(id).length && !this.boss(id)?.notes.length) this.bosses = this.bosses.filter(b => b.id !== id);
  }

  // Claude has something for it to do.
  send(boss: string, helper: string, text: string): { error: string } | { n: number; ahead: number } {
    const l = this.link(helper), b = this.boss(boss);
    if (!l || !b || l.boss !== boss) return { error: "That tab does not work for you." };
    if (b.stopped) return { error: "The person stopped this. Send nothing until they say so." };
    if (l.queue.length >= MAX_QUEUE) return { error: `${MAX_QUEUE} messages wait for it already. Send more when some are done.` };
    const n = ++l.count;
    l.queue.push({ n, tag: this.w.tag(), text, since: 0, begun: false });
    return { n, ahead: l.queue.length - 1 + (l.now ? 1 : 0) };
  }
  note(boss: string, text: string): void {
    const b = this.boss(boss);
    if (b && !b.stopped) b.notes.push(text);
  }

  // Whether Claude will be woken again, and its turn is not the end of it.
  waitsFor(boss: string): boolean {
    const b = this.boss(boss);
    return !!b && !b.stopped && (b.notes.length > 0 || this.of(boss).some(l => l.now || (l.queue.length && !l.paused)));
  }
  get pending(): boolean { return this.bosses.some(b => b.notes.length > 0) || this.links.some(l => l.queue.length > 0); }

  // Gives each tab that is free what waits for it. Several at once: one that is
  // busy holds up none of the others.
  async pump(): Promise<void> { await Promise.all([...this.links.map(l => this.hand(l)), ...this.bosses.map(b => this.bring(b))]); }

  async hand(l: Link): Promise<void> {
    if (l.paused || l.now || !l.queue.length || this.busy.includes(l.helper) || !this.w.free(l.helper)) return;
    const job = l.queue.shift()!;
    job.since = this.w.now();
    l.now = job;
    const from = this.name(l.boss);
    const ok = await this.say(l.helper, `[${job.tag}] Message ${job.n} from ${from}, an agent in another tab that you work for:\n\n${job.text}\n\n` +
      "(When you are done, say in your last message what you did, and which files you made or changed. OwlShell passes that on.)");
    if (ok || l.now?.tag !== job.tag || l.now.begun) return;
    this.fail(l, "it did not take the message");
  }
  async bring(b: Boss): Promise<void> {
    if (b.stopped || !b.notes.length || b.rounds >= MAX_ROUNDS || this.busy.includes(b.id) || !this.w.free(b.id)) return;
    const notes = b.notes.splice(0);
    const at = this.of(b.id).filter(l => l.now || l.queue.length)
      .map(l => `${this.name(l.helper)}: ${l.now ? `working on message ${l.now.n}` : "not working"}${l.queue.length ? `, ${l.queue.length} waiting` : ""}${l.paused ? ", paused" : ""}`);
    const ok = await this.say(b.id, `[OwlShell] This is from OwlShell and the agents that work for you, and not from the person.\n\n${notes.join("\n\n---\n\n")}\n\n---\n\n${at.length ? `Still to come. ${at.join(". ")}.` : "Nothing else is being worked on."}`);
    if (!ok) { b.notes.unshift(...notes); b.stopped = true; this.w.tell(b.id, "could not be told of a reply"); return; }
    if (++b.rounds === MAX_ROUNDS) this.w.tell(b.id, `was woken ${MAX_ROUNDS} times without you`);
  }
  async say(tab: string, text: string): Promise<boolean> {
    this.busy.push(tab);
    try { return await this.w.say(tab, text); } finally { this.busy = this.busy.filter(t => t !== tab); }
  }
  fail(l: Link, why: string): void {
    const n = l.now?.n ?? l.queue[0]?.n;
    l.now = null;
    l.paused = true;
    l.why = why;
    this.note(l.boss, `Message ${n} to ${this.name(l.helper)} was not finished: ${why}. It is paused, and the person can let it go on.`);
    this.w.tell(l.helper, `is paused: ${why}`);
  }

  // What the agents say of themselves.
  began(tab: string): void { const l = this.link(tab); if (l?.now) l.now.begun = true; }
  async ended(tab: string, bad: boolean): Promise<void> {
    const l = this.link(tab), job = l?.now;
    if (!l || !job?.begun) return;                       // something you asked it yourself
    if (bad) return this.fail(l, "it stopped with an error");
    const text = await this.w.reply(tab, job.tag, job.since);
    if (l.now?.tag !== job.tag) return;                           // stopped in the meantime
    if (text !== null && typeof text === "object") return this.fail(l, `it stopped with an error${text.failed ? `: ${text.failed.replace(/[\s.]+$/, "")}` : ""}`);
    l.now = null;
    l.last = { n: job.n, text: text ?? "" };
    this.note(l.boss, `${this.name(tab)} finished message ${job.n}. ` + (text === null ? "Its reply could not be read. Look at the files it was to make." : text ? `Its reply:\n\n${cut(text)}` : "It said nothing."));
  }
  // The agent in it is gone, and its shell is not. What waits is told of too: it
  // would wait for ever, and Claude with it.
  quit(tab: string): void { const l = this.link(tab); if (l && (l.now || (l.queue.length && !l.paused))) this.fail(l, "the agent in it has ended"); }

  // ---- you ----------------------------------------------------------------
  // Everything that waits is dropped. It gives back who is at work, to be interrupted.
  stop(boss: string): string[] {
    const b = this.boss(boss), at = this.of(boss).filter(l => l.now).map(l => l.helper);
    for (const l of this.of(boss)) { l.queue = []; l.now = null; }
    if (b) { b.notes = []; b.stopped = true; }
    return at;
  }
  // You said something to Claude, so it is in your hands again.
  spoke(tab: string): void { const b = this.boss(tab); if (b) { b.rounds = 0; b.stopped = false; } }
  pause(helper: string, on: boolean): void { const l = this.link(helper); if (l) { l.paused = on; l.why = ""; } }
}

// How much is half typed at an agent, after `data` more. It is only guessed from
// the keys, and rather too much than too little: a message waits then, and is
// not mixed with yours.
export function typedAfter(n: number, data: string): number {
  if (data.startsWith("\x1b[200~")) return n + Math.max(1, data.length - 12);
  if (data === "\x1b\r") return n + 1;                   // a new line, and not the end
  if (data === "\x1b[A" || data === "\x1bOA") return Math.max(n, 1);     // an earlier one, to send again
  if (data.startsWith("\x1b")) return n;                 // another key, the mouse, or the terminal's own answer
  if (data.includes("\r") || data.includes("\x03") || data === "\x15") return 0;
  if (data === "\x7f" || data === "\b") return Math.max(0, n - 1);
  return n + [...data].filter(c => c >= " " || c === "\n").length;
}
// Text of an agent, typed at another: nothing in it may be a key.
export const plainText = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
