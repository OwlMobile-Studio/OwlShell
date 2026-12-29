// Documents into a file and out of one, in the process of the connection: that is where
// the driver is, and reading a big file there does not hold up the window. The main
// process asks for one part after another, so it can stop between any two. It also
// chooses the files: the window never names one.
import fs from "node:fs";
import path from "node:path";
import { MongoNetworkError, type Db, type Document, type MongoClient } from "mongodb";
import { readDoc, type Field } from "./bson.ts";
import { Letters, encodingOf, firstRows, separatorOf, type CsvRow, type Encoding } from "./csv.ts";
import { idOf, keyOf, newId, sendable } from "./docedit.ts";
import { clash, columnsOf, docOf, fitting, Guess, lostWords, rowOf, Writer, type Column } from "./docfile.ts";
import { open, parts, take, wrong } from "./import.ts";
import { Json } from "./json.ts";
import type { DocAsk, Said } from "./link.ts";
import { pipeOf, readSteps, writes, type Step } from "./mongoagg.ts";
import { fieldsOf } from "./mongofields.ts";
import { mapOf, readQuery, type Find } from "./mongofind.ts";
import { writeValue } from "./mongosh.ts";
import type { DocFormat, DocImportAnswer, DocImportPlan, DocImportStep, DocImportWish, DocObject, DocOutline, DocSource, LeftOut } from "../types/db.ts";

const LOOK = 200, LOOK_MS = 60000, SHOWN = 3, PART = 1024 * 1024, AT_ONCE = 1000, SENT = 8 * 1024 * 1024, LISTED = 100, KNOWN = 2_000_000, HEAD = 1024 * 1024, WIDEST = 1000;
const CUT = 60, cut = (s: string, n = CUT): string => (s.length > n ? `${s.slice(0, n)}\u2026` : s);
const num = (n: number): string => n.toLocaleString("en"), messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

interface Given { comment: string; cursor: { next(): Promise<unknown>; close(): Promise<void> }; writer: Writer; over: boolean }
interface File { path: string; bytes: number; changed: number; zip: boolean; json: boolean; head: Buffer; whole: boolean }
type Read = NonNullable<DocImportPlan["read"]>;
interface How { read: Read; columns: (Column | null)[]; width: number }
interface One { line: number; doc: Field[] | null; size: number; why: string }
// All of the file, looked at once for each way to read it.
interface Scan { docs: number; ids: number; words: number; rounded: number; sample: string[]; bad: LeftOut; clashes: DocImportPlan["clashes"]; twice: { n: number; some: string[] }; no?: string }
interface Coming { file: File; scans: Map<string, Promise<Scan>>; guesses: Map<string, Promise<Column["as"][]>>; plan: { id: number; wish: DocImportWish; how: How | null } | null; run: Run | null; gone: boolean }
interface Run { collection: string; from: AsyncGenerator<One[]>; src: fs.ReadStream; left: One[]; made: boolean; there: DocImportWish["there"]; loose: boolean; docs: number; added: number; replaced: number; skipped: number; bad: LeftOut }

// What it needs of the place that it is part of.
export interface Host {
  client: MongoClient;
  db: Db;
  words(err: unknown): Said;
  run<T>(key: string, fn: (comment: string) => Promise<T>, comment?: string): Promise<T>;
  kindOf(collection: string): Promise<DocObject["kind"] | null>;      // as it is now
  canWrite(): Promise<unknown>;
}
export type FileAsk = Extract<DocAsk, { what: "outline" | "give" | "more" | "fileOpen" | "fileLook" | "fileStep" | "fileEnd" }>;

export class DocFiles {
  #host: Host;
  #given = new Map<string, Given>();
  #seen = new Map<string, { of: string; docs: Field[][]; about: number | null }>();
  #coming = new Map<string, Coming>();
  #ids = 0;
  constructor(host: Host) { this.#host = host; }
  async answer(a: FileAsk): Promise<unknown> {
    switch (a.what) {
      case "outline": return this.#outline(a.tab, a.from, a.as);
      case "give": return this.#give(a.tab, a.from, a.as);
      case "more": return this.#more(a.tab);
      case "fileOpen": return this.#open(a.tab, a.file);
      case "fileLook": return this.#look(a.tab, a.wish);
      case "fileStep": return this.#step(a.tab, a.id);
      case "fileEnd": return this.#end(a.tab);
    }
  }
  async leave(tab: string): Promise<void> {
    const g = this.#given.get(tab), c = this.#coming.get(tab);
    this.#seen.delete(tab); this.#given.delete(tab); this.#coming.delete(tab);
    if (c) { c.gone = true; c.run?.src.destroy(); }
    await g?.cursor.close().catch(() => {});
  }

  // ---- out -------------------------------------------------------------------------
  #cursor(from: DocSource, comment: string, most?: number) {
    const opts = { raw: true, comment, allowDiskUse: true, ...(most ? { maxTimeMS: LOOK_MS, batchSize: most } : { batchSize: 1000 }) }, collection = "steps" in from ? from.steps?.collection : from.query?.collection;
    if (typeof collection !== "string" || !collection) throw new Error("No collection was chosen.");
    if ("steps" in from) {
      const steps: Step[] = readSteps(from.steps.steps), end = steps.at(-1);
      if (writes(end)) throw new Error(`${end!.op} writes to a collection, so there is nothing to put in a file.`);
      return this.#host.db.collection(collection).aggregate([...pipeOf(steps), ...(most ? [{ $limit: most }] : [])], opts);
    }
    const f: Find = readQuery({ ...from.query, page: 0, size: 100 }, false), limit = most ? Math.min(f.limit ?? most, most) : f.limit;
    return this.#host.db.collection(collection).find(mapOf(f.filter) as Document, { ...opts, ...(f.fields.length ? { projection: mapOf(f.fields) as unknown as Document } : {}), ...(f.sort.length ? { sort: mapOf(f.sort) as Map<string, 1 | -1> } : {}), skip: f.skip, ...(limit === null ? {} : { limit }) });
  }
  async #first(tab: string, from: DocSource): Promise<{ docs: Field[][]; about: number | null }> {
    const of = JSON.stringify(from), had = this.#seen.get(tab);
    if (had?.of === of) return had;
    return this.#host.run(tab, async comment => {
      const docs: Field[][] = [], cursor = this.#cursor(from, comment, LOOK);
      let size = 0, about: number | null = null;
      try { for await (const d of cursor) { const b = d as unknown as Buffer; docs.push(readDoc(b)); if ((size += b.length) > 16 * PART) break; } } finally { await cursor.close().catch(() => {}); }
      // Only where the server knows it without looking.
      if ("query" in from && !from.query.filter.trim() && await this.#host.kindOf(from.query.collection) === "collection") {
        const n = await this.#host.db.collection(from.query.collection).estimatedDocumentCount({ maxTimeMS: 5000 }).catch(() => null), { skip = 0, limit = null } = from.query;
        about = n === null ? null : Math.min(Math.max(0, n - skip), limit ?? Infinity);
      }
      const made = { of, docs, about };
      this.#seen.set(tab, made);
      return made;
    });
  }
  #writer(as: DocFormat, docs: Field[][]): { writer: Writer; fields: string[][] } {
    if (!/^(ejson|json|csv)$/.test(as?.format) || (as.format === "csv" && !/^[,;\t|]$/.test(as.separator))) throw new Error("That is not a kind of file.");
    const fields = columnsOf(fieldsOf(docs).fields), chosen = as.fields?.filter(p => fields.some(f => JSON.stringify(f) === JSON.stringify(p))) ?? fields;
    return { fields, writer: new Writer(as, chosen, [...new Set(docs.flatMap(d => d.map(f => f.name)))]) };
  }
  async #outline(tab: string, from: DocSource, as: DocFormat): Promise<DocOutline> {
    const { docs, about } = await this.#first(tab, from), { writer, fields } = this.#writer(as, docs), some = docs.slice(0, SHOWN);
    const sample = (writer.head() + some.map(d => { const t = writer.doc(d), end = t.endsWith("\n") ? "\n" : ""; return cut(end ? t.slice(0, -1) : t, 2000) + end; }).join("") + (docs.length > SHOWN ? (as.format === "csv" || as.lines ? "\u2026" : ",\n  \u2026\n]") : writer.tail())).replace("\ufeff", "");
    // Of all that was looked at, as the first three may have none.
    for (const d of docs.slice(SHOWN)) writer.doc(d);
    const say: string[] = [], odd = [...writer.lost.keys()].filter(k => !/^(none|utf8|word|names|nan)$/.test(k)).map(k => (/^[A-Z]/.test(k) ? k : `${k}s`).replace(/^piece of codes$/, "code"));
    if (as.format !== "ejson" && odd.length) say.push(`These become text, and an import cannot tell what they were: ${odd.join(", ")}. Extended JSON keeps them.`);
    if (as.format === "csv") say.push(`The columns are from the first ${num(docs.length)} document${docs.length === 1 ? "" : "s"}. A list is written as JSON in one cell.`);
    if ("steps" in from) say.push("The steps run again for it.");
    return { fields, sample, about, say, ...(docs.length ? {} : { none: true as const }) };
  }
  async #give(tab: string, from: DocSource, as: DocFormat): Promise<null> {
    const { docs } = await this.#first(tab, from), comment = `OwlShell ${tab} ${Date.now()}-${++this.#ids}`;
    await this.#given.get(tab)?.cursor.close().catch(() => {});
    this.#given.set(tab, { comment, cursor: this.#cursor(from, comment), writer: this.#writer(as, docs).writer, over: false });
    return null;
  }
  // The next part of the file. The last one says what was lost.
  async #more(tab: string): Promise<{ text: string; docs: number; over: boolean; say: string[] }> {
    const g = this.#given.get(tab);
    if (!g) throw new Error("There is nothing to write any more.");
    if (g.over) return { text: "", docs: g.writer.docs, over: true, say: [] };
    try {
      return await this.#host.run(tab, async () => {
        let text = g.writer.docs ? "" : g.writer.head();
        for (let i = 0; i < AT_ONCE && text.length < PART; i++) {
          const d = await g.cursor.next();
          if (!d) { g.over = true; text += g.writer.tail(); break; }
          text += g.writer.doc(readDoc(d as Buffer));
        }
        if (g.over) this.#given.delete(tab);
        return { text, docs: g.writer.docs, over: g.over, say: g.over ? lostWords(g.writer.lost, g.writer.unknown) : [] };
      }, g.comment);
    } catch (err) { this.#given.delete(tab); await g.cursor.close().catch(() => {}); throw err; }
  }

  // ---- in --------------------------------------------------------------------------
  async #open(tab: string, file: string): Promise<{ json: boolean }> {
    await this.leave(tab);
    if (/\.(sql|dump|archive|bson|xlsx?|ods)(\.gz)?$/i.test(file)) throw new Error(`${path.basename(file)} is not a JSON or CSV file.${/\.archive/i.test(file) ? ' Use "Restore backup\u2026" in the menu of the database.' : " Only those can be imported into a collection."}`);
    const s = await fs.promises.stat(file);
    if (!s.isFile()) throw new Error("That is not a file.");
    const first = (await take(fs.createReadStream(file, { end: 1 }), 2)).head, zip = first[0] === 0x1f && first[1] === 0x8b, { head, whole } = await take(open(file, zip), HEAD);
    const json = /\.(json|jsonl|ndjson)(\.gz)?$/i.test(file) || (!/\.(csv|tsv)(\.gz)?$/i.test(file) && /^(\ufeff)?\s*[[{]/.test(head.subarray(0, 1000).toString()));
    this.#coming.set(tab, { file: { path: file, bytes: s.size, changed: s.mtimeMs, zip, json, head, whole }, scans: new Map(), guesses: new Map(), plan: null, run: null, gone: false });
    return { json };
  }
  // The documents of it, some at a time. One that is wrong comes with the reason.
  async *#docs(c: Coming, how: How | null, src: fs.ReadStream, count: { words: number; rounded: number }): AsyncGenerator<One[]> {
    const { file } = c, one = (line: number, get: () => Field[]): One => { try { const doc = get(); return { line, doc, size: fitting(doc), why: "" }; } catch (err) { return { line, doc: null, size: 0, why: messageOf(err) }; } };
    const go = (): void => { if (c.gone) throw new Error("Stopped."); };
    if (how) {
      for await (const rows of parts(file as Pick<File, "path" | "zip">, { ...how.read, nil: "" }, how.width, src, true)) { go(); yield rows.map(r => one(r.line, () => { if (r.cells.length !== how.width) throw new Error(wrong(r, how.width)); return rowOf(r.cells, how.columns); })); }
      return;
    }
    const encoding: Encoding = file.head[0] === 0xff && file.head[1] === 0xfe ? "utf16" : "utf8", letters = new Letters(encoding), json = new Json("Document");
    const text = (get: () => string): string => { try { return get(); } catch { throw new Error("The file has letters that are not UTF-8."); } };
    let n = 0;
    const read = (t: string): One[] => json.texts(t).map(s => one(++n, () => docOf(s, count)));
    for await (const b of open(file.path, file.zip, src) as AsyncIterable<Buffer>) { go(); yield read(text(() => letters.read(b))); }
    yield read(text(() => letters.end()));
    json.end();
  }
  #same(f: File): void { const s = fs.statSync(f.path); if (s.size !== f.bytes || s.mtimeMs !== f.changed) throw new Error("The file has changed since it was read. Choose it again."); }

  // How a CSV is written, and what each column of it holds. All of it is read for that.
  async #how(c: Coming, w: DocImportWish): Promise<{ how: How; shown: DocImportPlan["columns"]; no?: string }> {
    const { file } = c, encoding = w.encoding || encodingOf(file.head, file.whole), letters = new Letters(encoding), text = letters.read(file.head) + (file.whole ? letters.end() : "");
    const separator = w.separator || separatorOf(text, file.whole), rows = firstRows(text, file.whole, separator, ""), width = rows[0]?.cells.length || 0, some: CsvRow[] = rows.filter(r => !(r.blank && width > 1)), head = some[0]?.cells || [];
    const names = w.names ?? (head.length > 0 && head.every(h => !!h && !/^[\d.,+-]+$/.test(h))), read: Read = { separator, encoding, names }, body = names ? some.slice(1) : some, none = (no: string) => ({ how: { read, columns: [], width }, shown: [], no });
    if (!width) return none(file.bytes ? "The first line is too long to read." : "The file is empty.");
    if (width > WIDEST) return none(`The file has ${num(width)} columns. OwlShell takes up to ${num(WIDEST)}.`);
    if (!body.length) return none("The file has no rows below the names.");
    const key = JSON.stringify(read);
    let guess = c.guesses.get(key);
    if (!guess) c.guesses.set(key, guess = this.#guess(c, read, width));
    const best = await guess.catch(err => { c.guesses.delete(key); throw err; }), title = (i: number): string => (names && head[i]?.trim()) || `column_${i + 1}`;
    const shown = head.map((_, i) => ({ name: title(i), type: w.types?.length === width && w.types[i] && w.types[i] !== "out" ? w.types[i] as Column["as"] : best[i]!, out: w.types?.length === width && w.types[i] === "out", sample: body.slice(0, SHOWN).map(r => { const v = r.cells[i] ?? null; return v === null ? null : cut(v); }) }));
    const columns = shown.map((s): Column | null => (s.out ? null : { path: s.name.split("."), as: s.type })), odd = columns.find(x => x && x.path.some(p => !p || p.includes("\0")));
    return { how: { read, columns, width }, shown, ...(columns.every(x => !x) ? { no: "Choose at least one column." } : odd ? { no: `${odd.path.join(".")} cannot be the name of a field.` } : clash(columns) ? { no: clash(columns)! } : {}) };
  }
  async #guess(c: Coming, read: Read, width: number): Promise<Column["as"][]> {
    const all = Array.from({ length: width }, () => new Guess()), src = fs.createReadStream(c.file.path);
    try { for await (const rows of parts(c.file as Pick<File, "path" | "zip">, { ...read, nil: "" }, width, src, true)) { if (c.gone) throw new Error("Stopped."); for (const r of rows) if (r.cells.length === width) for (const [i, g] of all.entries()) g.see(r.cells[i]!); } }
    finally { src.destroy(); }
    return all.map(g => g.best);
  }
  // Every document, before the first one is sent: whether it is right, and whether its _id is taken.
  async #scan(c: Coming, how: How | null, collection: string | null): Promise<Scan> {
    const src = fs.createReadStream(c.file.path, { highWaterMark: 256 * 1024 }), count = { words: 0, rounded: 0 }, out: Scan = { docs: 0, ids: 0, words: 0, rounded: 0, sample: [], bad: { count: 0, first: [] }, clashes: { n: 0, some: [] }, twice: { n: 0, some: [] } };
    const mine = new Set<string>();
    let ids: Field[][] = [];
    const ask = async (): Promise<void> => {
      const some = ids.splice(0);
      if (!some.length || collection === null) return;
      const had = await this.#there(collection, some);
      out.clashes.n += had.length;
      for (const h of had) if (out.clashes.some.length < SHOWN) out.clashes.some.push(cut(writeValue(idOf(h))));
    };
    try {
      for await (const part of this.#docs(c, how, src, count)) for (const x of part) {
        out.docs++;
        if (!x.doc) { bad(out.bad, x.line, x.why); continue; }
        if (out.sample.length < SHOWN) out.sample.push(cut(writeValue({ t: "object", v: x.doc }, true), 1500));
        const id = x.doc.filter(f => f.name === "_id");
        if (!id.length) continue;
        out.ids++;
        if (mine.size < KNOWN) { const k = keyOf(id); if (mine.has(k)) { out.twice.n++; if (out.twice.some.length < SHOWN) out.twice.some.push(cut(writeValue(idOf(id)))); continue; } mine.add(k); }
        ids.push(id);
        if (ids.length >= AT_ONCE) await ask();
      }
      await ask();
    } catch (err) { if (c.gone || err instanceof MongoNetworkError) throw err; out.no = this.#host.words(err).error; } finally { src.destroy(); }
    return { ...out, ...count };
  }
  async #there(collection: string, ids: Field[][]): Promise<Field[][]> {
    const all = ids.map(d => sendable(d) as unknown as Map<string, unknown>).map(m => m.get("_id"));
    return (await this.#host.db.collection(collection).find({ _id: { $in: all } } as Document, { projection: { _id: 1 }, raw: true, batchSize: AT_ONCE + 1 }).toArray()).map(d => readDoc(Buffer.from(d as unknown as Buffer)));
  }
  async #look(tab: string, w: DocImportWish): Promise<DocImportPlan> {
    const c = this.#coming.get(tab), id = ++this.#ids;
    if (!c) throw new Error("Choose a file first.");
    if (c.run) throw new Error("It is still running.");
    c.plan = null;
    await this.#host.canWrite();
    this.#same(c.file);
    const name = String(w.collection || "").trim(), kind = name ? await this.#host.kindOf(name) : null;
    const shown: DocImportPlan = { id, docs: 0, ids: 0, words: 0, read: null, columns: [], sample: [], kind, clashes: { n: 0, some: [] }, bad: { count: 0, first: [] }, say: [] };
    let how: How | null = null;
    if (!c.file.json) { const h = await this.#how(c, w); ({ how } = h); shown.read = h.how.read; shown.columns = h.shown; if (h.no) return { ...shown, no: h.no }; }
    const at = kind === "collection" && !w.fresh ? name : null, key = JSON.stringify([how, at]);
    let scan = c.scans.get(key);
    if (!scan) c.scans.set(key, scan = this.#scan(c, how, at));
    // It may have been stopped, or cut off. Then it is not known, and not wrong.
    const s = await scan.catch(err => { c.scans.delete(key); throw err; }), { say } = shown, unit = how ? "row" : "document";
    Object.assign(shown, { docs: s.docs, ids: s.ids, words: s.words, sample: s.sample, bad: s.bad, clashes: s.clashes });
    if (s.docs > s.ids + s.bad.count) say.push(`${s.ids ? `${num(s.docs - s.ids - s.bad.count)} have no _id, and get` : `They have no _id, and get`} a new one. Importing the file again adds them again.`);
    if (how) say.push("An empty cell is left out, so that document does not have the field.");
    if (how?.columns.some(x => x?.as === "date")) say.push("A date without a time zone is taken as UTC.");
    if (s.rounded) say.push(`${num(s.rounded)} whole number${s.rounded === 1 ? " is" : "s are"} too long for any whole number of MongoDB, and rounded.`);
    if (s.twice.n && w.there !== "stop") say.push(`${num(s.twice.n)} _id${s.twice.n === 1 ? " is" : "s are"} in the file more than once. ${w.there === "replace" ? "The last one stays." : "The first one stays."}`);
    if (kind === "timeseries") say.push("A time series does not look at _id, so nothing is found to be there already.");
    const taken = (x: { some: string[]; n: number }): string => `${x.some.join(", ")}${x.n > x.some.length ? " and others" : ""}`;
    const no = !name ? "Give the new collection a name." : w.fresh && (/^system\.|\$|\0/.test(name) || name.startsWith(".") || name.endsWith(".")) ? "A collection cannot have that name."
      : w.fresh && kind ? `${name} is there already.` : !w.fresh && !kind ? `${name} is not there any more.` : kind === "view" ? "Nothing can be imported into a view." : s.no ?? (!s.docs ? `The file has no ${unit}s.`
      : s.bad.count && w.bad !== "skip" ? `${num(s.bad.count)} ${unit}${s.bad.count === 1 ? "" : "s"} cannot be imported. ${how ? "Line" : "Document"} ${num(s.bad.first[0]!.line)}: ${s.bad.first[0]!.why}` : s.bad.count === s.docs ? `No ${unit} of the file can be imported.`
      : kind === "timeseries" && w.there === "replace" ? "Nothing can be replaced in a time series."
      : kind !== "timeseries" && w.there === "stop" && s.clashes.n ? `${num(s.clashes.n)} document${s.clashes.n === 1 ? " is" : "s are"} there already, by _id: ${taken(s.clashes)}. Choose what to do with those.`
      : kind !== "timeseries" && w.there === "stop" && s.twice.n ? `The file has the same _id more than once: ${taken(s.twice)}. Choose what to do with those.` : undefined);
    if (no) return { ...shown, no };
    c.plan = { id, wish: { ...w, collection: name }, how };
    return shown;
  }
  // One part of it. The first makes the collection, if it is a new one.
  async #step(tab: string, id: number): Promise<DocImportStep> {
    const c = this.#coming.get(tab), count = { words: 0, rounded: 0 };
    if (!c || (!c.run && c.plan?.id !== id)) throw new Error("That is not what was shown last. Look at it again.");
    if (!c.run) {
      const { wish, how } = c.plan!;
      c.plan = null;                               // never twice
      c.scans.clear();                             // what is there changes now
      this.#same(c.file);
      await this.#host.canWrite();
      const src = fs.createReadStream(c.file.path, { highWaterMark: 256 * 1024 });
      src.on("error", () => {});                   // heard where it is read
      if (wish.fresh) await this.#host.db.createCollection(wish.collection);
      c.run = { collection: wish.collection, src, from: this.#docs(c, how, src, count), left: [], made: wish.fresh, there: wish.there, loose: wish.bad === "skip", docs: 0, added: 0, replaced: 0, skipped: 0, bad: { count: 0, first: [] } };
    }
    const r = c.run, now = (over?: DocImportAnswer): DocImportStep => ({ docs: r.docs, part: c.file.bytes ? Math.min(1, r.src.bytesRead / c.file.bytes) : 1, added: r.added, replaced: r.replaced, skipped: r.skipped, out: r.bad.count, ...(over ? { over } : {}) });
    try {
      while (!r.left.length) {
        const next = await r.from.next();
        if (next.done) { r.src.destroy(); c.run = null; return now({ done: { added: r.added, replaced: r.replaced, skipped: r.skipped, out: r.bad } }); }
        r.left = next.value;
      }
      const some: One[] = [];
      for (let size = 0; r.left.length && some.length < AT_ONCE && size < SENT;) { const x = r.left.shift()!; some.push(x); size += x.size; }
      const wrongs = await this.#put(r, some);
      r.docs += some.length;
      for (const w of wrongs) bad(r.bad, w.line, w.why);
      if (wrongs.length && !r.loose) return now(await this.#fail(c, r, { line: wrongs[0]!.line, error: wrongs[0]!.why, ...(wrongs[0]!.detail ? { detail: wrongs[0]!.detail } : {}) }));
      return now();
    } catch (err) {
      const said = this.#host.words(err);
      if (err instanceof MongoNetworkError) { r.src.destroy(); c.run = null; return now({ unsure: said.error, left: r.added + r.replaced }); }
      return now(await this.#fail(c, r, { error: said.error, ...(said.detail ? { detail: said.detail } : {}) }));
    }
  }
  // Answers with those that were not taken.
  async #put(r: Run, some: One[]): Promise<{ line: number; why: string; detail?: string }[]> {
    const wrongs: { line: number; why: string; detail?: string }[] = some.flatMap(x => (x.doc ? [] : [{ line: x.line, why: x.why }]));
    let good = some.filter((x): x is One & { doc: Field[] } => !!x.doc).map(x => ({ line: x.line, doc: x.doc.some(f => f.name === "_id") ? x.doc : [{ name: "_id", value: newId() }, ...x.doc] }));
    // Those before the first wrong one go in, and the answer says so.
    if (wrongs.length && !r.loose) good = good.filter(x => x.line < wrongs[0]!.line);
    const own = new Map(good.map(x => [x, keyOf(x.doc)]));
    if (r.there === "skip") {
      const had = new Set((await this.#there(r.collection, good.map(x => x.doc.filter(f => f.name === "_id")))).map(keyOf)), n = good.length;
      good = good.filter(x => { const k = own.get(x)!; if (had.has(k)) return false; had.add(k); return true; });
      r.skipped += n - good.length;
    }
    if (!good.length) return wrongs;
    const replace = r.there === "replace", docs = good.map(x => sendable(x.doc));
    const answer = await this.#host.db.command(replace ? { update: r.collection, updates: docs.map(u => ({ q: { _id: (u as unknown as Map<string, unknown>).get("_id") }, u, upsert: true })), ordered: !r.loose } : { insert: r.collection, documents: docs, ordered: !r.loose }) as { n?: number; upserted?: unknown[]; writeErrors?: { index: number; code?: number; errmsg?: string; errInfo?: { details?: unknown } }[]; writeConcernError?: { errmsg?: string } };
    const n = Number(answer.n || 0), fresh = replace ? answer.upserted?.length || 0 : n;
    r.added += fresh; r.replaced += n - fresh;
    for (const e of answer.writeErrors || []) wrongs.push({ line: good[e.index]?.line ?? 0, ...(e.code === 121 ? { why: "The rules of this collection do not allow it.", detail: JSON.stringify(e.errInfo?.details ?? null, null, 1).slice(0, 3000) } : e.code === 11000 ? { why: "There is another document with the same value, where an index allows only one.", detail: String(e.errmsg || "") } : { why: String(e.errmsg || "The server did not take it.") }) });
    if (answer.writeConcernError) throw new Error(`The server took them, but not every member has them yet: ${String(answer.writeConcernError.errmsg || "")}`);
    return wrongs.sort((a, b) => a.line - b.line);
  }
  // A new collection goes again with all that is in it. In one that was there, what is in stays.
  async #fail(c: Coming, r: Run, failed: Extract<DocImportAnswer, { failed: unknown }>["failed"]): Promise<DocImportAnswer> {
    r.src.destroy();
    c.run = null;
    const left = r.added + r.replaced;
    if (!r.made) return { failed, left };
    try { await this.#host.db.collection(r.collection).drop(); return { failed, left: 0 }; } catch { return { failed, left, stays: true }; }
  }
  async #end(tab: string): Promise<DocImportStep | null> {
    const c = this.#coming.get(tab), r = c?.run;
    if (!c || !r) return null;
    return { docs: r.docs, part: 1, added: r.added, replaced: r.replaced, skipped: r.skipped, out: r.bad.count, over: await this.#fail(c, r, { error: "Stopped." }) };
  }
}
function bad(to: LeftOut, line: number, why: string): void { to.count++; if (to.first.length < LISTED) to.first.push({ line, why: cut(why, 300) }); }
