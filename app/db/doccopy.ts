// Collections to another place, in the processes of both connections. One reads and the
// other writes, and what goes between them is the documents as bytes. The main process
// asks for one part after another, so it can stop between any two. See doccopyjob.ts.
import { MongoNetworkError, MongoServerError, type Db, type Document } from "mongodb";
import { readDoc, type Bson, type Field } from "./bson.ts";
import { pack, sendable, unpack } from "./docedit.ts";
import { infoOf, on, wrongName } from "./docmade.ts";
import { join, listOf, putInPlace, split } from "./docraw.ts";
import type { DocAsk, Said } from "./link.ts";
import { mapOf } from "./mongofind.ts";
import { writeValue } from "./mongosh.ts";
import type { DocCopyItem, DocCopyPlan, DocCopyWish, DocObject, DocShape } from "../types/db.ts";

const AT_ONCE = 1000, SENT = 8 * 1024 * 1024, LOOK_MS = 60000, SHORT_MS = 5000, SOME = 3;
const KINDS: Record<string, DocObject["kind"] | undefined> = { collection: "collection", timeseries: "timeseries", view: "view" };
const num = (n: number): string => n.toLocaleString("en"), counted = (n: number, w: string): string => `${num(n)} ${w}${n === 1 ? "" : w === "index" ? "es" : "s"}`;
const get = (d: Field[], name: string): Bson | undefined => d.find(f => f.name === name)?.value;
const text = (x: Bson | undefined): string => (x?.t === "string" ? x.v : "");
const without = (d: Field[], ...names: string[]): Field[] => d.filter(f => !names.includes(f.name));
const within = (d: Field[], name: string, change: (v: Field[]) => Field[]): Field[] => d.map(f => (f.name === name && f.value.t === "object" ? { ...f, value: { t: "object", v: change(f.value.v) } } : f));

// What the server says of a collection, without what is its own and not of the collection:
// the version of its library for languages, and how it lays out a time series on the disk.
export const optionsOf = (o: Field[]): Field[] => within(within(without(o, "autoIndexId", "temp"), "collation", c => without(c, "version")), "timeseries", t => without(t, "fixedBucketing"));
// An index without a collation in a collection that has one was made with the plain one.
// Left out, it would get that of the collection. The format of an index for places or for
// words can be too new for an older server, so each makes its own newest one.
export function indexOf(i: Field[], collated: boolean): Field[] {
  const is = (name: string, from: number): string[] => { const v = get(i, name); return (v?.t === "int" || v?.t === "double") && v.v >= from ? [name] : []; };
  const out = within(without(i, "ns", ...is("v", 2), ...is("2dsphereIndexVersion", 4), ...is("textIndexVersion", 4)), "collation", c => without(c, "version"));
  return collated && !get(i, "collation") ? [...out, { name: "collation", value: { t: "object", v: [{ name: "locale", value: { t: "string", v: "simple" } }] } }] : out;
}
const own = (i: Field[]): boolean => { const c = get(i, "clustered"); return text(get(i, "name")) !== "_id_" && !(c?.t === "bool" && c.v); };

type There = Map<string, DocObject["kind"]>;
// What becomes of each. Pure: what is there was looked up before.
export function itemsOf(w: DocCopyWish, shapes: DocShape[], there: There, here: boolean): { items: DocCopyItem[]; no?: string } {
  const one = w.there === "stop";
  let no: string | undefined;
  const all = w.items.map(({ from, to }): DocCopyItem => {
    const s = shapes.find(x => x.name === from), old = there.get(to), item: DocCopyItem = { from, to, kind: s?.kind || "collection", as: "new", note: "", about: s?.about ?? null };
    const skip = (note: string, why: string): DocCopyItem => { if (one) no ??= why; return { ...item, as: "skip", note }; };
    if (!s) return skip("not there any more", `${from} is not there any more.`);
    if (!to) return skip("no name", "Give the collection a name.");
    if (here && from === to) return skip("the same one", w.what === "docs" ? "That is the same collection." : `There is already a collection called ${to} there. Choose another name.`);
    if (unpack(s.options).some(f => f.name === "encryptedFields")) return skip("has encrypted fields, skipped", `${from} has encrypted fields, and those cannot be copied.`);
    if (w.what === "docs") {
      if (s.kind === "view") return skip("a view, skipped", "A view has no documents of its own. Copy everything.");
      if (!old) return skip("not there, skipped", `There is no collection called ${to} there. Copy its indexes and rules too.`);
      if (old === "view") return skip("a view there, skipped", `${to} is a view there, and nothing can be written to one.`);
      if (one && old === "timeseries" && w.same === "replace") return skip("", "Nothing can be replaced in a time series.");
      return !one && w.there === "skip" ? skip("already there, skipped", "") : { ...item, as: "add", note: "adds its documents" };
    }
    if (old) {
      if (one) return skip("", `There is already a ${old === "view" ? "view" : "collection"} called ${to} there. Choose another name${s.kind === "view" || old === "view" ? "" : ", or copy only the documents"}.`);
      return w.what === "both" && w.there === "add" && s.kind !== "view" && old !== "view" ? { ...item, as: "add", note: "adds its documents" } : skip("already there, skipped", "");
    }
    const wrong = wrongName(to);
    return wrong ? skip("cannot have that name", wrong) : { ...item, note: "new" };
  });
  // A view is made after what it reads. One that has nothing to read is left out, and with
  // it those that read it.
  const reads = (i: DocCopyItem): string => text(get(unpack(shapes.find(s => s.name === i.from)!.options), "viewOn"));
  const items = all.filter(i => i.kind !== "view" || i.as === "skip"), made = new Set([...there.keys(), ...items.filter(i => i.as === "new").map(i => i.to)]);
  let views = all.filter(i => i.kind === "view" && i.as !== "skip");
  for (let next = views; next.length;) {
    next = views.filter(i => made.has(reads(i)));
    for (const i of next) { made.add(i.to); items.push({ ...i, note: `view of ${reads(i)}` }); }
    views = views.filter(i => !next.includes(i));
  }
  for (const i of views) { if (one) no ??= `${i.from} reads ${reads(i)}, which is not there. Copy that first.`; items.push({ ...i, as: "skip", note: `reads ${reads(i)}, which is not there, skipped` }); }
  return { items, ...(no ? { no } : items.some(i => i.as !== "skip") ? {} : { no: items.length ? "There is nothing to copy with these choices." : "Choose at least one collection." }) };
}

interface Kept { id: number; wish: DocCopyWish; items: DocCopyItem[]; shapes: DocShape[]; made: { name: string; uuid: string | null; sure: boolean }[]; loose: boolean; begun: boolean }
type CopyAsk = Extract<DocAsk, { what: "copyShapes" | "copyRead" | "copyMore" | "copyPlan" | "copyMake" | "copyCheck" | "copyPut" | "copyEnd" | "copyUndo" }>;
export interface PutAnswer { added: number; replaced: number; skipped: number; failed?: Said; cut?: true }
export interface MoreAnswer { docs: Uint8Array; n: number; over: boolean }

export interface Host {
  db: Db;
  words(err: unknown): Said;
  run<T>(key: string, fn: (comment: string) => Promise<T>): Promise<T>;
  canWrite(): Promise<unknown>;
  changed(): void;                  // what collections there are
}
export class DocCopies {
  #host: Host;
  #reading = new Map<string, { next(): Promise<unknown>; close(): Promise<void> }>();
  #kept = new Map<string, Kept>();
  #ids = 0;
  constructor(host: Host) { this.#host = host; }
  async answer(a: CopyAsk): Promise<unknown> {
    switch (a.what) {
      case "copyShapes": return this.#shapes(a.names);
      case "copyRead": return this.#read(a.tab, a.collection, a.ids);
      case "copyMore": return this.#more(a.tab);
      case "copyPlan": return this.#plan(a.tab, a.wish, a.shapes);
      case "copyMake": return this.#make(...this.#at(a));
      case "copyCheck": return this.#check(this.#at(a)[1], a.docs);
      case "copyPut": return this.#put(...this.#at(a), a.docs);
      case "copyEnd": return this.#end(...this.#at(a), a.tab);
      case "copyUndo": return this.#undo(a.tab);
    }
  }
  async leave(tab: string): Promise<void> {
    const c = this.#reading.get(tab);
    this.#reading.delete(tab); this.#kept.delete(tab);
    await c?.close().catch(() => {});
  }

  // ---- where it comes from
  shapes(names: string[]): Promise<DocShape[]> { return this.#shapes(names); }
  async #shapes(names: string[]): Promise<DocShape[]> {
    const { db } = this.#host, wanted = [...names], out: DocShape[] = [];
    const one = async (): Promise<void> => {
      for (let name = wanted.shift(); name !== undefined; name = wanted.shift()) {
        const i = await infoOf(db, name), kind = i && KINDS[i.kind];
        if (!i || !kind) continue;
        const c = db.collection(name), options = optionsOf(i.options), collated = !!get(options, "collation");
        const indexes = kind === "view" ? [] : (await c.listIndexes({ raw: true, maxTimeMS: SHORT_MS } as Document).toArray()).map(d => readDoc(Buffer.from(d as unknown as Buffer))).filter(own).map(x => pack(indexOf(x, collated)));
        out.push({ name, kind, options: pack(options), indexes, about: kind === "collection" ? await c.estimatedDocumentCount({ maxTimeMS: SHORT_MS }).catch(() => null) : null });
      }
    };
    await Promise.all(Array.from({ length: 4 }, one));
    return names.flatMap(n => out.filter(s => s.name === n));
  }
  async #read(tab: string, collection: string, ids: boolean): Promise<null> {
    await this.#reading.get(tab)?.close().catch(() => {});
    this.#reading.set(tab, this.#host.db.collection(collection).find({}, { raw: true, batchSize: AT_ONCE, ...(ids ? { projection: { _id: 1 } } : {}) }));
    return null;
  }
  async #more(tab: string): Promise<MoreAnswer> {
    const c = this.#reading.get(tab), docs: Buffer[] = [];
    if (!c) throw new Error("Nothing is being read.");
    for (let size = 0; docs.length < AT_ONCE && size < SENT;) {
      const d = await c.next();
      if (!d) { this.#reading.delete(tab); return { docs: join(docs), n: docs.length, over: true }; }
      docs.push(d as Buffer); size += (d as Buffer).length;
    }
    return { docs: join(docs), n: docs.length, over: false };
  }

  // ---- where it goes
  async #plan(tab: string, w: DocCopyWish, shapes: DocShape[]): Promise<DocCopyPlan> {
    const { db } = this.#host, id = ++this.#ids;
    if (this.#kept.get(tab)?.begun) throw new Error("It is still running.");
    this.#kept.delete(tab);
    await this.#host.canWrite();
    const list = await db.listCollections({}, { nameOnly: true, authorizedCollections: true }).toArray();
    const there: There = new Map(list.flatMap(c => { const k = KINDS[c.type || "collection"]; return k ? [[c.name, k] as const] : []; }));
    const { items, no } = itemsOf(w, shapes, there, w.from.group === w.to.group && w.from.database === w.to.database), one = w.there === "stop" ? items[0] : undefined;
    const old = one && there.get(one.to) === "collection" ? await db.collection(one.to).estimatedDocumentCount({ maxTimeMS: SHORT_MS }).catch(() => null) : null;
    const plan: DocCopyPlan = { id, items, commands: "", say: [], old, check: !!one && one.as === "add" && w.same === "stop" && there.get(one.to) === "collection" && one.kind === "collection", ...(no ? { no } : {}) };
    if (no) return plan;
    const work = items.filter(i => i.as !== "skip"), added = work.filter(i => i.as === "add"), fresh = work.filter(i => i.as === "new"), docs = w.what !== "made" && work.some(i => i.kind !== "view");
    plan.commands = work.map(i => this.#text(i, shapes.find(s => s.name === i.from)!, w)).join("\n\n");
    if (docs && fresh.some(i => shapes.find(s => s.name === i.from)!.indexes.length)) plan.say.push("Indexes are made after the documents are in, which is faster.");
    if (added.length) plan.say.push(`The rules ${one ? `of ${one.to}` : "that are"} there hold. A document that breaks them stops the copy.`);
    if (added.length && !one) plan.say.push("Where a collection is there already, a document whose _id is in it is skipped.");
    if (added.some(i => there.get(i.to) === "timeseries")) plan.say.push("A time series does not look at _id, so copying into it again adds the same again.");
    if (docs) plan.say.push("What is changed in the source while it is copied may or may not be in the copy.");
    if (fresh.length) plan.say.push(`If it fails or you stop it, ${one ? "the new collection is" : "the collections that this copy made are"} removed again.`);
    if (added.length) plan.say.push("What was added to a collection that was there stays, also after a stop, and OwlShell says how many. MongoDB cannot take it back.");
    this.#kept.set(tab, { id, wish: w, items, shapes, made: [], loose: true, begun: false });
    return plan;
  }
  #text(i: DocCopyItem, s: DocShape, w: DocCopyWish): string {
    const name = JSON.stringify(i.to), options = unpack(s.options), obj = (v: Field[]): string => writeValue({ t: "object", v });
    if (i.kind === "view") { const rest = without(options, "viewOn", "pipeline"); return `db.createView(${name}, ${JSON.stringify(text(get(options, "viewOn")))}, ${writeValue(get(options, "pipeline") || { t: "array", v: [] })}${rest.length ? `, ${obj(rest)}` : ""});`; }
    const put = w.same === "replace" && i.as === "add" ? "bulkWrite([ { replaceOne: \u2026 } ])" : "insertMany([ \u2026 ])";
    return [...(i.as === "new" ? [`db.createCollection(${name}${options.length ? `, ${obj(options)}` : ""});`] : []),
      ...(w.what === "made" ? [] : [`// ${i.about === null ? "all documents" : `about ${counted(i.about, "document")}`} of ${i.from.replace(/[\r\n]+/g, " ")}, ${num(AT_ONCE)} at a time`, `${on(i.to)}.${put};`]),
      ...(i.as === "new" ? s.indexes.map(x => { const d = unpack(x), key = get(d, "key"); return `${on(i.to)}.createIndex(${key ? writeValue(key) : "{}"}, ${obj(without(d, "key"))});`; }) : [])].join("\n");
  }
  #at(a: { tab: string; id: number; nth: number }): [Kept, DocCopyItem] {
    const k = this.#kept.get(a.tab), i = k?.items[a.nth];
    if (!k || k.id !== a.id || !i || i.as === "skip") throw new Error("That is not what was shown last. Look at it again.");
    k.begun = true;
    return [k, i];
  }
  async #make(k: Kept, i: DocCopyItem): Promise<null> {
    if (i.as !== "new") return null;
    const { db } = this.#host, options = Object.fromEntries(sendable(unpack(k.shapes.find(s => s.name === i.from)!.options)) as unknown as Map<string, unknown>), it = { name: i.to, uuid: null as string | null, sure: false };
    k.made.push(it);
    // When it is cut off, it is not known whether it is there, nor whose it is.
    try { await db.command({ create: i.to, ...options }); it.sure = true; }
    catch (err) { if (err instanceof MongoServerError) k.made.pop(); throw err; }
    finally { this.#host.changed(); }
    it.uuid = (await infoOf(db, i.to))?.uuid ?? null;
    return null;
  }
  // Which of these are there already.
  async #check(i: DocCopyItem, docs: Uint8Array): Promise<{ n: number; some: string[] }> {
    const ids = split(docs).flatMap(d => [...mapOf(readDoc(d)).values()]);
    if (!ids.length) return { n: 0, some: [] };
    const had = await this.#host.db.collection(i.to).find({ _id: { $in: ids } } as Document, { projection: { _id: 1 }, raw: true, maxTimeMS: LOOK_MS, batchSize: AT_ONCE + 1 }).toArray();
    return { n: had.length, some: had.slice(0, SOME).map(d => { const id = get(readDoc(Buffer.from(d as unknown as Buffer)), "_id"); return id ? writeValue(id).slice(0, 200) : ""; }) };
  }
  // Says what went in also when some did not, since that stays.
  async #put(k: Kept, i: DocCopyItem, bytes: Uint8Array): Promise<PutAnswer> {
    const { db } = this.#host, docs = split(bytes), add = i.as === "add", same = !add ? "stop" : k.wish.there === "stop" ? k.wish.same : "skip", replace = same === "replace";
    const send = (loose: boolean) => db.command({ ...(replace ? { update: i.to, updates: listOf("updates", docs.map(putInPlace)) } : { insert: i.to, documents: listOf("documents", docs) }), ordered: same !== "skip",
      // Without the first an empty timestamp becomes the time of now. The other is for what was in there before its rules.
      bypassEmptyTsReplacement: true, ...(loose ? { bypassDocumentValidation: true } : {}) });
    type Answer = { n?: number; upserted?: unknown[]; writeErrors?: { code?: number; errmsg?: string; keyPattern?: Record<string, unknown>; errInfo?: { details?: unknown } }[]; writeConcernError?: { errmsg?: string } };
    let r: Answer;
    try {
      const loose = !add && k.loose && i.kind === "collection" && unpack(k.shapes.find(s => s.name === i.from)!.options).some(f => f.name === "validator");
      // Not everybody may do that. Then the rules hold here as well.
      r = await send(loose).catch(err => { if (!loose || !(err instanceof MongoServerError) || err.code !== 13) throw err; k.loose = false; return send(false); }) as Answer;
    } catch (err) { return { added: 0, replaced: 0, skipped: 0, failed: this.#host.words(err), ...(err instanceof MongoNetworkError ? { cut: true } : {}) }; }
    const n = Number(r.n || 0), fresh = replace ? r.upserted?.length || 0 : n, wrong = r.writeErrors || [];
    const known = same === "skip" ? wrong.filter(e => e.code === 11000 && Object.keys(e.keyPattern || {}).join() === "_id") : [], bad = wrong.find(e => !known.includes(e));
    const failed: Said | undefined = bad ? bad.code === 121 ? { error: `The rules of ${i.to} do not allow a document of ${i.from}.`, detail: JSON.stringify(bad.errInfo?.details ?? null, null, 1).slice(0, 3000) }
      : bad.code === 11000 ? { error: `${i.to} has another document with the same value, where an index allows only one.`, detail: String(bad.errmsg || "") } : { error: String(bad.errmsg || `The server did not take a document of ${i.from}.`) }
      : r.writeConcernError ? { error: "The server took them, but not every member has them yet.", detail: String(r.writeConcernError.errmsg || "") }
      : n + known.length !== docs.length ? { error: `The server took ${num(n)} of ${counted(docs.length, "document")} of ${i.from}.` } : undefined;
    return { added: fresh, replaced: n - fresh, skipped: known.length, ...(failed ? { failed } : {}) };
  }
  async #end(k: Kept, i: DocCopyItem, tab: string): Promise<null> {
    const all = i.as === "new" ? k.shapes.find(s => s.name === i.from)!.indexes.map(x => sendable(unpack(x))) : [];
    if (all.length) await this.#host.run(tab, comment => this.#host.db.command({ createIndexes: i.to, indexes: all, comment }));
    return null;
  }
  // Only what this copy made, and only if it is still that. Answers with what it could not remove.
  async #undo(tab: string): Promise<string[]> {
    const { db } = this.#host, k = this.#kept.get(tab), stays: string[] = [];
    this.#kept.delete(tab);
    for (const m of (k?.made || []).reverse()) try {
      const now = await infoOf(db, m.name);
      if (!now || (m.sure && m.uuid && now.uuid !== m.uuid)) continue;
      if (!m.sure) { stays.unshift(m.name); continue; }
      await db.collection(m.name).drop();
    } catch { stays.unshift(m.name); }
    this.#host.changed();
    return stays;
  }
}
