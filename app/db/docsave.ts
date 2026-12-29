// Saving documents that were changed. What is shown is what runs: it is made once,
// kept, and run by its number. Each document is read again first, and nothing is
// written over a change that you have not seen.
import { MongoError, MongoNetworkError, MongoServerError, type ClientSession, type Collection, type Db, type Document, type MongoClient } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "./bson.ts";
import { at, clashOf, idOf, pack, planOf, rebase, sendable, unpack, type Plan } from "./docedit.ts";
import { toSend } from "./mongofind.ts";
import { writeValue } from "./mongosh.ts";
import type { DocChanges, DocReview, DocSaved } from "../types/db.ts";
import type { Said } from "./link.ts";

const SAVE_MS = 60000, MOST = 5000;
const SIMPLE = { locale: "simple" };       // or "a" is taken for "A", where the collection says so
type Job = { key: string; id: Bson; was: Field[]; now: Field[] | null; plan: Plan | null } | { key: string; id: Bson; add: Field[] };
export interface Kept { id: number; collection: string; atomic: boolean; jobs: Job[] }
let next = 0;

const text = (v: Bson): string => writeValue(v, true), obj = (v: Field[]): Bson => ({ t: "object", v }), one = (name: string, value: Bson): Field[] => [{ name, value }];
export function reviewOf(c: DocChanges, atomic: boolean): { kept: Kept; review: DocReview } {
  if (typeof c.collection !== "string" || !c.collection || !Array.isArray(c.changed) || !Array.isArray(c.added)) throw new Error("There is nothing to save.");
  if (c.changed.length + c.added.length > MOST) throw new Error(`More than ${MOST.toLocaleString("en")} documents cannot be saved at once.`);
  const jobs = [...c.changed.map((x): Job => { const was = unpack(x.was), now = x.now === null ? null : unpack(x.now); return { key: String(x.key), id: idOf(was), was, now, plan: now && planOf(was, now) }; }),
    ...c.added.map((x): Job => { const add = unpack(x.now); return { key: String(x.key), id: idOf(add), add }; })];
  if (!jobs.length) throw new Error("There is nothing to save.");
  const on = `db.getCollection(${JSON.stringify(c.collection)})`;
  const commands = jobs.map(j => {
    const id = `{ _id: ${writeValue(j.id)} }`;
    if ("add" in j) { sendable(j.add); return `${on}.insertOne(${text(obj(j.add))});`; }
    if (!j.plan) return `${on}.deleteOne(${id});`;
    if ("whole" in j.plan && odd(j.plan.whole)) { sendable(j.plan.whole); return `${on}.updateOne(${id}, [{ $replaceWith: { $literal: ${text(obj(j.plan.whole))} } }]);`; }
    if ("whole" in j.plan) { sendable(j.plan.whole); return `${on}.replaceOne(${id}, ${text(obj(j.plan.whole))});`; }
    return `${on}.updateOne(${id}, ${text(obj(updateOf(j.plan)))});`;
  });
  const kept = { id: ++next, collection: c.collection, atomic, jobs };
  return { kept, review: { id: kept.id, commands, atomic } };
}
// A plain replacement refuses a name that begins with $, and fills in an empty timestamp.
const odd = (d: Field[]): boolean => d.some(f => f.name.startsWith("$") || (f.value.t === "timestamp" && !f.value.s && !f.value.i));
function updateOf(p: Exclude<Plan, { whole: Field[] }>): Field[] {
  sendable(p.set);
  return [...(p.set.length ? one("$set", obj(p.set)) : []), ...(p.unset.length ? one("$unset", obj(p.unset.map(name => ({ name, value: { t: "string", v: "" } })))) : [])];
}
// It can only be the document that was read just now. Of a whole one all has to be
// the same, and else what is about to change.
function filterOf(j: Exclude<Job, { add: Field[] }>, there: Field[]): Document {
  const f = new Map<string, unknown>([["_id", new Map([["$eq", toSend(j.id)]])]]);
  if (!j.plan || "whole" in j.plan) { f.set("$expr", new Map([["$eq", ["$$ROOT", new Map([["$literal", sendable(there)]])]]])); return f as unknown as Document; }
  for (const g of j.plan.guards) { const v = at(there, g); f.set(g.join("."), v === undefined ? new Map([["$exists", false]]) : new Map([["$eq", toSend(v)]])); }
  return f as unknown as Document;
}

class Clash extends Error { all: { key: string; there: Field[] | null; paths: string[][] }[]; constructor(all: Clash["all"]) { super("Changed by somebody else."); this.all = all; } }
const label = (err: unknown, name: string): boolean => err instanceof MongoError && err.hasErrorLabel(name);
// Sent, and then nobody said what became of it.
const isUnsure = (err: unknown): boolean => err instanceof MongoNetworkError || label(err, "UnknownTransactionCommitResult") || (err instanceof MongoError && err.name === "MongoWriteConcernError");

export async function save(client: MongoClient, db: Db, k: Kept, words: (err: unknown) => Said): Promise<DocSaved> {
  const c: Collection<Document> = db.collection(k.collection), done: string[] = [];
  const read = async (id: Bson, session?: ClientSession): Promise<Field[] | null> => {
    const cursor = c.find(new Map([["_id", new Map([["$eq", toSend(id)]])]]) as unknown as Document, { raw: true, limit: 1, collation: SIMPLE, maxTimeMS: SAVE_MS, ...(session ? { session } : {}) });
    try { for await (const d of cursor) return readDoc(Buffer.from(d as unknown as Buffer)); return null; } finally { await cursor.close().catch(() => {}); }
  };
  const look = async (session?: ClientSession): Promise<Map<Job, Field[]>> => {
    const there = new Map<Job, Field[]>(), bad: Clash["all"] = [];
    for (const j of k.jobs) {
      if ("add" in j) continue;
      const d = await read(j.id, session), paths = d ? clashOf(j.was, j.now, d) : [];
      if (!d || paths.length) bad.push({ key: j.key, there: d, paths }); else there.set(j, d);
    }
    if (bad.length) throw new Clash(bad);
    return there;
  };
  let writing = false;
  const write = async (j: Job, there: Field[] | undefined, session?: ClientSession): Promise<void> => {
    const o = { collation: SIMPLE, maxTimeMS: SAVE_MS, ...(session ? { session } : {}) };
    writing = true;
    if ("add" in j) await c.insertOne(sendable(j.add), { maxTimeMS: SAVE_MS, ...(session ? { session } : {}) });
    else {
      const f = filterOf(j, there!);
      const n = !j.plan ? (await c.deleteOne(f, o)).deletedCount : "whole" in j.plan ? (odd(j.plan.whole) ? await c.updateOne(f, [{ $replaceWith: { $literal: sendable(j.plan.whole) } }], o) : await c.replaceOne(f, sendable(j.plan.whole), o)).matchedCount : (await c.updateOne(f, Object.fromEntries(updateOf(j.plan).map(x => [x.name, toSend(x.value)])), o)).matchedCount;
      // Somebody was there between reading and writing.
      if (n !== 1) { const d = await read(j.id, session); throw new Clash([{ key: j.key, there: d, paths: d ? clashOf(j.was, j.now, d) : [] }]); }
    }
    writing = false;
  };
  const clashes = (err: Clash): DocSaved => ({ clashes: err.all.map(x => {
    const j = k.jobs.find((y): y is Exclude<Job, { add: Field[] }> => y.key === x.key && !("add" in y))!;
    return { key: x.key, paths: x.paths, was: x.there && pack(x.there), now: x.there && j.now ? pack(rebase(j.was, j.now, x.there)) : null };
  }), done });

  if (!k.atomic) {
    try {
      const there = await look();                    // all of them, before the first is written
      for (const j of k.jobs) { await write(j, there.get(j)); done.push(j.key); }
      return { saved: done.length };
    } catch (err) {
      if (err instanceof Clash) return clashes(err);
      return writing && isUnsure(err) ? { unsure: words(err).error, done } : { failed: words(err), done };
    }
  }
  const session = client.startSession();
  let ending = false;
  try {
    session.startTransaction({ readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
    const there = await look(session);
    for (const j of k.jobs) await write(j, there.get(j), session);
    ending = true;
    await session.commitTransaction();
    return { saved: k.jobs.length };
  } catch (err) {
    if (ending && isUnsure(err)) return { unsure: words(err).error, done: [] };
    await session.abortTransaction().catch(() => { /* it ended by itself */ });
    if (err instanceof Clash) return clashes(err);
    // Two at the same moment: the server lets one of them through.
    if (err instanceof MongoServerError && err.code === 112) return { failed: { error: "Somebody else is changing one of these documents right now. Try again in a moment." }, done: [] };
    return { failed: words(err), done: [] };
  } finally { await session.endSession().catch(() => {}); }
}
