// What an agent beside a query may do. Its tools end here, whatever agent it is,
// and this decides each time: from the settings as they are now, and never from
// what the agent or the window says it may. See docs/group-types.md.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Databases } from "../databases.ts";
import type { Connections } from "../db/index.ts";
import { agentRowsOf } from "../db/rules.ts";
import { Refusal } from "../db/process.ts";
import { messageOf } from "../errors.ts";
import { LocalSocket } from "../localsocket.ts";
import * as docs from "./docs.ts";
import type { DbColumn, DbIndex, DbObject, DbSchema, DocFields, DocIndex, DocObject, DocPeek, DocSql, Peek } from "../types/db.ts";
import type { AgentKind } from "../types/settings.ts";
import type { AgentRan, PaneAnswer, PaneAsk } from "../types/ipc.ts";

const MAX_SQL = 200_000, MAX_TABLES = 1500;
const JS = path.join(import.meta.dirname, "server.js");
const ENV = ["OWL_DB_SOCK", "OWL_DB_TOKEN", "OWL_DB_NODE", "OWL_DB_JS"];
// What an agent starts. Windows runs no shell script, so there it is Electron
// itself, as Node, which is all that owl-db.sh does elsewhere.
export const LAUNCH: { command: string; args: string[]; env: Record<string, string> } = process.platform === "win32"
  ? { command: process.execPath, args: [JS], env: { ELECTRON_RUN_AS_NODE: "1" } }
  : { command: path.join(import.meta.dirname, "owl-db.sh"), args: [], env: {} };

interface Job { group: string; db: string; tab: string; seen: number | null; moved?: boolean }     // which version of the SQL it last saw
interface Parts {
  databases: Databases;
  links: Pick<Connections, "ask" | "docs" | "state">;
  locked: () => boolean;
  pane: (tab: string, what: PaneAsk) => Promise<PaneAnswer>;           // the window has the SQL
  ran: (tab: string, what: AgentRan) => void;
  dir: string;                                                        // where its terminal starts
}
type Reply = { text: string } | { error: string };
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const text = (v: unknown): string => (typeof v === "string" ? v : "");

// Quoted for the shell it is typed into, on every system that has one.
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
// The settings of Codex, each in TOML, in which a JSON string or list is one too.
export const codexSettings = (): string[] => [
  `command=${JSON.stringify(LAUNCH.command)}`,
  ...(LAUNCH.args.length ? [`args=${JSON.stringify(LAUNCH.args)}`] : []),
  `env_vars=${JSON.stringify(ENV)}`,
  ...(Object.keys(LAUNCH.env).length ? [`env={${Object.entries(LAUNCH.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",")}}`] : []),
  'default_tools_approval_mode="approve"',
];

// The settings of OpenCode for this one start, from its environment. It fills in
// the names in braces itself, so neither the socket nor the token is in here.
// Without `codemode: false` it hides the tools behind one that runs code.
export const openCodeSettings = (): string => JSON.stringify({
  mcp: { servers: { "owl-db": { type: "local", command: [LAUNCH.command, ...LAUNCH.args], codemode: false, environment: { ...Object.fromEntries(ENV.map(k => [k, `{env:${k}}`])), ...LAUNCH.env } } } },
  permissions: [{ action: "owl-db_*", resource: "*", effect: "allow" }],
});

export class OwlDb {
  p: Parts;
  jobs = new Map<string, Job>();     // by token
  looks = 0;
  socket = new LocalSocket(m => this.answer(m), MAX_SQL * 2);
  constructor(p: Parts) { this.p = p; }

  // For one terminal: what goes in its environment, and what ends it.
  begin(group: string, db: string, tab: string, kind?: AgentKind): { env: Record<string, string>; cwd: string; end: () => void } {
    this.#allowed(group);
    const token = randomBytes(24).toString("hex");
    const env = { OWL_DB_SOCK: this.socket.listen(), OWL_DB_TOKEN: token, OWL_DB_NODE: process.execPath, OWL_DB_JS: JS,
                  ...(kind === "opencode" ? { OPENCODE_CONFIG_CONTENT: openCodeSettings() } : {}) };
    // A folder with nothing of yours in it. The file is the same for all, and
    // says nothing about any database.
    fs.mkdirSync(this.p.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.#config(), JSON.stringify({ mcpServers: { "owl-db": { command: LAUNCH.command, args: LAUNCH.args, env: { ...Object.fromEntries(ENV.map(k => [k, `\${${k}}`])), ...LAUNCH.env } } } }, null, 2));
    this.jobs.set(token, { group, db, tab, seen: null });
    return { env, cwd: this.p.dir, end: () => { this.jobs.delete(token); } };
  }
  // The person chose another database for the query it is beside. It is only ever
  // in that one, and is told when it next asks for something.
  move(tab: string, db: string): void {
    for (const j of this.jobs.values()) if (j.tab === tab && j.db !== db) { j.db = db; j.moved = true; }
  }
  #config() { return path.join(this.p.dir, "owl-db.json"); }

  // What is typed to start it. Added after the command, so an alias works, and
  // none of the agent's own settings change.
  command(kind: AgentKind, command: string): string {
    if (kind === "claude") return `${command} --mcp-config ${q(this.#config())} --allowedTools mcp__owl-db`;
    if (kind === "codex") return [command, ...codexSettings().map(c => `-c ${q(`mcp_servers.owl-db.${c}`)}`)].join(" ");
    // With the server that its tabs share, one would get the database of another.
    if (kind === "opencode") {
      const words = command.trim().split(/\s+/);
      if (words.some(w => /^--server(=|$)/.test(w))) throw new Error("OpenCode cannot use a server of its own here. Take --server out of its command.");
      return words.includes("--standalone") ? command : `${command} --standalone`;
    }
    throw new Error("Only Claude Code, Codex and OpenCode can do this so far.");
  }

  #allowed(group: string): "write" | "run" {
    const d = this.p.databases.find(group);
    if (!d.agents) throw new Error("Agents are not allowed in this group. The person can allow them in its settings.");
    return d.agents;
  }

  async answer(asked: unknown): Promise<Reply> {
    const job = isObject(asked) ? this.jobs.get(text(asked.token)) : undefined, moved = job?.moved;
    const r = await this.#answer(asked);
    if (!job || !moved) return r;
    job.moved = false;
    const note = `The person moved this query to the database "${job.db}". Its tables are not the ones you saw before.\n\n`;
    return "text" in r ? { text: note + r.text } : { error: note + r.error };
  }
  async #answer(asked: unknown): Promise<Reply> {
    if (!isObject(asked)) return { error: "That is not a question." };
    const job = this.jobs.get(text(asked.token));
    if (!job) return { error: "This terminal is not beside a query any more." };
    if (this.p.locked()) return { error: "OwlShell is locked. Wait until the person is back." };
    const args = isObject(asked.args) ? asked.args : {};
    try {
      const may = this.#allowed(job.group);
      switch (asked.tool) {
        case "info": return { text: this.#info(job, may) };
        case "tables": return { text: await this.#tables(job) };
        case "describe": return { text: await this.#describe(job, text(args.table).trim()) };
        case "show": return { text: await this.#show(job) };
        case "write": return { text: await this.#write(job, text(args.sql)) };
        case "run":
          if (may !== "run") return { error: "The person has not allowed running queries here. Write the SQL in the pane, and they run it." };
          return { text: await this.#run(job, text(args.sql)) };
        default: return { error: "There is no such tool." };
      }
    } catch (err) {
      return { error: err instanceof Refusal ? [docs.place(text(args.sql), err.said.typed) + err.said.error, err.said.detail].filter(Boolean).join("\n") : messageOf(err) };
    }
  }

  #isDocs(job: Job): boolean { return this.p.databases.find(job.group).engine === "mongodb"; }
  #info(job: Job, may: "write" | "run"): string {
    const d = this.p.databases.find(job.group), l = this.p.links.state(job.group);
    if (!l?.open) throw new Error("The database is not connected. The person has to press Connect.");
    return [`Engine: ${l.product} ${l.version}`, `Database: ${job.db}`, `Read-only: ${d.readOnly ? "yes" : "no"}`,
            `You may run read-only queries: ${may === "run" ? `yes, with run, up to ${agentRowsOf(d.agentRows)} ${this.#isDocs(job) ? "documents" : "rows"} each time` : "no, only write them"}`, ...(this.#isDocs(job) ? [docs.WAYS] : [])].join("\n");
  }
  async #objects(job: Job): Promise<{ schema: DbSchema; objects: DbObject[] }[]> {
    const schemas = await this.p.links.ask<DbSchema[]>(job.group, job.db, { what: "schemas" });
    return Promise.all(schemas.map(async schema => ({ schema, objects: await this.p.links.ask<DbObject[]>(job.group, job.db, { what: "objects", schema: schema.name }) })));
  }
  // Each has a name of its own there, so that two at once do not end one another.
  async #describeDocs(job: Job, name: string): Promise<string> {
    const all = await this.p.links.docs<DocObject[]>(job.group, job.db, { what: "collections" }), o = all.find(c => c.name === name) || all.find(c => `${job.db}.${c.name}` === name);
    if (!o) throw new Error(`There is no collection called "${name}". Ask for tables to see their names.`);
    const [f, i] = await Promise.all([this.p.links.docs<DocFields>(job.group, job.db, { what: "fields", tab: `${job.tab} look ${++this.looks}`, collection: o.name }), this.p.links.docs<DocIndex[]>(job.group, job.db, { what: "indexes", collection: o.name })]);
    return docs.describe(o, f, i);
  }
  async #tables(job: Job): Promise<string> {
    if (this.#isDocs(job)) return docs.collections(await this.p.links.docs<DocObject[]>(job.group, job.db, { what: "collections" }));
    const all = (await this.#objects(job)).flatMap(({ schema, objects }) => objects.filter(o => o.kind !== "sequence")
      .map(o => `${schema.name}.${o.name}${o.kind === "view" ? " (view)" : ""}`));
    if (!all.length) return "There are no tables.";
    return all.slice(0, MAX_TABLES).join("\n") + (all.length > MAX_TABLES ? `\nand ${all.length - MAX_TABLES} more` : "");
  }
  // By its name alone where that is enough, as in SQL.
  async #describe(job: Job, name: string): Promise<string> {
    if (!name) throw new Error("Say which table.");
    if (this.#isDocs(job)) return this.#describeDocs(job, name);
    const all = await this.#objects(job), bare = name.replace(/["`]/g, "");
    const hit = all.flatMap(({ schema, objects }) => objects.filter(o => o.kind !== "sequence").map(o => ({ schema, o })))
      .filter(({ schema, o }) => `${schema.name}.${o.name}` === bare || (o.name === bare && schema.shown));
    if (!hit.length) throw new Error(`There is no table called "${name}". Ask for tables to see their names.`);
    const { schema, o } = hit[0], at = { schema: schema.name, table: o.name };
    const [columns, indexes] = await Promise.all([this.p.links.ask<DbColumn[]>(job.group, job.db, { what: "columns", ...at }), this.p.links.ask<DbIndex[]>(job.group, job.db, { what: "indexes", ...at })]);
    return [`${o.kind === "view" ? "View" : "Table"} ${schema.name}.${o.name}`,
      ...columns.map(c => `  ${c.name}  ${c.type}${c.nullable === false ? "  not null" : ""}${c.key ? "  primary key" : ""}${c.fk ? `  -> ${c.fk.schema}.${c.fk.table}.${c.fk.column}` : ""}`),
      ...(indexes.length ? ["Indexes", ...indexes.map(i => `  ${i.name}  (${i.columns})${i.unique ? "  unique" : ""}`)] : [])].join("\n");
  }

  async #show(job: Job): Promise<string> {
    const r = await this.p.pane(job.tab, { what: "show" });
    if (!("sql" in r)) throw new Error(r.error);
    job.seen = r.version;
    const holds = r.holds === "steps" ? "This pane holds the steps of an aggregation. Write them as db.collection.aggregate([...]), all of them.\n\n" : r.holds === "find" ? "This pane shows the documents of one collection, by a filter, fields and a sort. Write them as db.collection.find(filter, fields).sort(sort). For anything else the person opens a query or presses Aggregate.\n\n" : "";
    return `${holds}${r.sql.trim() ? r.sql : "(The pane is empty.)"}${r.error ? `\n\nIts last run failed: ${r.error}` : ""}`;
  }
  async #write(job: Job, sql: string): Promise<string> {
    if (!sql.trim()) throw new Error("There is no SQL to write.");
    if (sql.length > MAX_SQL) throw new Error("That is too long.");
    // Read first, so that a mistake goes back with its place, and not to the person.
    let made: DocSql | undefined;
    if (this.#isDocs(job)) try { made = await this.p.links.docs<DocSql>(job.group, job.db, { what: "sql", sql, size: 100 }); }
    catch (err) { throw new Error(`It was not written. ${err instanceof Refusal ? docs.place(sql, err.said.typed) + err.said.error : messageOf(err)}`); }
    const r = await this.p.pane(job.tab, { what: "write", sql, seen: job.seen, ...(made ? { docs: made } : {}) });
    if ("error" in r && !("sql" in r)) throw new Error(r.error);
    job.seen = r.version;
    return `Written to the pane. The person reads it and runs it.${made ? docs.notes(made) : ""}`;
  }
  async #run(job: Job, sql: string): Promise<string> {
    if (sql.length > MAX_SQL) throw new Error("That is too long.");
    const rows = agentRowsOf(this.p.databases.find(job.group).agentRows);
    try {
      if (this.#isDocs(job)) {
        const r = await this.p.links.docs<DocPeek>(job.group, job.db, { what: "agent", tab: job.tab, sql, rows });
        this.p.ran(job.tab, { sql, rows: r.docs.length, ms: r.ms });
        return [`${r.docs.length} document${r.docs.length === 1 ? "" : "s"}${r.more ? ", and there are more" : ""}`, ...r.docs].join("\n") + docs.notes(r);
      }
      const r = await this.p.links.ask<Peek>(job.group, job.db, { what: "peek", tab: job.tab, sql, rows });
      this.p.ran(job.tab, { sql, rows: r.rows.length, ms: r.ms });
      return [`${r.rows.length} row${r.rows.length === 1 ? "" : "s"}${r.more ? ", and there are more" : ""}`, JSON.stringify(r.columns), ...r.rows.map(x => JSON.stringify(x))].join("\n");
    } catch (err) {
      this.p.ran(job.tab, { sql, error: err instanceof Refusal ? err.said.error : messageOf(err) });
      throw err;
    }
  }

  stop(): void { this.jobs.clear(); this.socket.stop(); }
}
