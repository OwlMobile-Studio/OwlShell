// Database groups: the connections that are kept, and the ones that are open.
import fs from "node:fs";
import path from "node:path";
import type { OpenDialogOptions, SaveDialogOptions, WebContents } from "electron";
import { Databases, chosen, schemasOf, secretId } from "../databases.ts";
import { fingerprintOf, readCert } from "../db/cert.ts";
import { Copier, type Side } from "../db/copy.ts";
import { RowComparer } from "../db/rowcompare.ts";
import { RowApplier } from "../db/rowapply.ts";
import { around, writeSql } from "../db/sqlfile.ts";
import { comparePair, DocMatcher } from "../db/docmatchjob.ts";
import { DocCopier, type DocSide } from "../db/doccopyjob.ts";
import { Exporter, fileName } from "../db/export.ts";
import { Importer } from "../db/import.ts";
import { DocExporter, DocImporter, type AskDocs } from "../db/docjobs.ts";
import { Native, chosenFolder } from "../db/native.ts";
import { Scripts } from "../db/script.ts";
import { Picked } from "../db/picked.ts";
import { Connections } from "../db/index.ts";
import { newSide, planDatabase, wrongName } from "../db/newdb.ts";
import type { Ask } from "../db/link.ts";
import { GONE, Refusal } from "../db/process.ts";
import { messageOf } from "../errors.ts";
import { OwlDb } from "../owldb/index.ts";
import type { Certificate } from "../types/settings.ts";
import type { SqlFileAnswer, DocWhoAnswer, DocWhoList, DocWhoPlan, DocWhoView, DbColumn, DocExportAnswer, Looked, NativeAnswer, AccountPlan, RoleList, RoleView, MatchPlan, ExportAnswer, SchemaAt, DbObject, DocDraft, DocReview, DocMade, DocPlanned, DocSample, DocWrite, DocSaved, DocFields, DocNode, DocObject, DocPage, DocSql, DbSchema, DbValue, Review, RunAnswer, SaveAnswer, SequenceMade, ShapeAnswer, ShapePlan, Structure, TableBlank, TablePage, ViewMade } from "../types/db.ts";
import type { Done, PaneAnswer, PaneAsk, ShownDatabase, Told } from "../types/ipc.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";
import type { WiredServers } from "./servers.ts";

const MAX_CERT = 1 << 20, PANE_MS = 5000;
// Like attempt(), but what the database said comes with all of its words.
const told = <A extends unknown[], T extends object>(fn: (...a: A) => Promise<T>) => async (_e: unknown, ...a: A): Promise<Told<T>> => {
  try { return await fn(...a) as Told<T>; }
  catch (err) { return err instanceof Refusal ? err.said : { error: messageOf(err) }; }
};
const shownCert = (c: Certificate | undefined): ShownDatabase["cert"] => {
  try { return c ? { kind: c.kind, fingerprint: fingerprintOf(c.pem) } : null; } catch { return null; }
};

// Answers with the connections as they may be shown, which the settings need.
export function wireDatabases({ ipcMain, lock, secrets, queries, sessions, agentDir, send, store, unsaved }: Context, { servers, addressOf, onChange }: Omit<WiredServers, "shown">): () => ShownDatabase[] {
  const databases = new Databases(store, addressOf);
  for (const id of databases.prune()) secrets.forget(secretId(id));
  queries.prune(store.load().groups);
  // The window learns that a password is saved, never what it is.
  const shown = () => databases.list().map((d): ShownDatabase => ({ ...d, databases: chosen(d), schemas: schemasOf(d), cert: shownCert(d.cert), link: links.state(d.id),
                                                                   saved: secrets.has(secretId(d.id), "password") }));
  const changed = (): Done => { send("databases:changed", shown()); return { ok: true }; };
  const picked = new Picked();
  const links = new Connections({ databases, servers, secrets, changed });
  // An SSH server was edited or removed. Its address may be another machine's now.
  onChange(server => {
    const through = databases.list().filter(d => d.via === server);
    for (const d of through) { links.close(d.id); secrets.keepOnly(secretId(d.id), { password: databases.about(d) }); }
    if (through.length) changed();
  });
  // The key to the saved passwords goes on locking, and so does this.
  lock.on("changed", s => { if (s.locked) links.closeAll(); });
  lock.on("reset", () => links.closeAll());

  // Saved ahead of its group when that is new, so that a wrong field is said
  // before there is a group to show for it.
  ipcMain.handle("databases:save", attempt(async (group, form, password) => {
    let old = "";                          // both as clean() leaves them, or nothing changed looks like a change
    const same = { agents: undefined, agentRows: undefined, databases: undefined };      // none of them is part of the connection
    try { old = JSON.stringify({ ...databases.find(group), ...same }); } catch { /* new, or not to be read */ }
    const d = databases.save(group, form), id = secretId(group);
    if (JSON.stringify({ ...d, ...same }) !== old || password) links.close(group);
    secrets.keepOnly(id, { password: databases.about(d) });
    if (password) links.forget(group);
    const kept = typeof password !== "string" || !password || await secrets.set(id, "password", databases.about(d), password);
    changed();
    return { ok: true, kept };
  }));
  ipcMain.handle("databases:forget", attempt(group => { secrets.forget(secretId(group)); links.forget(group); return changed(); }));
  ipcMain.handle("databases:forgetCert", attempt(group => { links.close(group); databases.setCert(group, undefined); return changed(); }));
  ipcMain.handle("databases:remove", attempt(group => {
    links.close(group); links.forget(group);
    databases.remove(group); secrets.forget(secretId(group)); queries.dropGroup(group); return changed();
  }));

  ipcMain.handle("db:connect", attempt((group, given) => links.connect(group, given)));
  ipcMain.handle("db:close", attempt(group => { links.close(group); return changed(); }));
  ipcMain.handle("db:test", attempt((form, password, group) => links.test(databases.draft(group || "new", form), password || null)));
  ipcMain.handle("db:trust", attempt((group, fingerprint) => { links.trust(group, fingerprint); return changed(); }));
  ipcMain.handle("db:databases", told(async group => ({ databases: await links.names(group) })));
  ipcMain.handle("databases:choose", attempt((group, names) => {
    for (const db of databases.choose(group, names)) links.shut(group, db);
    return changed();
  }));
  ipcMain.handle("databases:schemas", attempt((group, db, names) => { databases.chooseSchemas(group, db, names); return changed(); }));
  ipcMain.handle("db:newPlan", told((group, name) => planDatabase(links, group, String(name).trim())));
  ipcMain.handle("db:new", told(async (group, given) => {
    const name = String(given).trim(), no = wrongName(links.about(group).product, name, []);
    if (no) throw new Refusal({ error: no });
    return { name: await links.create(group, name) };
  }));
  // ---- who there is. They are the server's, and what they may do is told of one database.
  ipcMain.handle("db:roles", told(group => links.server<RoleList>(group, { what: "roles" })));
  ipcMain.handle("db:role", told((group, db, who) => {
    const a = { what: "role" as const, who: { name: String(who.name), ...(who.host ? { host: String(who.host) } : {}) } };
    return db ? links.ask<RoleView>(group, db, a) : links.server<RoleView>(group, a);
  }));
  const grant = <T>(group: string, db: string, a: Ask): Promise<T> => {
    if (links.about(group).readOnly) throw new Refusal({ error: "This group is read-only." });
    return db ? links.ask<T>(group, db, a) : links.server<T>(group, a);
  };
  ipcMain.handle("db:grants", told((group, db, tab, wish) => grant<ShapePlan>(group, db, { what: "grants", tab, wish })));
  ipcMain.handle("db:grant", told(async (group, db, tab, id): Promise<ShapeAnswer> => {
    try { return await grant<ShapeAnswer>(group, db, { what: "grant", tab, id }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  ipcMain.handle("db:account", told((group, db, wish) => grant<AccountPlan>(group, db, { what: "account", tab: "account", wish })));
  // The password goes straight to the connection, and is in nothing that is shown or kept.
  ipcMain.handle("db:saveAccount", told(async (group, db, id, password): Promise<ShapeAnswer> => {
    try { return await grant<ShapeAnswer>(group, db, { what: "saveAccount", tab: "account", id, password: String(password) }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  // ---- looking through it. The process of the connection checks what it is asked.
  ipcMain.handle("db:schemas", told(async (group, db) => ({ schemas: await links.ask<DbSchema[]>(group, db, { what: "schemas" }) })));
  ipcMain.handle("db:objects", told(async (group, db, schema) => ({ objects: await links.ask<DbObject[]>(group, db, { what: "objects", schema }) })));
  ipcMain.handle("db:collections", told(async (group, db) => ({ collections: await links.docs<DocObject[]>(group, db, { what: "collections" }) })));
  ipcMain.handle("db:docSizes", told(async (group, db) => ({ sizes: await links.docs<Record<string, number>>(group, db, { what: "sizes" }) })));
  ipcMain.handle("db:docFind", told((group, db, tab, query) => links.docs<DocPage>(group, db, { what: "find", tab, query })));
  ipcMain.handle("db:docCount", told((group, db, tab, query) => links.docs<{ count: number }>(group, db, { what: "count", tab, query })));
  ipcMain.handle("db:docSql", told((group, db, sql, size) => links.docs<DocSql>(group, db, { what: "sql", sql, size })));
  ipcMain.handle("db:docFields", told((group, db, tab, collection) => links.docs<DocFields>(group, db, { what: "fields", tab, collection })));
  ipcMain.handle("db:docStop", told((group, db, tab) => links.docs<{ was: boolean }>(group, db, { what: "stop", tab })));
  ipcMain.handle("db:docOpen", told(async (group, db, tab, doc, path, from) => ({ node: await links.docs<DocNode>(group, db, { what: "open", tab, doc, path, from }) })));
  ipcMain.handle("db:docSteps", told((group, db, tab, query, page, size, again) => links.docs<DocPage>(group, db, { what: "steps", tab, query, page, size, again })));
  ipcMain.handle("db:docSample", told((group, db, tab, query) => links.docs<{ start: DocNode[]; steps: DocSample[] }>(group, db, { what: "sample", tab, query })));
  ipcMain.handle("db:docStepsText", told((group, db, query) => links.docs<{ text: string }>(group, db, { what: "stepsText", query })));
  ipcMain.handle("db:docTarget", told((group, db, tab, query) => links.docs<DocWrite>(group, db, { what: "target", tab, query })));
  ipcMain.handle("db:docWrite", told(async (group, db, tab, id): Promise<{ written: true; ms: number } | { unsure: string }> => {
    try { return await links.docs<{ written: true; ms: number } | { unsure: string }>(group, db, { what: "write", tab, id }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  ipcMain.handle("db:docMade", told((group, db, collection) => links.docs<DocMade>(group, db, { what: "made", collection })));
  ipcMain.handle("db:docIntend", told((group, db, tab, wish, look) => links.docs<DocPlanned>(group, db, { what: "intend", tab, wish, look: !!look })));
  ipcMain.handle("db:docCarry", told(async (group, db, tab, id): Promise<{ ms: number; gone?: number } | { unsure: string }> => {
    try { return await links.docs<{ ms: number; gone?: number } | { unsure: string }>(group, db, { what: "carry", tab, id }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  ipcMain.handle("db:docPeople", told((group, db) => links.docs<DocWhoList>(group, db, { what: "people" })));
  ipcMain.handle("db:docWho", told((group, db, who) => links.docs<DocWhoView>(group, db, { what: "person", who: { kind: who.kind === "role" ? "role" : "user", name: String(who.name), db: String(who.db) } })));
  ipcMain.handle("db:docWhoPlan", told((group, db, tab, wish) => links.docs<DocWhoPlan>(group, db, { what: "whoPlan", tab, wish })));
  ipcMain.handle("db:docWhoRun", told(async (group, db, tab, id, password): Promise<DocWhoAnswer> => {
    try { return await links.docs<DocWhoAnswer>(group, db, { what: "whoRun", tab, id, password: String(password) }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error, done: 0 }; throw err; }
  }));
  ipcMain.handle("db:docDraft", told((group, db, tab, of, op) => links.docs<DocDraft>(group, db, { what: "draft", tab, of, op })));
  ipcMain.handle("db:docPeek", told(async (group, db, was, now, path, from) => ({ node: await links.docs<DocNode>(group, db, { what: "peek", was, now, path, from }) })));
  ipcMain.handle("db:docJson", told((group, db, tab, of, copy) => links.docs<{ text: string }>(group, db, { what: "json", tab, of, copy })));
  ipcMain.handle("db:docReview", told((group, db, tab, changes) => links.docs<DocReview>(group, db, { what: "review", tab, changes })));
  ipcMain.handle("db:docApply", told(async (group, db, tab, id): Promise<DocSaved> => {
    try { return await links.docs<DocSaved>(group, db, { what: "apply", tab, id }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error, done: [] }; throw err; }
  }));
  ipcMain.handle("db:docText", told((group, db, tab, doc, path) => links.docs<{ text: string }>(group, db, { what: "text", tab, doc, path })));
  ipcMain.on("db:docLeave", (_e, group, db, tab) => { links.docs(group, db, { what: "leave", tab }).catch(() => { /* gone with the connection */ }); });
  ipcMain.handle("db:page", told((group, db, tab, query) => links.ask<TablePage>(group, db, { what: "page", tab, query })));
  ipcMain.handle("db:count", told(async (group, db, tab, query) => ({ count: await links.ask<number>(group, db, { what: "count", tab, query }) })));
  ipcMain.handle("db:value", told((group, db, at) => links.ask<DbValue>(group, db, { what: "value", at })));
  // ---- rows that were changed
  ipcMain.handle("db:review", told(async (group, db, tab, changes) => links.ask<Review>(group, db, { what: "review", tab, changes, files: picked.in(changes) })));
  ipcMain.handle("db:apply", told(async (group, db, tab, id): Promise<SaveAnswer> => {
    try { return await links.ask<SaveAnswer>(group, db, { what: "apply", tab, id }); }
    // Its process went while it was at it, so how far it got is not known.
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  // ---- how a table is made
  ipcMain.handle("db:columns", told(async (group, db, schema, table) => ({ columns: await links.ask<DbColumn[]>(group, db, { what: "columns", schema, table }) })));
  ipcMain.handle("db:structure", told((group, db, schema, table) => links.ask<Structure>(group, db, { what: "structure", schema, table })));
  ipcMain.handle("db:object", told((group, db, kind, schema, name) => links.ask<ViewMade | SequenceMade>(group, db, { what: "object", kind, schema, name })));
  ipcMain.handle("db:blank", told((group, db, schema) => links.ask<TableBlank>(group, db, { what: "blank", schema })));
  ipcMain.handle("db:shape", told((group, db, tab, schema, table, to) => links.ask<ShapePlan>(group, db, { what: "shape", tab, schema, table, to })));
  ipcMain.handle("db:reshape", told(async (group, db, tab, id): Promise<ShapeAnswer> => {
    try { return await links.ask<ShapeAnswer>(group, db, { what: "reshape", tab, id }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  ipcMain.handle("db:match", told((group, db, tab, schema, changes) => links.ask<MatchPlan>(group, db, { what: "match", tab, schema, changes })));
  ipcMain.handle("db:rematch", told(async (group, db, tab, id, steps, backups): Promise<ShapeAnswer> => {
    try { return await links.ask<ShapeAnswer>(group, db, { what: "rematch", tab, id, steps, backups }); }
    catch (err) { if (err instanceof Refusal && err.said === GONE) return { unsure: GONE.error }; throw err; }
  }));
  // ---- tables that go from one group to any other
  const copier = new Copier();
  const side = (at: SchemaAt): Side => {
    return { at, ...links.about(at.group), ask: a => links.ask(at.group, at.database, a) };
  };
  ipcMain.handle("db:copyPlan", told(async (job, wish) => copier.plan(job, side(wish.from), wish.fresh ? newSide(links, wish.to.group, String(wish.to.database).trim(), String(wish.to.schema).trim()) : side(wish.to), wish)));
  ipcMain.handle("db:copy", told((job, id, backups) => copier.run(job, id, backups, (table, done, rows) => send("db:copying", job, table, done, rows))));
  ipcMain.on("db:copyStop", (_e, job) => { copier.stop(job); copier.forget(job); });
  // ---- the rows of two tables. They are in memory here, so the lock takes them too.
  const rowComparer = new RowComparer(), rowApplier = new RowApplier(rowComparer), noRows = () => { rowApplier.clear(); rowComparer.clear(); };
  lock.on("changed", s => { if (s.locked) noRows(); });
  lock.on("reset", noRows);
  ipcMain.handle("db:rowCompare", told(async (tab, from, to, at) => rowComparer.run(tab, side(from), side(to), at, step => send("db:rowComparing", tab, step))));
  ipcMain.handle("db:rowComparePage", told(async (tab, kind, page) => rowComparer.page(tab, kind, page)));
  ipcMain.handle("db:rowCompareValue", told(async (tab, kind, row, column) => rowComparer.value(tab, kind, row, column)));
  ipcMain.on("db:rowCompareStop", (_e, tab, forget) => { if (forget) { rowApplier.forget(tab); rowComparer.forget(tab); } else rowComparer.stop(tab); });
  // ---- tables into files. Where to is asked here, and never said by the window.
  const exporter = new Exporter();
  let exported = "";
  // ---- what a comparison would change, run or saved
  const intoSql = async (sender: WebContents, name: string, write: (file: string) => Promise<SqlFileAnswer>): Promise<SqlFileAnswer> => {
    const { BrowserWindow, app, dialog } = await import("electron"), w = BrowserWindow.fromWebContents(sender);
    const opts: SaveDialogOptions = { title: "Save SQL", defaultPath: path.join(app.getPath("downloads"), `${fileName(name)}.sql`), filters: [{ name: "SQL", extensions: ["sql"] }], properties: ["createDirectory", "showOverwriteConfirmation"] };
    const { filePath } = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (!filePath || lock.locked) return { canceled: true };
    const r = await write(filePath);
    if ("done" in r) exported = r.done.path;
    return r;
  };
  ipcMain.handle("db:rowApplyPlan", told(async (tab, into) => rowApplier.plan(tab, into)));
  ipcMain.handle("db:rowApply", told(async (tab, wish) => rowApplier.run(tab, wish, step => send("db:rowApplying", tab, step))));
  ipcMain.handle("db:rowApplySave", async (e, tab, wish) => told(() => intoSql(e.sender, `${rowApplier.nameOf(tab)}_rows`, file => rowApplier.save(tab, wish, file, step => send("db:rowApplying", tab, step))))(null));
  ipcMain.on("db:rowApplyStop", (_e, tab) => rowApplier.leave(tab));
  ipcMain.handle("db:matchSave", async (e, group, db, name, sql) => told(() => {
    const { product } = links.about(group), { head, foot } = around(product, [`Changes how tables of ${db} are made`, ...(product === "PostgreSQL" ? [] : ["Each statement stays as it runs. If one fails, the ones before it are kept"])], false);
    return intoSql(e.sender, `${name}_structure`, file => writeSql(file, [head, ...sql.map(s => `${s};\n`), foot]));
  })(null));
  ipcMain.handle("db:exportPlan", told(async (job, wish) => exporter.plan(job, side(wish.from), wish)));
  ipcMain.handle("db:export", async (e, job, id) => told(async (): Promise<ExportAnswer> => {
    const { BrowserWindow, app, dialog } = await import("electron");
    const w = BrowserWindow.fromWebContents(e.sender), { name, folder } = exporter.suggested(job, id), home = app.getPath("downloads");
    let file: string | undefined;
    if (folder) {
      const opts: OpenDialogOptions = { title: "Choose where to make a folder for the files", defaultPath: home, buttonLabel: "Export here", properties: ["openDirectory", "createDirectory"] };
      const [at] = (await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts))).filePaths;
      // A folder that is there is never written into.
      if (at) for (let i = 1; !file || fs.existsSync(file); i++) file = path.join(at, i > 1 ? `${name}_${i}` : name);
    } else {
      const opts: SaveDialogOptions = { title: "Export", defaultPath: path.join(home, name), properties: ["createDirectory", "showOverwriteConfirmation"] };
      file = (await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts))).filePath;
    }
    if (!file || lock.locked) return { canceled: true };
    const r = await exporter.run(job, id, file, (table, done, rows) => send("db:exporting", job, table, done, rows));
    if ("done" in r) exported = r.done.path;
    return r;
  })(null));
  ipcMain.on("db:exportStop", (_e, job) => { exporter.stop(job); exporter.forget(job); });
  ipcMain.on("db:exportShow", async () => { if (exported) (await import("electron")).shell.showItemInFolder(exported); });
  // ---- documents, the same two ways
  const docExporter = new DocExporter(), docImporter = new DocImporter();
  const ofDocs = (group: string, db: string): AskDocs => a => links.docs(group, db, a);
  ipcMain.handle("db:docExportPlan", told((job, wish) => docExporter.plan(job, ofDocs(wish.from.group, wish.from.database), wish)));
  ipcMain.handle("db:docExport", async (e, job, id) => told(async (): Promise<DocExportAnswer> => {
    const { BrowserWindow, app, dialog } = await import("electron"), w = BrowserWindow.fromWebContents(e.sender);
    const opts: SaveDialogOptions = { title: "Export", defaultPath: path.join(app.getPath("downloads"), docExporter.suggested(job, id)), properties: ["createDirectory", "showOverwriteConfirmation"] };
    const { filePath } = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (!filePath || lock.locked) return { canceled: true };
    const r = await docExporter.run(job, id, filePath, docs => send("db:docExporting", job, docs));
    if ("done" in r) exported = r.done.path;
    return r;
  })(null));
  ipcMain.on("db:docExportStop", (_e, job) => { docExporter.stop(job); docExporter.forget(job); });
  ipcMain.handle("db:docImportOpen", async (e, job, group, db) => told(() => choose(e.sender, "Choose a JSON or CSV file", "JSON and CSV", ["json", "jsonl", "ndjson", "csv", "tsv", "txt", "gz"], f => docImporter.choose(job, f, ofDocs(group, db))))(null));
  ipcMain.handle("db:docImportPlan", told((job, group, db, wish) => docImporter.plan(job, ofDocs(group, db), wish)));
  ipcMain.handle("db:docImport", told((job, group, db, id) => docImporter.run(job, id, ofDocs(group, db), s => send("db:docImporting", job, s))));
  const docCopier = new DocCopier();
  const docSide = ({ group, database }: { group: string; database: string }, fresh = false): DocSide => {
    const readOnly = !!databases.find(group).readOnly;
    if (!fresh) return { ask: ofDocs(group, database), readOnly };
    const it = links.freshDocs(group, database);
    return { ask: it.ask, readOnly, fresh: it };
  };
  // ---- how they are made, beside others
  const docMatcher = new DocMatcher();
  ipcMain.handle("db:docPair", told(async (here, a, there, b) => ({ parts: await comparePair(docSide(here), a, docSide(there), b) })));
  ipcMain.handle("db:docMatchPlan", told((job, model, to, pairs) => docMatcher.plan(job, docSide(model), docSide(to), pairs)));
  ipcMain.handle("db:docMatch", told((job, id, steps) => docMatcher.run(job, id, steps, (nth, of) => send("db:docMatching", job, nth, of))));
  ipcMain.on("db:docMatchStop", (_e, job, to) => { docMatcher.stop(job); docMatcher.forget(job, { ask: ofDocs(to.group, to.database), readOnly: false }); });
  ipcMain.handle("db:docCopyPlan", told((job, wish) => docCopier.plan(job, docSide(wish.from), docSide({ ...wish.to, database: wish.to.database.trim() }, wish.fresh), wish)));
  ipcMain.handle("db:docCopy", told((job, id) => docCopier.run(job, id, s => send("db:docCopying", job, s))));
  ipcMain.on("db:docCopyStop", (_e, job) => { docCopier.stop(job); docCopier.forget(job); });
  ipcMain.on("db:docImportStop", (_e, job) => { docImporter.stop(job); docImporter.forget(job); });
  // ---- a file into a table. Which one is asked here as well.
  const importer = new Importer(), scripts = new Scripts();
  type Chosen = { file: string; bytes: number } | { canceled: true };
  const choose = async (from: WebContents, title: string, name: string, extensions: string[], use: (file: string) => Promise<Chosen>): Promise<Chosen> => {
    const { BrowserWindow, dialog } = await import("electron");
    const w = BrowserWindow.fromWebContents(from);
    const opts: OpenDialogOptions = { title, buttonLabel: "Choose", properties: ["openFile"], filters: [{ name, extensions }, { name: "All files", extensions: ["*"] }] };
    const [file] = (await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts))).filePaths;
    return !file || lock.locked ? { canceled: true } : use(file);
  };
  ipcMain.handle("db:importOpen", async (e, job) => told(() => choose(e.sender, "Choose a CSV or JSON file", "CSV and JSON", ["csv", "tsv", "txt", "json", "jsonl", "ndjson", "gz"], f => importer.choose(job, f)))(null));
  ipcMain.handle("db:scriptOpen", async (e, job) => told(() => choose(e.sender, "Choose an SQL file", "SQL", ["sql", "gz"], f => scripts.choose(job, f)))(null));
  const scripting = (job: string) => (statements: number, part: number) => send("db:scripting", job, statements, part);
  ipcMain.handle("db:scriptPlan", told(async (job, group, database) => scripts.plan(job, side({ group, database, schema: "" }), scripting(job))));
  ipcMain.handle("db:script", told((job, id) => scripts.run(job, id, scripting(job))));
  ipcMain.on("db:scriptStop", (_e, job) => { scripts.stop(job); scripts.forget(job); });
  // ---- a whole database, or some tables, with the programs that come with it. A .sql file goes the way above.
  const native = new Native(() => { const f = store.load().dbTools; return Array.isArray(f) ? f.filter(d => typeof d === "string" && path.isAbsolute(d)) : []; });
  const telling = (job: string) => (lines: string[]) => send("db:native", job, lines);
  ipcMain.handle("db:backupPlan", told(async (job, wish) => native.backup(job, await links.way(wish.from.group, wish.from.database), wish)));
  ipcMain.handle("db:backup", async (e, job, id) => told(async (): Promise<NativeAnswer> => {
    const { BrowserWindow, app, dialog } = await import("electron"), w = BrowserWindow.fromWebContents(e.sender);
    const opts: SaveDialogOptions = { title: "Choose where to save", defaultPath: path.join(app.getPath("downloads"), native.suggested(job, id)), properties: ["createDirectory", "showOverwriteConfirmation"] };
    const { filePath } = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (!filePath || lock.locked) return { canceled: true };
    const r = await native.run(job, id, filePath, telling(job));
    if ("done" in r) exported = r.done.path;
    return r;
  })(null));
  ipcMain.handle("db:restoreOpen", async (e, job, script) => told(async () => {
    let archive = false;
    const r = await choose(e.sender, "Choose a backup", "Backups", ["dump", "backup", "archive", "sql", "gz"], async f => {
      archive = await native.choose(job, f);
      return archive ? { file: path.basename(f), bytes: fs.statSync(f).size } : scripts.choose(script, f);
    });
    return "canceled" in r ? r : { ...r, archive };
  })(null));
  ipcMain.handle("db:restorePlan", told(async (job, wish) => native.restore(job, await links.way(wish.to.group, wish.to.database), wish, async () => (await links.docs<DocObject[]>(wish.to.group, wish.to.database, { what: "collections" })).map(o => o.name))));
  ipcMain.handle("db:restore", told((job, id) => native.run(job, id, null, telling(job))));
  ipcMain.on("db:nativeStop", (_e, job) => { native.stop(job); native.forget(job); });
  ipcMain.handle("db:nativeFind", async e => told(async () => {
    let folder = "";
    const r = await choose(e.sender, "Choose the program", "Programs", ["*"], async f => { folder = await chosenFolder(f); return { file: f, bytes: 0 }; });
    if ("canceled" in r) return { found: false };
    store.save({ dbTools: [...new Set([folder, ...native.folders()])].slice(0, 20) });
    return { found: true };
  })(null));
  ipcMain.handle("db:importPlan", told(async (job, wish) => importer.plan(job, side(wish.to), wish)));
  ipcMain.handle("db:import", told((job, id) => importer.run(job, id, (rows, part, out) => send("db:importing", job, rows, part, out))));
  ipcMain.handle("db:importSave", async (e, job) => told(async () => {
    const { BrowserWindow, app, dialog } = await import("electron"), w = BrowserWindow.fromWebContents(e.sender);
    const opts: SaveDialogOptions = { title: "Save the rows that were left out", defaultPath: path.join(app.getPath("downloads"), importer.outName(job)), properties: ["createDirectory", "showOverwriteConfirmation"] };
    const { filePath } = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (!filePath || lock.locked) return { canceled: true as const };
    const r = await importer.saveOut(job, filePath);
    exported = r.path;
    return r;
  })(null));
  ipcMain.on("db:importStop", (_e, job) => { importer.stop(job); importer.forget(job); });
  ipcMain.on("db:unsaved", (_e, n, queries) => { unsaved.rows = Number(n) || 0; unsaved.queries = Number(queries) || 0; });
  // ---- SQL of your own
  ipcMain.handle("db:run", told((group, db, tab, sql, size) => links.ask<RunAnswer>(group, db, { what: "run", tab, sql, size })));
  // ---- an agent beside a query. The SQL is the window's, so it is asked for it.
  const asked = new Map<number, (a: PaneAnswer) => void>();
  let nextAsk = 0;
  const pane = (tab: string, what: PaneAsk) => new Promise<PaneAnswer>(resolve => {
    const n = ++nextAsk;
    const done = (a: PaneAnswer) => { clearTimeout(timer); asked.delete(n); resolve(a); };
    const timer = setTimeout(() => done({ error: "The pane did not answer." }), PANE_MS);
    asked.set(n, done);
    send("pane:ask", n, tab, what);
  });
  ipcMain.on("pane:answer", (_e, n, a) => { asked.get(n)?.(a); });
  const owl = new OwlDb({ databases, links, locked: () => lock.locked, pane, ran: (tab, what) => send("pane:ran", tab, what), dir: agentDir });
  ipcMain.handle("db:agent", attempt((group, db, tab, kind, command) => {
    const line = owl.command(kind, command), { env, cwd, end } = owl.begin(group, db, tab, kind);
    try {
      const info = sessions.create({ cwd }, { env, ended: end });
      return { ...info, mark: sessions.get(info.id)?.mark, line };
    } catch (err) { end(); throw err; }
  }));
  ipcMain.on("db:agentIn", (_e, tab, db) => owl.move(tab, db));
  ipcMain.handle("db:agents", attempt((group, may) => { databases.setAgents(group, may); return changed(); }));
  ipcMain.handle("db:result", told((group, db, tab, query) => links.ask<TablePage>(group, db, { what: "result", tab, query })));
  ipcMain.handle("db:cancel", told(async (group, db, tab) => ({ was: await links.ask<boolean>(group, db, { what: "cancel", tab }) })));
  ipcMain.on("db:back", (_e, group, db, tab) => { links.ask(group, db, { what: "back", tab }).catch(() => { /* gone with the connection */ }); });
  ipcMain.handle("sql:keep", attempt((group, key, text) => queries.keep(group, key, text)));
  ipcMain.handle("sql:read", attempt(async (group, key) => ({ text: await queries.read(group, key) })));
  ipcMain.on("sql:drop", (_e, key) => queries.drop(key));
  ipcMain.on("db:forget", (_e, group, db, tab) => { links.ask(group, db, { what: "forget", tab }).catch(() => { /* gone with the connection */ }); });
  ipcMain.handle("db:look", told((group, db, tab, at, text, typed) => links.ask<Looked>(group, db, { what: "linked", tab, at, text, typed: !!typed })));
  ipcMain.handle("db:bytes", told((group, db, at, whole) => links.ask<{ data: string }>(group, db, { what: "bytes", at, whole: !!whole })));
  ipcMain.handle("db:fileBytes", told(async (file, whole) => picked.bytes(file, !!whole)));
  ipcMain.handle("db:pick", async (e, column) => {
    const { BrowserWindow, dialog } = await import("electron");
    const w = BrowserWindow.fromWebContents(e.sender);
    const opts: OpenDialogOptions = { title: `Choose a file for ${column}`, properties: ["openFile", "showHiddenFiles"] };
    const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts)), file = r.filePaths[0];
    if (r.canceled || !file || lock.locked) return { file: null };
    return told(async () => ({ file: picked.add(file) }))(null);
  });
  ipcMain.handle("db:save", async (e, group, db, at, name) => {
    const { BrowserWindow, app, dialog } = await import("electron");
    const w = BrowserWindow.fromWebContents(e.sender);
    const opts = { title: `Save ${at.column}`, defaultPath: path.join(app.getPath("downloads"), path.basename(String(name)) || "value") };
    const r = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
    if (r.canceled || !r.filePath || lock.locked) return { bytes: null };
    const file = r.filePath;
    return told(() => links.ask<{ bytes: number }>(group, db, { what: "save", at, file }))(null);
  });
  ipcMain.handle("db:authority", async (e, group) => {
    const { BrowserWindow, dialog } = await import("electron");      // here, so that the rest can be tested without it
    const w = BrowserWindow.fromWebContents(e.sender);
    const opts: OpenDialogOptions = { title: "Choose the authority's certificate", properties: ["openFile", "showHiddenFiles"],
                                      filters: [{ name: "Certificates", extensions: ["pem", "crt", "cer"] }, { name: "All files", extensions: ["*"] }] };
    const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts));
    if (r.canceled || !r.filePaths[0] || lock.locked) return { ok: false };    // it can have locked with the dialog open
    try {
      if (fs.statSync(r.filePaths[0]).size > MAX_CERT) throw new Error("There is no certificate in that file.");
      const cert = readCert({ kind: "ca", pem: fs.readFileSync(r.filePaths[0], "utf8") });
      databases.find(group);
      databases.setCert(group, cert);
      changed();
      return { ok: true };
    } catch (err) { return { error: messageOf(err) }; }
  });
  return shown;
}
