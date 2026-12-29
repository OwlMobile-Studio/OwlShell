// How two collections are made, side by side, and what makes the second like the first.
// No document is read for the comparing. Before something is changed, those that it would
// touch are counted. It runs in the process of a connection, see docmatchjob.ts.
import { MongoNetworkError, type Db, type Document } from "mongodb";
import type { Bson, Field } from "./bson.ts";
import { sendable, unpack } from "./docedit.ts";
import { doublesOf, infoOf, on, tooLate } from "./docmade.ts";
import type { DocAsk, Said } from "./link.ts";
import { mapOf } from "./mongofind.ts";
import { writeValue } from "./mongosh.ts";
import type { DocMatchPlan, DocMatchStep, DocPart, DocShape } from "../types/db.ts";

const LOOK_MS = 60000, RULES = ["validator", "validationAction", "validationLevel"], SIMPLE: Bson = { t: "object", v: [{ name: "locale", value: { t: "string", v: "simple" } }] };
const get = (d: Field[], name: string): Bson | undefined => d.find(f => f.name === name)?.value;
const without = (d: Field[], ...names: string[]): Field[] => d.filter(f => !names.includes(f.name));
const inside = (x: Bson | undefined): Field[] => (x?.t === "object" ? x.v : []);
const text = (x: Bson | undefined): string => (x?.t === "string" ? x.v : "");
const obj = (v: Field[]): Bson => ({ t: "object", v });
const count = (n: number, w = "document"): string => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;

// ---- what counts as the same
// "any": the order of fields never counts. "exact": it always does, as in a value that a
// document is compared with. "query": only where it is about operators or at the top.
type Order = "any" | "exact" | "query" | "schema";
const SETS = ["required", "enum", "bsonType", "type"];
export function same(x: Bson, order: Order, top = true): Bson {
  // 1 is the same as 1.0 here, and which one it is depends on the program it was typed in.
  if (x.t === "int" || (x.t === "long" && Number.isSafeInteger(Number(x.v)))) return { t: "double", v: Number(x.v) };
  if (x.t === "array") return { t: "array", v: x.v.map(y => same(y, order === "query" ? "query" : order, order === "query")) };
  if (x.t !== "object") return x;
  const out = x.v.map((f): Field => {
    if (order === "query" && f.name === "$jsonSchema") return { ...f, value: same(f.value, "schema") };
    if (order === "schema" && SETS.includes(f.name) && f.value.t === "array") return { ...f, value: { t: "array", v: f.value.v.map(y => same(y, "exact")).sort((a, b) => (writeValue(a) < writeValue(b) ? -1 : 1)) } };
    return { ...f, value: same(f.value, order, false) };
  });
  const free = order === "any" || order === "schema" || (order === "query" && (top || out.every(f => f.name.startsWith("$"))));
  return obj(free ? out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) : out);
}
const key = (x: Bson | undefined, order: Order): string => (x ? writeValue(same(x, order)) : "");
const no = (x: Bson): boolean => (x.t === "bool" && !x.v) || ((x.t === "int" || x.t === "double") && x.v === 0);

const nameOf = (i: Field[]): string => text(get(i, "name"));
// What is left of an index beside its name and its fields. Its format is up to each server.
const restOf = (i: Field[]): Field[] => without(i, "name", "key", "v", "ns", "background", "2dsphereIndexVersion", "textIndexVersion")
  .filter(f => !(["unique", "sparse", "hidden"].includes(f.name) && no(f.value)) && !(f.name === "collation" && writeValue(f.value) === writeValue(SIMPLE)));
const indexKey = (i: Field[]): string => [key(get(i, "key"), "exact"), ...restOf(i).map(f => `${f.name}=${key(f.value, f.name === "partialFilterExpression" ? "query" : "any")}`).sort()].join("\n");
const indexText = (i: Field[]): string => { const k = get(i, "key"), rest = restOf(i); return `${k ? writeValue(k) : "{}"}${rest.length ? `, ${writeValue(obj(rest))}` : ""}`; };

interface Rules { text: string | null; key: string; action: string; level: string; validator: Field[] }
function rulesOf(o: Field[]): Rules {
  const validator = inside(get(o, "validator")), schema = validator.length === 1 && validator[0]!.name === "$jsonSchema";
  return { validator, key: validator.length ? key(obj(validator), "query") : "", text: validator.length ? writeValue(schema ? validator[0]!.value : obj(validator), true) : null, action: text(get(o, "validationAction")) || "error", level: text(get(o, "validationLevel")) || "strict" };
}
const ACTION: Record<string, string> = { error: "is refused", warn: "only a warning in the log", errorAndLog: "is refused, and in the log" };
const LEVEL: Record<string, string> = { strict: "all documents", moderate: "not those that broke them before", off: "none" };
const KIND: Record<DocShape["kind"], string> = { collection: "a collection", timeseries: "a time series", view: "a view" };

export function docParts(a: DocShape, b: DocShape): DocPart[] {
  const out: DocPart[] = [], add = (kind: DocPart["kind"], name: string, here: string | null, there: string | null, is: boolean): void => { out.push({ kind, name, here, there, same: is }); };
  if (a.kind !== b.kind) { add("kind", "", KIND[a.kind], KIND[b.kind], false); return out; }
  const x = unpack(a.options), y = unpack(b.options);
  if (a.kind === "view") {
    const reads = [x, y].map(o => text(get(o, "viewOn"))), steps = [x, y].map(o => { const p = get(o, "pipeline"); return p ? writeValue(p, true) : "[]"; });
    add("reads", "", reads[0]!, reads[1]!, reads[0] === reads[1]);
    add("steps", "", steps[0]!, steps[1]!, steps[0] === steps[1]);
  }
  const mine = a.indexes.map(unpack), theirs = b.indexes.map(unpack);
  for (const n of [...new Set([...mine, ...theirs].map(nameOf))].sort((p, q) => p.localeCompare(q))) {
    const i = mine.find(d => nameOf(d) === n), j = theirs.find(d => nameOf(d) === n);
    add("index", n, i ? indexText(i) : null, j ? indexText(j) : null, !!i && !!j && indexKey(i) === indexKey(j));
  }
  const r = rulesOf(x), s = rulesOf(y);
  if (r.text !== null || s.text !== null) add("rules", "", r.text, s.text, r.key === s.key);
  if (r.text !== null && s.text !== null) {
    add("rules", "when one breaks", ACTION[r.action] || r.action, ACTION[s.action] || s.action, r.action === s.action);
    add("rules", "which are checked", LEVEL[r.level] || r.level, LEVEL[s.level] || s.level, r.level === s.level);
  }
  const skip = [...RULES, "viewOn", "pipeline"];
  for (const n of [...new Set([...x, ...y].map(f => f.name))].filter(v => !skip.includes(v)).sort()) {
    const p = get(x, n), q = get(y, n);
    add("option", n, p ? writeValue(p) : null, q ? writeValue(q) : null, key(p, "any") === key(q, "any"));
  }
  return out;
}

// ---- making the second like the first
interface Todo { step: DocMatchStep; rules?: { to: Rules; was: string }; make?: Field[]; drop?: Field[]; unique?: boolean }
const createText = (c: string, i: Field[]): string => { const k = get(i, "key"); return `${on(c)}.createIndex(${k ? writeValue(k) : "{}"}, ${writeValue(obj(without(i, "key")))});`; };
const dropText = (c: string, i: Field[]): string => `${on(c)}.dropIndex(${JSON.stringify(nameOf(i))});`;
const yes = (x: Bson | undefined): boolean => !!x && !no(x);

// Pure: `a` is the model, and `b` is changed. Those that only one side has are not in it.
export function todosFor(a: DocShape, b: DocShape): { todos: Todo[]; cannot: DocMatchPlan["cannot"] } {
  const todos: Todo[] = [], name = b.name, add = (what: DocMatchStep["what"], index: string, commands: string[], more: Omit<Todo, "step">, notes: string[] = []): void => {
    todos.push({ step: { collection: name, what, name: index, commands, notes, on: what !== "remove" }, ...more });
  };
  const parts = docParts(a, b).filter(p => !p.same), y = unpack(b.options), collated = !!get(y, "collation");
  const cannot = parts.filter(p => !["index", "rules"].includes(p.kind)).map(p => ({ collection: name, what: p.kind === "kind" ? `It is ${p.here} on the one side, and ${p.there} on the other.` : p.kind === "reads" ? "It reads another collection." : p.kind === "steps" ? "Its steps differ." : `${p.name} differs, and is set when a collection is made.` }));
  if (a.kind !== b.kind || a.kind === "view") return { todos, cannot };
  if (parts.some(p => p.kind === "rules")) {
    const to = rulesOf(unpack(a.options));
    add("rules", "", [`db.runCommand(${writeValue(obj([{ name: "collMod", value: { t: "string", v: name } }, { name: "validator", value: obj(to.validator) }, { name: "validationAction", value: { t: "string", v: to.action } }, { name: "validationLevel", value: { t: "string", v: to.level } }]), true)});`], { rules: { to, was: ruleKey(y) } }, to.validator.length ? [] : ["The other side has no rules, so these are removed."]);
  }
  const mine = a.indexes.map(unpack), theirs = b.indexes.map(unpack), done: Field[][] = [];
  const less: Todo[] = [];
  for (const i of mine) {
    const old = theirs.find(j => nameOf(j) === nameOf(i));
    if (old && indexKey(old) === indexKey(i)) continue;
    // It would get the collation of the collection there, if it has one.
    const make = collated && !get(i, "collation") ? [...i, { name: "collation", value: SIMPLE }] : i, unique = yes(get(i, "unique"));
    // The server does not make the same one twice, whatever its name.
    const twin = old ? undefined : theirs.find(j => indexKey(j) === indexKey(i) && !mine.some(m => nameOf(m) === nameOf(j)));
    const drop = old || twin;
    if (drop) { done.push(drop); add("change", nameOf(i), [dropText(name, drop), createText(name, make)], { make, drop, unique }, [...(twin ? [`It is there already, by the name ${nameOf(twin)}.`] : []), "It is removed and made again, and queries can be slow until then. If it cannot be made, OwlShell puts the old one back."]); }
    else add("add", nameOf(i), [createText(name, make)], { make, unique });
  }
  for (const j of theirs) if (!mine.some(i => nameOf(i) === nameOf(j)) && !done.includes(j)) less.push({ step: { collection: name, what: "remove", name: nameOf(j), commands: [dropText(name, j)], notes: [yes(get(j, "unique")) ? "Queries that use it become slower, and the same value can then be there twice." : "Queries that use it become slower."], on: false }, drop: j });
  return { todos: [...todos, ...less], cannot };
}
const ruleKey = (o: Field[]): string => { const r = rulesOf(o); return JSON.stringify([r.key, r.action, r.level]); };

export interface Host {
  db: Db;
  words(err: unknown): Said;
  run<T>(key: string, fn: (comment: string) => Promise<T>): Promise<T>;
  shapes(names: string[]): Promise<DocShape[]>;
  canWrite(): Promise<unknown>;
}
type MatchAsk = Extract<DocAsk, { what: "pair" | "matchPlan" | "matchStep" }>;
export type StepAnswer = { ok: true } | { cut: Said } | { failed: Said; back?: "again" | "gone" };
export class DocMatches {
  #host: Host;
  #kept = new Map<string, { id: number; todos: (Todo & { uuid: string | null })[]; ran: Set<number> }>();
  #ids = 0;
  constructor(host: Host) { this.#host = host; }
  async answer(a: MatchAsk): Promise<unknown> {
    switch (a.what) {
      case "pair": return docParts(a.here, a.there);
      case "matchPlan": return this.#plan(a.tab, a.model, a.names);
      case "matchStep": return this.#step(a.tab, a.id, a.nth);
    }
  }
  leave(tab: string): void { this.#kept.delete(tab); }

  // `names` are those here, each beside the one it is made like.
  async #plan(tab: string, model: DocShape[], names: string[]): Promise<DocMatchPlan> {
    const id = ++this.#ids, { db } = this.#host, todos: (Todo & { uuid: string | null })[] = [], cannot: DocMatchPlan["cannot"] = [];
    this.#kept.delete(tab);
    await this.#host.canWrite();
    const own = await this.#host.shapes(names);
    for (const [n, name] of names.entries()) {
      const a = model[n], b = own.find(s => s.name === name);
      if (!a || !b) throw new Error(`${name} is not there any more. Compare them again.`);
      const r = todosFor(a, b), uuid = r.todos.length ? (await infoOf(db, name))?.uuid ?? null : null;
      cannot.push(...r.cannot); todos.push(...r.todos.map(t => ({ ...t, uuid })));
    }
    await this.#host.run(tab, async comment => { for (const t of todos) await this.#look(t, comment); });
    this.#kept.set(tab, { id, todos, ran: new Set() });
    return { id, steps: todos.map(t => t.step), cannot };
  }
  // What it means for the documents that are there.
  async #look(t: Todo, comment: string): Promise<void> {
    const { step } = t, { db } = this.#host, c = db.collection(step.collection), opts = { comment, maxTimeMS: LOOK_MS };
    const many = async (filter: unknown): Promise<number | null> => {
      try { const [r] = await c.aggregate([{ $match: filter }, { $count: "n" }] as Document[], opts).toArray(); return Number(r?.n || 0); } catch (err) { if (tooLate(err)) return null; throw err; }
    };
    if (t.rules?.to.validator.length && t.rules.to.level !== "off") {
      const n = await many(new Map([["$nor", [mapOf(t.rules.to.validator)]]]));
      if (n === null) step.notes.push("Counting the documents that break them took too long.");
      else if (n) step.notes.push(`${count(n)} there ${n === 1 ? "breaks" : "break"} them. ${n === 1 ? "It stays" : "They stay"}${t.rules.to.action === "warn" ? "." : `, but cannot be changed until ${n === 1 ? "it fits" : "they fit"}.`}`);
    }
    if (!t.make) return;
    const fields = inside(get(t.make, "key")), partial = get(t.make, "partialFilterExpression"), within = partial ? [mapOf(inside(partial))] : [], ttl = get(t.make, "expireAfterSeconds");
    if (ttl && fields.length === 1) {
      const s = Number("v" in ttl ? ttl.v : 0), n = await many(new Map([["$and", [...within, new Map([[fields[0]!.name, new Map([["$lt", new Date(Math.max(-8.64e15, Date.now() - s * 1000))]])]])]]]));
      if (n !== 0) { step.on = false; step.notes.push(n === null ? "It deletes documents by their age. Counting those took too long." : `It deletes documents by their age: ${count(n)} ${n === 1 ? "goes" : "go"} right away.`); }
    }
    // One in the place of a unique one that had the same fields finds nothing new.
    if (t.unique && fields.every(f => f.value.t !== "string" && !f.name.includes("$**"))) try {
      const d = get(t.make, "collation") && writeValue(get(t.make, "collation")!) !== writeValue(SIMPLE) ? null : await doublesOf(db, step.collection, fields.map(f => f.name), within as unknown as Document[], opts);
      if (d?.count && !yes(get(t.make, "sparse"))) { step.on = false; step.no = `${count(d.count, "value")} ${d.count === 1 ? "is" : "are"} in more than one document, such as ${d.some[0]?.key ?? "?"}. So it cannot be unique.`; }
      else if (!d || d.count) step.notes.push("If two documents have the same value, it cannot be made.");
    } catch (err) { if (!tooLate(err)) throw err; step.notes.push("Looking for the same value in two documents took too long. If there is one, it cannot be made."); }
  }

  async #step(tab: string, id: number, nth: number): Promise<StepAnswer> {
    const k = this.#kept.get(tab), t = k?.todos[nth], { db } = this.#host;
    if (!k || k.id !== id || !t || t.step.no || k.ran.has(nth)) throw new Error("That is not what was shown last. Look at it again.");
    k.ran.add(nth);                                // never twice
    const name = t.step.collection, make = (i: Field[], comment?: string) => db.command({ createIndexes: name, indexes: [sendable(i)], ...(comment ? { comment } : {}) });
    let gone = false;
    try {
      const [now] = await this.#host.shapes([name]), info = await infoOf(db, name);
      if (!now || (info?.uuid ?? null) !== t.uuid) throw new Error(`${name} is not the one you looked at any more. Compare them again.`);
      if (t.rules) {
        if (ruleKey(unpack(now.options)) !== t.rules.was) throw new Error(`Somebody else changed the rules of ${name} in the meantime. Compare them again.`);
        await db.command({ collMod: name, validator: mapOf(t.rules.to.validator), validationAction: t.rules.to.action, validationLevel: t.rules.to.level });
        return { ok: true };
      }
      if (t.drop) {
        const is = now.indexes.map(unpack).find(i => nameOf(i) === nameOf(t.drop!));
        if (!is || indexKey(is) !== indexKey(t.drop)) throw new Error(`Somebody else changed the index ${nameOf(t.drop)} in the meantime. Compare them again.`);
        await db.command({ dropIndexes: name, index: nameOf(t.drop) });
        gone = true;
      }
      if (t.make) await this.#host.run(tab, comment => make(t.make!, comment));
      return { ok: true };
    } catch (err) {
      const said = this.#host.words(err);
      if (err instanceof MongoNetworkError) return { cut: said };
      if (!gone || !t.make) return { failed: said };
      // A stop can come too late to stop it, and then the new one is there.
      try {
        const [now] = await this.#host.shapes([name]);
        if (now?.indexes.map(unpack).some(i => nameOf(i) === nameOf(t.make!) && indexKey(i) === indexKey(t.make!))) return { ok: true };
        await make(t.drop!);
        return { failed: said, back: "again" };
      } catch { return { failed: said, back: "gone" }; }
    }
  }
}
