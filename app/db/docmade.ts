// How a collection is made: its indexes, its rules, and itself. As with a Save, what
// is shown is made once, kept, and run by its number. What it would do to the
// documents that are there is looked up first.
import { MongoServerError, type Db, type Document } from "mongodb";
import { readDoc, writeDoc, type Bson, type Field } from "./bson.ts";
import { mapOf, Mistyped, part } from "./mongofind.ts";
import { writeValue } from "./mongosh.ts";
import type { DocMade, DocObject, DocPlanned, DocWish } from "../types/db.ts";

const LOOK_MS = 60000, SHORT_MS = 5000, SOME = 5;
export interface Intent { id: number; collection: string; uuid: string | null; run: Document; rules?: string }      // rules: what they were, to see if somebody changed them
const obj = (v: Field[]): Bson => ({ t: "object", v }), get = (d: Field[] | undefined, name: string): Bson | undefined => d?.find(f => f.name === name)?.value;
const inside = (x: Bson | undefined): Field[] => (x?.t === "object" ? x.v : []);
const textOf = (x: Bson | undefined): string | null => (x?.t === "string" ? x.v : null);
const numberOf = (x: Bson | undefined): number | null => (x?.t === "int" || x?.t === "double" ? x.v : x?.t === "long" ? Number(x.v) : null);
const yes = (x: Bson | undefined): boolean => x?.t === "bool" ? x.v : !!numberOf(x);
const raw = (d: unknown): Field[] => readDoc(Buffer.from(d as Buffer));
export const on = (name: string): string => `db.getCollection(${JSON.stringify(name)})`;

export const wrongName = (name: string): string | undefined => (/[$\0]/.test(name) || name.startsWith("system.") || name.startsWith(".") ? "A name cannot have a $ in it, or begin with a dot or with system." : undefined);
export async function infoOf(db: Db, name: string): Promise<{ kind: string; uuid: string | null; options: Field[] } | null> {
  const [d] = await db.listCollections({ name }, { raw: true } as Document).toArray();
  if (!d) return null;
  const f = raw(d), id = get(inside(get(f, "info")), "uuid");
  return { kind: textOf(get(f, "type")) || "collection", uuid: id ? writeValue(id) : null, options: inside(get(f, "options")) };
}
// Rules are a JSON Schema as a rule, and may be any filter.
function rulesOf(options: Field[]): NonNullable<DocMade["rules"]> {
  const v = inside(get(options, "validator")), schema = v.length === 1 && v[0]!.name === "$jsonSchema";
  return { text: v.length ? writeValue(schema ? v[0]!.value : obj(v), true) : "", filter: v.length > 0 && !schema, action: textOf(get(options, "validationAction")) || "error", level: textOf(get(options, "validationLevel")) || "strict" };
}
export async function madeOf(db: Db, name: string): Promise<DocMade> {
  const i = await infoOf(db, name);
  if (!i) throw new Error(`${name} is not there any more.`);
  if (i.kind === "view") throw new Error("A view has no indexes and no rules of its own.");
  const c = db.collection(name), all = (await c.listIndexes({ raw: true, maxTimeMS: SHORT_MS } as Document).toArray()).map(raw);
  // Not every user may see these two.
  const used = new Map((await c.aggregate([{ $indexStats: {} }], { maxTimeMS: SHORT_MS }).toArray().catch((): Document[] => [])).map(x => [String(x.name), { n: Number(x.accesses?.ops ?? 0), since: x.accesses?.since instanceof Date ? x.accesses.since.getTime() : 0 }]));
  const [size] = await c.aggregate([{ $collStats: { storageStats: {} } }, { $project: { i: "$storageStats.indexSizes" } }], { maxTimeMS: SHORT_MS }).toArray().catch((): Document[] => []);
  const indexes = all.map(f => {
    const n = textOf(get(f, "name")) || "", partial = get(f, "partialFilterExpression"), bytes = (size?.i as Record<string, unknown> | undefined)?.[n];
    // One for words keeps its fields apart.
    const keys = inside(get(f, "key")).flatMap(k => (k.name === "_fts" ? inside(get(f, "weights")).map(w => ({ name: w.name, value: { t: "string", v: "text" } as Bson })) : k.name === "_ftsx" ? [] : [k]));
    return { name: n, keys: writeValue(obj(keys)), unique: yes(get(f, "unique")), sparse: yes(get(f, "sparse")), hidden: yes(get(f, "hidden")), expires: numberOf(get(f, "expireAfterSeconds")), partial: partial ? writeValue(partial) : null, used: used.get(n) || null, bytes: typeof bytes === "number" ? bytes : null };
  });
  return { indexes, rules: i.kind === "collection" ? rulesOf(i.options) : null, capped: yes(get(i.options, "capped")) ? { bytes: numberOf(get(i.options, "size")) || 0 } : null };
}

export const tooLate = (err: unknown): boolean => err instanceof MongoServerError && err.code === 50;
let next = 0;
// `look`: also what it does to the documents, which can take a while. Without it there is
// only the command, and nothing that could be run.
export async function intend(db: Db, w: DocWish, look: boolean, comment: string): Promise<{ intent: Intent; planned: DocPlanned }> {
  if (typeof w?.collection !== "string" || !w.collection) throw new Error(w?.do === "create" ? "Give it a name." : "No collection was chosen.");
  const name = w.collection, c = db.collection(name), opts = { comment, maxTimeMS: LOOK_MS };
  const info = await infoOf(db, name);
  if (w.do !== "create" && !info) throw new Error(`${name} is not there any more.`);
  const give = (run: Document, command: string, more: Partial<DocPlanned> = {}, rules?: string) => {
    const id = look ? ++next : 0;
    return { intent: { id, collection: name, uuid: info?.uuid ?? null, run, ...(rules === undefined ? {} : { rules }) }, planned: { id, command, ...more } };
  };
  // Counted, or the server's guess where that takes too long.
  const count = async (filter: Document): Promise<number> => { const [r] = await c.aggregate([{ $match: filter }, { $count: "n" }], opts).toArray(); return Number(r?.n || 0); };
  const all = async (): Promise<Pick<DocPlanned, "count" | "guess">> => {
    try { const [r] = await c.aggregate([{ $count: "n" }], { comment, maxTimeMS: SHORT_MS }).toArray(); return { count: Number(r?.n || 0) }; }
    catch (err) { if (!tooLate(err)) throw err; return { count: await c.estimatedDocumentCount({ comment, maxTimeMS: SHORT_MS }).catch(() => null), guess: true }; }
  };
  switch (w.do) {
    case "create": {
      const no = wrongName(name);
      if (no) throw new Error(no);
      if (info) throw new Error(`There is a ${info.kind === "view" ? "view" : "collection"} called ${name} already.`);
      const o: Field[] = [];
      if (w.kind === "capped") {
        const mb = Number(w.mb);
        if (!(mb > 0) || mb > 1e6) throw new Error("Give its size, from 1 MB up.");
        const bytes = Math.ceil(mb * 1048576);
        o.push({ name: "capped", value: { t: "bool", v: true } }, { name: "size", value: bytes > 0x7fffffff ? { t: "long", v: String(bytes) } : { t: "int", v: bytes } });
      } else if (w.kind === "timeseries") {
        const time = w.time.trim(), meta = w.meta.trim();
        if (!time) throw new Error("Name the field with the time.");
        if ([time, meta].some(x => /[.$]/.test(x))) throw new Error("The name of such a field cannot have a dot or a $ in it.");
        if (time === meta || meta === "_id" || time === "_id") throw new Error("The time and what it is about have to be two fields, and not _id.");
        o.push({ name: "timeseries", value: obj([{ name: "timeField", value: { t: "string", v: time } }, ...(meta ? [{ name: "metaField", value: { t: "string" as const, v: meta } }] : [])]) });
      }
      return give({ create: name, ...Object.fromEntries(mapOf(o)) }, `db.createCollection(${JSON.stringify(name)}${o.length ? `, ${writeValue(obj(o))}` : ""});`);
    }
    case "index": {
      const keys = part("keys", w.keys), only = part("partial", w.partial);
      if (!keys.length) throw new Mistyped("keys", "Say which fields, such as { status: 1, price: -1 }.", -1);
      for (const k of keys) if (!(k.value.t === "string" || Math.abs(numberOf(k.value) || 0) === 1)) throw new Mistyped("keys", `Write 1 or -1 after ${k.name}, or a kind such as "text".`, -1);
      const ttl = w.expires, plain = keys.every(k => k.value.t !== "string" && !k.name.includes("$**"));
      if (ttl !== null) {
        if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > 0x7fffffff) throw new Error("Documents can go after 0 seconds up to about 68 years.");
        if (keys.length !== 1 || !plain || keys[0]!.name === "_id") throw new Error("To delete documents by their age, the index has to be on one field with a date, and not _id.");
      }
      const called = keys.map(k => `${k.name}_${k.value.t === "string" ? k.value.v : numberOf(k.value)}`).join("_");
      const o: Field[] = [...(w.unique ? [{ name: "unique", value: { t: "bool" as const, v: true } }] : []), ...(ttl !== null ? [{ name: "expireAfterSeconds", value: { t: "int" as const, v: ttl } }] : []), ...(only.length ? [{ name: "partialFilterExpression", value: obj(only) }] : [])];
      const run = { createIndexes: name, indexes: [new Map<string, unknown>([["name", called], ["key", mapOf(keys)], ...mapOf(o)])] }, command = `${on(name)}.createIndex(${writeValue(obj(keys))}${o.length ? `, ${writeValue(obj(o))}` : ""});`;
      if (!look) return give(run, command);
      const within = only.length ? [mapOf(only)] : [], more: Partial<DocPlanned> = {};
      if (ttl !== null) try { more.goes = await count(new Map([["$and", [...within, new Map([[keys[0]!.name, new Map([["$lt", new Date(Date.now() - ttl * 1000)]])]])]]]) as unknown as Document); }
      catch (err) { if (!tooLate(err)) throw err; more.goes = null; }
      if (w.unique && plain) try { more.doubles = await doublesOf(db, name, keys.map(k => k.name), within as unknown as Document[], opts); }
      catch (err) { if (!tooLate(err)) throw err; more.doubles = null; }
      return give(run, command, more);
    }
    case "dropIndex": {
      if (w.name === "_id_") throw new Error("The index on _id always stays.");
      const i = look ? (await madeOf(db, name)).indexes.find(x => x.name === w.name) : undefined;
      if (look && !i) throw new Error(`The index ${w.name} is not there any more.`);
      return give({ dropIndexes: name, index: w.name }, `${on(name)}.dropIndex(${JSON.stringify(w.name)});`, i ? { index: i } : {});
    }
    case "rules": {
      const rules = part("rules", w.text), was = rulesOf(info!.options);
      if (info!.kind !== "collection") throw new Error("Only a collection has rules.");
      if (JSON.stringify([was.text, was.action]) !== JSON.stringify([w.was.text, w.was.action])) throw new Error("Somebody else changed these rules since you opened them. Copy yours, and read them again.");
      if (!["error", "warn", "errorAndLog"].includes(w.action)) throw new Error("Choose what happens to a document that breaks them.");
      const check = !rules.length ? [] : was.filter ? rules : [{ name: "$jsonSchema", value: obj(rules) }];
      const more: Partial<DocPlanned> = { level: was.level };
      if (look && check.length) {
        const not = new Map([["$nor", [mapOf(check)]]]) as unknown as Document;
        try {
          const n = await count(not), some = n ? await c.find(not, { ...opts, raw: true, limit: SOME, projection: { _id: 1 } }).toArray() : [];
          more.breaks = { count: n, some: some.map(d => { const id = get(raw(d), "_id"); return id ? writeValue(id).slice(0, 200) : "(no _id)"; }) };
        } catch (err) { if (!tooLate(err)) throw err; more.breaks = null; }
      }
      return give({ collMod: name, validator: mapOf(check), validationAction: w.action }, `db.runCommand(${writeValue(obj([{ name: "collMod", value: { t: "string", v: name } }, { name: "validator", value: obj(check) }, { name: "validationAction", value: { t: "string", v: w.action } }]), true)});`, more, look ? validatorOf(info!.options) : undefined);
    }
    case "empty":
      if (info!.kind === "view") throw new Error("A view has no documents of its own.");
      return give({ delete: name, deletes: [{ q: {}, limit: 0 }] }, `${on(name)}.deleteMany({});`, look ? await all() : {});
    case "drop": {
      const views = !look ? [] : (await db.listCollections({ type: "view" }).toArray()).filter(v => reads(v as Document, name)).map(v => v.name);
      return give({ drop: name }, `${on(name)}.drop();`, look ? { ...(info!.kind === "view" ? {} : await all()), ...(views.length ? { views } : {}) } : {});
    }
    default: throw new Error("That is not something to do.");
  }
}
const validatorOf = (o: Field[]): string => Buffer.from(writeDoc(["validator", "validationAction", "validationLevel"].flatMap(n => o.filter(f => f.name === n)))).toString("base64");
// A view on it, or one that brings it in on the way.
function reads(v: Document, name: string): boolean {
  const o = v.options as Document | undefined, within = (x: unknown): boolean => Array.isArray(x) ? x.some(within) : !!x && typeof x === "object" && Object.entries(x).some(([k, y]) => ((k === "from" || k === "coll" || k === "$unionWith") && y === name) || within(y));
  return o?.viewOn === name || within(o?.pipeline);
}
// Which values more than one document has. A list counts by each of its items, and what
// is missing counts as null, as they do in the index.
export async function doublesOf(db: Db, name: string, fields: string[], within: Document[], opts: Document): Promise<NonNullable<DocPlanned["doubles"]>> {
  if (fields.some(f => f.split(".").some(p => /^\d+$/.test(p) || p.startsWith("$")))) return null as never;
  const key = Object.fromEntries(fields.map((_, i) => [`k${i}`, `$k${i}`]));
  const of = [...(within.length ? [{ $match: within[0] }] : []), { $project: Object.fromEntries(fields.map((f, i) => [`k${i}`, `$${f}`])) },
    ...fields.map((_, i) => ({ $unwind: { path: `$k${i}`, preserveNullAndEmptyArrays: true } })), { $project: Object.fromEntries(fields.map((_, i) => [`k${i}`, { $ifNull: [`$k${i}`, null] }])) },
    { $group: { _id: { d: "$_id", ...key } } }, { $group: { _id: Object.fromEntries(fields.map((_, i) => [`k${i}`, `$_id.k${i}`])), n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }];
  const [r] = await db.collection(name).aggregate([...of, { $sort: { n: -1 } }, { $group: { _id: null, count: { $sum: 1 }, some: { $firstN: { n: SOME, input: { k: "$_id", n: "$n" } } } } }], { ...opts, raw: true }).toArray();
  if (!r) return { count: 0, some: [] };
  const d = raw(r), some = get(d, "some");
  return { count: numberOf(get(d, "count")) || 0, some: some?.t === "array" ? some.v.map(x => { const k = inside(get(inside(x), "k")); return { key: k.map((f, i) => `${fields[i]}: ${writeValue(f.value).slice(0, 200)}`).join(", "), n: numberOf(get(inside(x), "n")) || 0 }; }) : [] };
}

export async function carry(db: Db, i: Intent, comment: string): Promise<{ gone?: number }> {
  const info = await infoOf(db, i.collection);
  if ((info?.uuid ?? null) !== i.uuid) throw new Error(i.uuid || !info ? `${i.collection} is not the one you looked at any more. Look at it again.` : `There is something called ${i.collection} already.`);
  if (i.rules !== undefined && validatorOf(info!.options) !== i.rules) throw new Error("Somebody else changed these rules in the meantime. Look at it again.");
  const r = await db.command({ ...i.run, comment });
  const wrong = (r.writeErrors as { errmsg?: string }[] | undefined)?.[0];
  if (wrong) throw new Error(wrong.errmsg || "The server refused it.");
  return "delete" in i.run ? { gone: Number(r.n || 0) } : {};
}
