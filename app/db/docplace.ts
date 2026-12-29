// One database of a MongoDB group: what is asked of it, tab by tab, and what is
// running. The counterpart of Place.
import { randomUUID } from "node:crypto";
import { MongoNetworkError, MongoServerError, type Db, type Document, type MongoClient } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "./bson.ts";
import { change, idOf, keyOf, merged, pack, unpack } from "./docedit.ts";
import { carry, intend, madeOf, type Intent } from "./docmade.ts";
import { DocMatches } from "./doccompare.ts";
import { DocCopies } from "./doccopy.ts";
import { DocWhos } from "./docwho.ts";
import { DocFiles } from "./docfiles.ts";
import { reviewOf, save, type Kept } from "./docsave.ts";
import { mayRead, onlyReads, PEEK, told } from "./docpeek.ts";
import { fieldsOf } from "./mongofields.ts";
import { pipeOf, readStep, readSteps, sampled, stepsText, targetOf, writes, type Step } from "./mongoagg.ts";
import { asMongosh, beyond, mapOf, planOf, readQuery, roomOf, shownOf, valueAt, type Find, type Sent } from "./mongofind.ts";
import { Unread, writeValue } from "./mongosh.ts";
import { translate } from "./mongosql.ts";
import { readFind } from "./mongocommand.ts";
import { isCommand, SIZES } from "./rules.ts";
import type { DocChanges, DocDraft, DocFields, DocIndex, DocNode, DocObject, DocOp, DocPage, DocPeek, DocPlan, DocQuery, DocReview, DocSample, DocSaved, DocSql, DocSteps, DocPlanned, DocWish, DocWrite } from "../types/db.ts";
import type { DocAsk, Said } from "./link.ts";

const FIND_MS = 60000, COUNT_MS = 300000, PLAN_MS = 5000;
const SAMPLE = 1000;
const MOST = 10000;                    // documents of steps that are kept to page through
const FULL = 48 * 1024 * 1024;         // of one page. The rest of it goes on the next one
const TEXT = 1024 * 1024;              // of one value that is opened
const KINDS: Record<string, DocObject["kind"]> = { collection: "collection", timeseries: "timeseries", view: "view" };

interface Start { skip: number; after: Bson | null }
interface Seen { of: string; starts: Start[]; docs: Buffer[] }     // starts: where each page begins, as far as it is known
export class Stopped extends Error { constructor() { super("Stopped."); } }

export class DocPlace {
  private client: MongoClient;
  private words: (err: unknown) => Said;
  private kept = new Map<string, Kept>();
  private made = new Map<string, { of: string; docs: Buffer[]; capped: boolean; ms: number }>();
  private writing = new Map<string, { id: number; collection: string; steps: Step[]; merge: boolean }>();
  private intents = new Map<string, Intent>();
  private ids = 0;
  private files: DocFiles;
  private copies: DocCopies;
  private matches: DocMatches;
  private whos: DocWhos;
  private db: Db;
  private seen = new Map<string, Seen>();
  private running = new Map<string, { comment: string; stopped: boolean }>();
  private kinds = new Map<string, DocObject["kind"]>();
  constructor(client: MongoClient, name: string, words: (err: unknown) => Said) { this.words = words; this.client = client; this.db = client.db(name);
    this.files = new DocFiles({ client, db: this.db, words, run: (key, fn, comment) => this.#run(key, fn, comment), canWrite: () => this.#canWrite(), kindOf: async c => { await this.#collections(); return this.kinds.get(c) || null; } });
    this.copies = new DocCopies({ db: this.db, words, run: (key, fn) => this.#run(key, fn), canWrite: () => this.#canWrite(), changed: () => this.kinds.clear() });
    this.matches = new DocMatches({ db: this.db, words, run: (key, fn) => this.#run(key, fn), canWrite: () => this.#canWrite(), shapes: names => this.copies.shapes(names) });
    this.whos = new DocWhos({ db: this.db, to: n => client.db(n), words, canWrite: () => this.#canWrite(), names: async () => (await this.#collections()).map(o => o.name) }); }

  async answer(a: DocAsk): Promise<unknown> {
    switch (a.what) {
      case "collections": return this.#collections();
      case "sizes": return this.#sizes();
      case "find": return this.#find(a.tab, a.query);
      case "count": return this.#count(a.tab, a.query);
      case "sql": return this.#sql(a.sql, a.size);
      case "fields": return this.#fields(a.tab, a.collection);
      case "indexes": return this.#indexes(a.collection);
      case "made": return madeOf(this.db, a.collection);
      case "intend": return this.#intend(a.tab, a.wish, a.look);
      case "carry": return this.#carry(a.tab, a.id);
      case "agent": return this.#agent(a.tab, a.sql, a.rows);
      case "stop": return { was: await this.#stopTab(a.tab) };
      case "open": return this.#open(a.tab, a.doc, a.path, a.from);
      case "text": return this.#text(a.tab, a.doc, a.path);
      case "steps": return this.#steps(a.tab, a.query, a.page, a.size, a.again);
      case "sample": return this.#sample(a.tab, a.query);
      case "stepsText": return { text: stepsText(a.query.collection, readSteps(a.query.steps)) };
      case "target": return this.#target(a.tab, a.query);
      case "write": return this.#write(a.tab, a.id);
      case "draft": return this.#draft(a.tab, a.of, a.op);
      case "peek": return shownOf(this.#inDraft(a, a.path), { left: 3000 }, TEXT, 200, a.from > 0 ? Math.floor(a.from) : 0);
      case "json": return this.#json(a.tab, a.of, a.copy);
      case "review": return this.#review(a.tab, a.changes);
      case "apply": return this.#apply(a.tab, a.id);
      case "outline": case "give": case "more": case "fileOpen": case "fileLook": case "fileStep": case "fileEnd": return this.files.answer(a);
      case "copyShapes": case "copyRead": case "copyMore": case "copyPlan": case "copyMake": case "copyCheck": case "copyPut": case "copyEnd": case "copyUndo": return this.copies.answer(a);
      case "pair": case "matchPlan": case "matchStep": return this.matches.answer(a);
      case "people": case "person": case "whoPlan": case "whoRun": return this.whos.answer(a);
      case "leave": this.whos.leave(a.tab); for (const m of [this.seen, this.kept, this.made, this.writing, this.intents]) m.delete(a.tab); await Promise.all([...this.running.keys()].filter(k => k === a.tab || k.startsWith(`${a.tab} `)).map(k => this.#stop(k))); this.matches.leave(a.tab); await Promise.all([this.files.leave(a.tab), this.copies.leave(a.tab)]); return null;
    }
  }

  async #collections(): Promise<DocObject[]> {
    const all = await this.db.listCollections({}, { nameOnly: true, authorizedCollections: true }).toArray();
    const out = all.flatMap((c): DocObject[] => { const kind = KINDS[c.type || "collection"]; return kind && !c.name.startsWith("system.") ? [{ name: c.name, kind }] : []; })
      .sort((x, y) => x.name.localeCompare(y.name));
    this.kinds = new Map(out.map(o => [o.name, o.kind]));
    return out;
  }
  // The server's guess, which costs it nothing. A view and a time series have none.
  async #sizes(): Promise<Record<string, number>> {
    if (!this.kinds.size) await this.#collections();
    const names = [...this.kinds].filter(([, kind]) => kind === "collection").map(([name]) => name).slice(0, 1000), out: [string, number][] = [];
    const one = async (): Promise<void> => { for (let n = names.shift(); n !== undefined; n = names.shift()) try { out.push([n, await this.db.collection(n).estimatedDocumentCount({ maxTimeMS: PLAN_MS })]); } catch { /* not for this user */ } };
    await Promise.all(Array.from({ length: 4 }, one));
    return Object.fromEntries(out);
  }
  async #read(q: DocQuery): Promise<Find> {
    if (typeof q.collection !== "string" || !q.collection) throw new Error("No collection was chosen.");
    if (!this.kinds.has(q.collection)) await this.#collections();
    return readQuery(q, (this.kinds.get(q.collection) || "collection") === "collection");
  }

  // Runs one thing for a tab, instead of what it was doing. It can be stopped by its comment.
  async #run<T>(key: string, fn: (comment: string) => Promise<T>, comment = `OwlShell ${randomUUID()}`): Promise<T> {
    const me = { comment, stopped: false }, before = this.#stop(key);
    this.running.set(key, me);
    try {
      await before;
      if (me.stopped) throw new Stopped();
      const r = await fn(me.comment);
      if (me.stopped) throw new Stopped();
      return r;
    } catch (err) { throw me.stopped || (err instanceof MongoServerError && err.code === 11601) ? new Stopped() : err; }
    finally { if (this.running.get(key) === me) this.running.delete(key); }
  }
  // Letting go of it here would leave it running there.
  async #stop(key: string): Promise<boolean> {
    const it = this.running.get(key);
    if (!it) return false;
    it.stopped = true;
    const admin = this.client.db("admin"), is = [{ "command.comment": it.comment }, { "cursor.originatingCommand.comment": it.comment }];
    // It may be on its way there still, so it is looked for more than once.
    for (let i = 0; i < 20 && this.running.get(key) === it; i++) {
      const ops = await admin.aggregate([{ $currentOp: { allUsers: false } }, { $match: { $or: is } }], { maxTimeMS: PLAN_MS }).toArray();
      await Promise.all(ops.map(o => admin.command({ killOp: 1, op: o.opid as number }).catch(() => { /* it has just ended */ })));
      await new Promise(r => setTimeout(r, 50));
    }
    return true;
  }
  async #stopTab(tab: string): Promise<boolean> { return (await Promise.all([tab, `${tab} count`, `${tab} fields`, `${tab} sample`, `${tab} change`].map(k => this.#stop(k)))).some(Boolean); }
  // What is running for any tab, before the connection goes.
  async stopAll(): Promise<void> { await Promise.allSettled([...this.running.keys()].map(k => this.#stop(k))); }

  // Here, and not in the main process: what is typed by half can take the library a while.
  async #sql(sql: unknown, size: number): Promise<DocSql> {
    if (typeof sql !== "string") throw new Error("That is not SQL.");
    const command = isCommand(sql), t = command ? readFind(sql) : translate(sql), db = `${this.db.databaseName}.`;
    if (!this.kinds.size) await this.#collections();
    if (!command && !this.kinds.has(t.collection) && t.collection.startsWith(db) && this.kinds.has(t.collection.slice(db.length))) t.collection = t.collection.slice(db.length);
    if (!this.kinds.has(t.collection)) {
      const near = [...this.kinds.keys()].find(n => n.toLowerCase() === t.collection.toLowerCase());
      t.notes.unshift(`${t.collection} is not in the list of collections.${near ? ` There is ${near}.` : ""}`);
    }
    const kind = this.kinds.get(t.collection) || "collection";
    if (t.steps) return { ...t, command: stepsText(t.collection, readSteps(t.steps)) };
    return { ...t, command: asMongosh(t.collection, readQuery({ ...t, page: 0, size }, kind === "collection")) };
  }

  // For an agent. What it asks is read by the same parsers as what you type, and has to
  // be on the list of what only reads.
  async #agent(tab: string, sql: string, rows: number): Promise<DocPeek> {
    const key = `${tab} agent`, t = await this.#sql(sql, 100), began = Date.now(), most = rows * PEEK.docBytes;
    if (this.running.has(key)) throw new Error("Your last query is still running.");
    mayRead(t.collection);
    const steps = t.steps ? readSteps(t.steps) : null, f = steps ? null : readQuery({ ...t, page: 0, size: 100 }, false);
    if (steps) onlyReads(steps);
    try {
      return await this.#run(key, async comment => {
        const c = this.db.collection(t.collection), opts = { raw: true, comment, maxTimeMS: PEEK.ms, batchSize: Math.min(rows + 1, 200) }, docs: string[] = [];
        const cursor = steps ? c.aggregate([...pipeOf(steps), { $limit: rows + 1 }], opts)
          : c.find(mapOf(f!.filter) as Document, { ...opts, ...(f!.fields.length ? { projection: mapOf(f!.fields) as unknown as Document } : {}), ...(f!.sort.length ? { sort: mapOf(f!.sort) as Map<string, 1 | -1> } : {}), skip: f!.skip, limit: Math.min(f!.limit ?? rows + 1, rows + 1) });
        let more = false, size = 0;
        try {
          for await (const d of cursor) {
            if (docs.length === rows || size >= most) { more = true; break; }
            const text = told(readDoc(d as unknown as Buffer), most);
            docs.push(text); size += text.length;
          }
        } finally { await cursor.close().catch(() => {}); }
        return { docs, more, ms: Date.now() - began, notes: t.notes };
      });
    } catch (err) { throw err instanceof MongoServerError && err.code === 50 ? new Error(`It took longer than ${PEEK.ms / 1000} seconds and was stopped.`) : err; }
  }
  // Without the filter of a partial one, which has values in it.
  async #indexes(collection: string): Promise<DocIndex[]> {
    if (typeof collection !== "string" || !collection) throw new Error("No collection was chosen.");
    if (!this.kinds.has(collection)) await this.#collections();
    if (this.kinds.get(collection) === "view") return [];
    const all = await this.db.collection(collection).listIndexes({ maxTimeMS: PLAN_MS }).toArray();
    return all.map(i => ({ name: String(i.name), keys: Object.entries(i.key as Record<string, unknown>).map(([name, way]) => ({ name, way: String(way) })), unique: !!i.unique, partial: !!i.partialFilterExpression }));
  }

  async #find(tab: string, q: DocQuery): Promise<DocPage> {
    const f = await this.#read(q), of = JSON.stringify([q.collection, q.filter, q.fields, q.sort, q.size, f.skip, f.limit]), was = this.seen.get(tab);
    const starts = was?.of === of ? was.starts : [{ skip: f.skip, after: null }];
    const start = starts[f.page] || { skip: f.skip + f.page * f.size, after: null }, before = start.skip - f.skip, room = roomOf(f, before), began = Date.now();
    const c = this.db.collection(q.collection), sort = mapOf(f.sort) as Map<string, 1 | -1>, projection = f.fields.length ? { projection: mapOf(f.fields) as unknown as Document } : {};
    if (!room) return { docs: [], more: false, from: before, short: false, ms: 0, plan: null, command: asMongosh(q.collection, f), keys: null };      // to the server 0 is no limit
    const last = f.limit !== null && before + room >= f.limit, ask = last ? room : room + 1;
    return this.#run(tab, async comment => {
      // Asked of what you typed, and not of where this page begins.
      const planning = c.find(mapOf(f.filter) as Document, { ...projection, ...(sort.size ? { sort } : {}), limit: ask, maxTimeMS: PLAN_MS }).explain("queryPlanner").then((e): DocPlan => planOf(e, f), () => null);
      const filter: Sent = start.after ? beyond(f, start.after) : mapOf(f.filter);
      const cursor = c.find(filter as Document, { ...projection, ...(sort.size ? { sort } : {}), ...(start.after ? {} : { skip: start.skip }), limit: ask, batchSize: Math.min(ask, 500), raw: true, comment, maxTimeMS: FIND_MS });
      const docs: Buffer[] = [];
      let more = false, bytes = 0;
      try {
        for await (const d of cursor) {
          const b = d as unknown as Buffer;
          if (docs.length === room || (docs.length && bytes + b.length > FULL)) { more = true; break; }
          docs.push(Buffer.from(b)); bytes += b.length;                // its own, or it keeps the whole answer
        }
      } finally { await cursor.close().catch(() => {}); }
      const read = docs.map(readDoc), ms = Date.now() - began;
      if (more) {
        const end = f.way ? read.at(-1)!.find(x => x.name === "_id")?.value : undefined;
        starts[f.page + 1] = { skip: start.skip + docs.length, after: end && end.t !== "undefined" ? end : null };
      }
      const each = Math.max(60, Math.floor(200000 / Math.max(1, docs.length)));
      const plan = await planning, whole = !f.fields.length && (this.kinds.get(q.collection) || "collection") === "collection";
      const keysOf = (all: Field[][]): string[] | null => (whole && all.every(d => d.some(x => x.name === "_id")) ? all.map(keyOf) : null);
      if (this.running.get(tab)?.comment === comment) this.seen.set(tab, { of, starts, docs });
      return { docs: read.map(d => shownOf({ t: "object", v: d }, { left: Math.min(1500, each) })), more, from: before, short: more && docs.length < room, ms, plan, command: asMongosh(q.collection, f), keys: keysOf(read) };
    });
  }
  async #count(tab: string, q: DocQuery): Promise<{ count: number }> {
    const f = await this.#read(q);
    return this.#run(`${tab} count`, async comment => {
      const [r] = await this.db.collection(q.collection).aggregate([{ $match: mapOf(f.filter) }, ...(f.skip ? [{ $skip: f.skip }] : []), ...(f.limit !== null ? [{ $limit: f.limit }] : []), { $count: "n" }] as Document[], { comment, maxTimeMS: COUNT_MS }).toArray();
      return { count: Number(r?.n || 0) };
    });
  }

  // ---- steps. What comes out has no order of its own, and is worked out again each
  // time. So it is kept here, and the pages are of that.
  async #steps(tab: string, q: DocSteps, page: number, size: number, again: boolean): Promise<DocPage> {
    if (typeof q?.collection !== "string" || !q.collection) throw new Error("No collection was chosen.");
    if (!SIZES.some(n => n === size) || !Number.isSafeInteger(page) || page < 0) throw new Error("That is not a page.");
    const steps = readSteps(q.steps), of = JSON.stringify([q.collection, stepsText(q.collection, steps)]), began = Date.now(), end = steps.at(-1);
    if (writes(end)) throw new Error(`${end!.op} writes to a collection, so it is not run from here. Open it as steps.`);
    let m = this.made.get(tab);
    if (again || m?.of !== of) {
      this.made.delete(tab); this.seen.delete(tab);
      m = await this.#run(tab, async comment => {
        const cursor = this.db.collection(q.collection).aggregate(pipeOf(steps), { raw: true, comment, maxTimeMS: COUNT_MS, batchSize: 1000 }), docs: Buffer[] = [];
        let bytes = 0, capped = false;
        try {
          for await (const d of cursor) {
            const b = d as unknown as Buffer;
            if (docs.length === MOST || (docs.length && bytes + b.length > FULL)) { capped = true; break; }
            docs.push(Buffer.from(b)); bytes += b.length;
          }
        } finally { await cursor.close().catch(() => {}); }
        const made = { of, docs, capped, ms: Date.now() - began };
        if (this.running.get(tab)?.comment === comment) this.made.set(tab, made);
        return made;
      });
    }
    const from = page * size, docs = m.docs.slice(from, from + size), each = Math.max(60, Math.floor(200000 / Math.max(1, docs.length)));
    this.seen.set(tab, { of, starts: [], docs });
    return { docs: docs.map(d => shownOf({ t: "object", v: readDoc(d) }, { left: Math.min(1500, each) })), more: from + docs.length < m.docs.length, from, short: false, ms: m.ms, plan: null, command: stepsText(q.collection, steps), keys: null, total: m.docs.length, ...(m.capped ? { capped: true as const } : {}) };
  }
  // A few documents after each step. One that takes too long, or is wrong, ends it there.
  async #sample(tab: string, q: DocSteps): Promise<{ start: DocNode[]; steps: DocSample[] }> {
    if (typeof q?.collection !== "string" || !q.collection || !Array.isArray(q.steps)) throw new Error("No collection was chosen.");
    return this.#run(`${tab} sample`, async comment => {
      const out: DocSample[] = [], on: Step[] = [];
      let wait = false;
      for (const [i, s] of q.steps.entries()) {
        if (s.off) { out.push({ off: true }); continue; }
        if (wait) { out.push({ wait: true }); continue; }
        try {
          const step = readStep(s, i);
          if (writes(step)) { targetOf(step, this.db.databaseName); if (q.steps.slice(i + 1).some(x => !x.off)) throw new Error(`${step.op} has to be the last step.`); out.push({ writes: true }); continue; }
          on.push(step);
          const got = await this.db.collection(q.collection).aggregate([...sampled(on, SAMPLE), { $limit: 4 }], { raw: true, comment, maxTimeMS: PLAN_MS }).toArray();
          out.push({ docs: got.slice(0, 3).map(d => shownOf({ t: "object", v: readDoc(Buffer.from(d as unknown as Buffer)) }, { left: 300 }, 200, 20)), more: got.length > 3 });
        } catch (err) {
          if (this.running.get(`${tab} sample`)?.comment !== comment) throw err;          // stopped, or asked again
          const w = this.words(err);
          out.push({ error: err instanceof MongoServerError && err.code === 50 ? "The sample took too long. Run may still work." : w.error, at: w.typed?.at ?? -1 });
          wait = true;
        }
      }
      const start = await this.db.collection(q.collection).find({}, { raw: true, limit: 3, comment, maxTimeMS: PLAN_MS }).toArray().catch(() => []);
      return { start: start.map(d => shownOf({ t: "object", v: readDoc(Buffer.from(d as unknown as Buffer)) }, { left: 300 }, 200, 20)), steps: out };
    });
  }
  // What would be written over. It is kept, and run by its number, as a Save is.
  async #target(tab: string, q: DocSteps): Promise<DocWrite> {
    if (typeof q?.collection !== "string" || !q.collection) throw new Error("No collection was chosen.");
    const steps = readSteps(q.steps), end = steps.at(-1);
    if (!writes(end)) throw new Error("These steps write nothing.");
    const t = targetOf(end!, this.db.databaseName);
    await this.#canWrite();
    const db = t.database === this.db.databaseName ? this.db : this.client.db(t.database);
    const [is] = await db.listCollections({ name: t.collection }, { nameOnly: true }).toArray(), there = is ? KINDS[is.type || "collection"] || "collection" : null;
    if (there === "view") throw new Error(`${t.collection} is a view, and nothing can be written to one.`);
    const count = there === "collection" ? await db.collection(t.collection).estimatedDocumentCount({ maxTimeMS: PLAN_MS }).catch(() => null) : null, id = ++this.ids;
    this.writing.set(tab, { id, collection: q.collection, steps, merge: t.how === "merge" });
    return { id, ...t, there, count, command: stepsText(q.collection, steps) };
  }
  async #write(tab: string, id: number): Promise<{ written: true; ms: number } | { unsure: string }> {
    const w = this.writing.get(tab), began = Date.now();
    if (!w || w.id !== id) throw new Error("That is not what was shown last. Look at it again.");
    this.writing.delete(tab);                      // never twice
    const some = w.merge ? " Some documents may be written already." : " The collection is as it was.";
    try { await this.#run(tab, comment => this.db.collection(w.collection).aggregate(pipeOf(w.steps), { comment }).toArray()); }
    catch (err) {
      const said = this.words(err);
      if (err instanceof MongoNetworkError) return { unsure: said.error };
      throw err instanceof Stopped ? new Error(`Stopped.${some}`) : new Error(`${said.error}${w.merge ? some : ""}`);
    }
    return { written: true, ms: Date.now() - began };
  }
  async #canWrite(): Promise<Document> {
    const hello = await this.client.db("admin").command({ hello: 1 });
    if (hello.setName && !hello.isWritablePrimary) throw new Error(`This server only follows another one. ${hello.primary ? `Changes go to ${String(hello.primary)}.` : "Changes go to the one it follows."}`);
    return hello;
  }

  // ---- how a collection is made
  async #intend(tab: string, w: DocWish, look: boolean): Promise<DocPlanned> {
    if (look) { this.intents.delete(tab); await this.#canWrite(); }
    return this.#run(`${tab} change`, async comment => {
      const { intent, planned } = await intend(this.db, w, look, comment);
      if (look) this.intents.set(tab, intent);
      return planned;
    });
  }
  async #carry(tab: string, id: number): Promise<{ ms: number; gone?: number } | { unsure: string }> {
    const i = this.intents.get(tab), began = Date.now();
    if (!i || !id || i.id !== id) throw new Error("That is not what was shown last. Look at it again.");
    this.intents.delete(tab);                      // never twice
    const some = "delete" in i.run ? " Some documents may be gone already." : "";
    try { const r = await this.#run(`${tab} change`, comment => carry(this.db, i, comment)); this.kinds.clear(); return { ms: Date.now() - began, ...r }; }
    catch (err) {
      if (err instanceof MongoNetworkError) return { unsure: this.words(err).error };
      throw err instanceof Stopped ? new Error(`Stopped.${some}`) : err;
    }
  }

  // ---- changing them. What was changed is held by the window, as bytes it only gives
  // back: so it is still there when the connection was lost.
  #draft(tab: string, of: { doc: number } | { was: string | null; now: string } | null, op: DocOp | null): DocDraft {
    const was = !of ? null : "doc" in of ? this.#doc(tab, of.doc) : of.was === null ? null : unpack(of.was), before = !of ? null : "doc" in of ? was : unpack(of.now);
    let now = before;
    if (op) try { now = change(was, before, op); }
    catch (err) { throw op.do === "json" && err instanceof Unread ? new Error(`Line ${op.text.slice(0, err.at).split("\n").length}: ${err.message}`) : err; }
    if (!now) throw new Error("There is nothing in it.");
    return { was: was && pack(was), now: pack(now), node: shownOf(merged(was, now), { left: 3000 }), same: !!was && Buffer.compare(writeDoc(was), writeDoc(now)) === 0, id: writeValue(idOf(now)).slice(0, 200), key: keyOf(now) };
  }
  // To change it as text. A copy, and a new one, get an _id of their own.
  #json(tab: string, of: { doc: number } | { now: string } | null, copy: boolean): { text: string } {
    let d: Field[];
    if (of) d = "doc" in of ? this.#doc(tab, of.doc) : unpack(of.now);
    else {
      // What every one on this page has, with nothing in it yet.
      const START: Partial<Record<Bson["t"], Bson>> = { string: { t: "string", v: "" }, int: { t: "int", v: 0 }, long: { t: "long", v: "0" }, double: { t: "double", v: 0 }, bool: { t: "bool", v: false }, array: { t: "array", v: [] }, object: { t: "object", v: [] } };
      d = fieldsOf((this.seen.get(tab)?.docs || []).slice(0, 100).map(readDoc)).fields.filter(f => f.path.length === 1 && f.n === f.of).map(f => ({ name: f.path[0]!, value: START[f.types[0]!.t as Bson["t"]] || { t: "null" } }));
    }
    if (copy || !of) d = d.filter(f => f.name !== "_id");
    return { text: writeValue({ t: "object", v: d }, true) };
  }
  async #review(tab: string, c: DocChanges): Promise<DocReview> {
    await this.#collections();
    if ((this.kinds.get(c.collection) || "collection") !== "collection") throw new Error("Only the documents of a collection can be changed.");
    const hello = await this.#canWrite();
    const r = reviewOf(c, !!hello.setName || hello.msg === "isdbgrid");
    this.kept.set(tab, r.kept);
    return r.review;
  }
  async #apply(tab: string, id: number): Promise<DocSaved> {
    const k = this.kept.get(tab);
    if (!k || k.id !== id) throw new Error("That is not what was shown last. Look at the changes again.");
    this.kept.delete(tab);                         // never twice
    return save(this.client, this.db, k, this.words);
  }

  // The server chooses them by chance.
  async #fields(tab: string, collection: string): Promise<DocFields> {
    if (typeof collection !== "string" || !collection) throw new Error("No collection was chosen.");
    return this.#run(`${tab} fields`, async comment => {
      const began = Date.now(), docs: Field[][] = [];
      const cursor = this.db.collection(collection).aggregate([{ $sample: { size: SAMPLE } }], { comment, maxTimeMS: FIND_MS, raw: true, batchSize: 200 });
      let bytes = 0;
      try {
        for await (const d of cursor) {
          const b = d as unknown as Buffer;
          docs.push(readDoc(b));
          if ((bytes += b.length) > FULL) break;
        }
      } finally { await cursor.close().catch(() => {}); }
      return { ...fieldsOf(docs), docs: docs.length, ms: Date.now() - began };
    });
  }

  #doc(tab: string, doc: unknown) {
    const b = typeof doc === "number" ? this.seen.get(tab)?.docs[doc] : undefined;
    if (!b) throw new Error("That document is not on screen any more.");
    return readDoc(b);
  }
  #open(tab: string, doc: unknown, path: unknown, from: unknown): DocNode {
    return shownOf(valueAt(this.#doc(tab, doc), path), { left: 3000 }, TEXT, 200, typeof from === "number" && from > 0 ? Math.floor(from) : 0);
  }
  #inDraft(d: { was: string | null; now: string }, path: number[]): Bson { return valueAt([{ name: "", value: merged(d.was === null ? null : unpack(d.was), unpack(d.now)) }], [0, ...path]); }
  #text(tab: string, doc: number | { was: string | null; now: string }, path: number[]): { text: string } {
    // A whole one without the fields that go.
    const x = typeof doc !== "object" ? valueAt(this.#doc(tab, doc), path) : path.length ? this.#inDraft(doc, path) : { t: "object" as const, v: unpack(doc.now) };
    return { text: x.t === "string" && Array.isArray(path) && path.length ? x.v : writeValue(x, true) };
  }
}
