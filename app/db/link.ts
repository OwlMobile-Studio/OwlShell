// What the files here have in common. Next to nothing but types.
import type { Duplex } from "node:stream";
import type { ConnectionOptions } from "node:tls";
import type { Certificate, Database } from "../types/settings.ts";
import type { Product, SqlProduct, ServerCert } from "../types/ipc.ts";
import type { SignIn } from "../sshclient.ts";
import type { DocWho, DocWhoWish, DocCopyWish, DocShape, DocFormat, DocImportWish, DocSource, DocWish, DocChanges, DocOp, DocQuery, DocSteps, Typed, DbColumn, DbIndex, DbName, DbWho, AccountWish, RoleList, RoleView, RoleWish, DbObject, DbSchema, ResultQuery, Change, SequenceMade, Shape, TableBlank, TableChanges, TableQuery } from "../types/db.ts";
import type { Wheres } from "./picked.ts";
import type { At } from "./browse.ts";
import type { Ddl, Index, Table, View } from "./ddl.ts";
import type { Step } from "./move.ts";
import type { Dialect } from "./sql.ts";

// ---- an engine -------------------------------------------------------------
// What is known of an open connection, whichever it is. Each engine has a file
// beside this one, and only that one knows its driver.
export interface Link {
  product: SqlProduct;
  version: string;
  close(): Promise<void>;
  dialect: Dialect;
  databases(): Promise<DbName[]>;    // on the whole server, but for its own
  roles(): Promise<RoleList>;
  role(who: DbWho): Promise<RoleView | null>;      // and what it may do in this database. Null when it is gone
  schemas(): Promise<DbSchema[]>;
  objects(schema: string): Promise<DbObject[]>;
  columns(schema: string, table: string): Promise<DbColumn[]>;
  indexes(schema: string, table: string): Promise<DbIndex[]>;
  // For changing how a table is made.
  ddl: Ddl;
  structure(schema: string, table: string): Promise<Table>;
  viewsOn(schema: string, table: string, column: string): Promise<string[]>;     // that would break, where the server lets them
  view(schema: string, name: string): Promise<View | null>;
  sequence(schema: string, name: string): Promise<SequenceMade | null>;
  usedBy(schema: string, name: string): Promise<string[]>;     // a view or a sequence, by what would break as well
  ties(schema: string, name: string): Promise<Ties | null>;    // null when there is no such table
  blank(schema: string): Promise<TableBlank>;
  size(schema: string, table: string): Promise<number | null>;   // about how many bytes its rows take, without its indexes
  dropsIndex(i: Index): boolean;     // when one of its columns goes, or only takes it out
  finalEach: boolean;                // a change like that cannot be taken back
  // Every value as its text, which keeps a number exactly as it is.
  rows(sql: string, params: string[]): Promise<(string | null)[][]>;
  // The same, given up after a few seconds: for what is asked while somebody types.
  quick(sql: string, params: string[]): Promise<(string | null)[][]>;
  // One value, whatever its size and kind.
  whole(sql: string, params: string[]): Promise<string | Buffer | null>;
  // One statement as it was typed, and no more of its rows than `keep` allows.
  // `enough` is told when there are more, for an engine that cannot just leave them.
  run(sql: string, keep: { rows: number; bytes: number; enough: () => void }): Promise<Got>;
  // For a copy. Everything that is read after `snapshot` is as it was at that moment.
  snapshot(): Promise<void>;
  stream(sql: string, own?: boolean): Stream;       // all rows of it. One at a time, and nothing else beside it. `own`: SQL of your own, whose bytes come as hex
  loading(): Promise<void>;          // takes values in the words that `stream` gives them, in a transaction
  trusting(on: boolean): Promise<void>;     // rows of a new table, whose links held where they come from
  id: number;                        // the server's name for this connection
  stop(id: number): Promise<void>;   // ends what another one is running
  readOnly(on: boolean): Promise<void>;   // begins a transaction that cannot write, or takes it back
  // For saving rows, on a connection that is only for that.
  begin(): Promise<void>;            // strict, and not waiting long for a row that somebody else holds
  change(sql: string, params: (string | Uint8Array | null)[]): Promise<number>;     // how many rows it was
  commit(): Promise<void>;
  rollback(): Promise<void>;
  largest(): Promise<number | null>;        // bytes in one statement, or null when it is no matter
  atomic(schema: string, table: string): Promise<boolean>;    // whether that table can take anything back
  settle(): Promise<void>;           // takes a stop that came too late, before the next statement would
}
// The next rows, or none at the end. As text, with times in UTC. Cut, its
// connection is gone: a goodbye would wait behind all that was not read.
export interface Stream { next(): Promise<(string | null)[][]>; cut(): void }
export const PART = { rows: 1000, chars: 2 * 1024 * 1024 };
export interface Fell { at: number; said: Said }
export interface Facts { bytes: number | null; refer: string[]; atomic: boolean; links: number }     // `links`: its own foreign keys. Counted on MariaDB and MySQL
// What a table hangs together with. A name from another schema has it in front.
export interface Ties {
  refer: string[];                   // other tables with a foreign key to it
  views: string[];
  under: string[];                   // its partitions, and the tables that inherit from it
  parts: boolean;                    // `under` are partitions, which go with it
  owns: string[];                    // the sequences that number it
  restarts: boolean;                 // emptied, it numbers from 1 again
}
export type Raw = string | Buffer | null;
export const hexed = (v: Raw): string | null => (Buffer.isBuffer(v) ? v.toString("hex") : v);
export interface Got { changed: number | null; columns: DbColumn[] | null; rows: Raw[][]; capped: boolean }
// What `try` found out about SQL of your own. `more`: there are rows after these.
export interface Tried { columns: DbColumn[]; rows: (string | null)[][]; more: boolean }
export interface Opening {
  to: Database;
  password: string;
  socket: Duplex;                    // the way there, already open
  tls: ConnectionOptions | null;     // null for none
  onLost: () => void;                // never after close()
}

// ---- between the app and the process of a connection -----------------------
// `row`, of rows that were put: it is one of those that does not fit, or refers to
// one that is not there. Without it something else is wrong.
export interface Said { error: string; detail?: string; row?: "bad" | "link"; typed?: Typed }
export interface Order { to: Database; password: string; ssh?: SignIn }
// Each is about one database: `db`, or null for the one that was opened first.
// Of the connection itself, and not of one database: a socket for a program that comes
// with the server. `unrelay` answers why the last connection to it failed, or null.
export type Wide = { what: "relay"; path: string; idle?: boolean } | { what: "unrelay"; path: string };
// Of MongoDB, which is asked nothing else. "databases" and "shut" are for every engine.
// `path`: which field of which field, counted.
export type DocAsk = { what: "collections" } | { what: "sizes" }
  | { what: "find" | "count"; tab: string; query: DocQuery }
  | { what: "sql"; sql: string; size: number }
  | { what: "steps"; tab: string; query: DocSteps; page: number; size: number; again: boolean }
  | { what: "sample"; tab: string; query: DocSteps }
  | { what: "stepsText"; query: DocSteps }
  | { what: "target"; tab: string; query: DocSteps }
  | { what: "write"; tab: string; id: number }
  | { what: "draft"; tab: string; of: { doc: number } | { was: string | null; now: string } | null; op: DocOp | null }
  | { what: "peek"; was: string | null; now: string; path: number[]; from: number }
  | { what: "json"; tab: string; of: { doc: number } | { now: string } | null; copy: boolean }
  | { what: "review"; tab: string; changes: DocChanges }
  | { what: "apply"; tab: string; id: number }
  | { what: "fields"; tab: string; collection: string }
  | { what: "indexes" | "made"; collection: string }
  | { what: "intend"; tab: string; wish: DocWish; look: boolean }
  | { what: "carry"; tab: string; id: number }
  | { what: "agent"; tab: string; sql: string; rows: number }      // read-only, and little of it
  // Files. `tab` is the dialog that they are for.
  | { what: "outline" | "give"; tab: string; from: DocSource; as: DocFormat }
  | { what: "more" | "fileEnd"; tab: string }
  | { what: "fileOpen"; tab: string; file: string }
  | { what: "fileLook"; tab: string; wish: DocImportWish }
  | { what: "fileStep"; tab: string; id: number }
  // From one place to another. The first three are for where it comes from, and the rest
  // for where it goes. `nth` is one of what was shown.
  | { what: "copyShapes"; names: string[] }
  // Two that were read, and what makes the ones here like others.
  | { what: "pair"; here: DocShape; there: DocShape }
  | { what: "matchPlan"; tab: string; model: DocShape[]; names: string[] }
  | { what: "matchStep"; tab: string; id: number; nth: number }
  | { what: "copyRead"; tab: string; collection: string; ids: boolean }
  | { what: "copyMore" | "copyUndo"; tab: string }
  | { what: "copyPlan"; tab: string; wish: DocCopyWish; shapes: DocShape[] }
  | { what: "copyMake" | "copyEnd"; tab: string; id: number; nth: number }
  | { what: "copyCheck" | "copyPut"; tab: string; id: number; nth: number; docs: Uint8Array }
  // Who there is, and what they may do in this database. The password is only here when it runs.
  | { what: "people" }
  | { what: "person"; who: DocWho }
  | { what: "whoPlan"; tab: string; wish: DocWhoWish }
  | { what: "whoRun"; tab: string; id: number; password: string }
  | { what: "stop" | "leave"; tab: string }
  | { what: "open"; tab: string; doc: number; path: number[]; from: number }
  | { what: "text"; tab: string; doc: number | { was: string | null; now: string }; path: number[] };
// Apart from what is asked in SQL, as some of it has the same name.
export interface OfDocs { docs: DocAsk }
export type Ask =
  | { what: "databases" }
  | { what: "roles" }
  | { what: "role"; who: DbWho }
  | { what: "grants"; tab: string; wish: RoleWish }
  | { what: "grant"; tab: string; id: number }     // what was shown
  | { what: "account"; tab: string; wish: AccountWish }
  | { what: "saveAccount"; tab: string; id: number; password: string }
  | { what: "alone"; sql: string }             // one statement outside of any transaction, as making a database has to be
  | { what: "shut" }                           // a database, with what its tabs have open
  | { what: "schemas" }
  | { what: "objects"; schema: string }
  | { what: "page"; tab: string; query: TableQuery }
  | { what: "count"; tab: string; query: TableQuery }
  | { what: "value"; at: At }
  | { what: "save"; at: At; file: string }
  | { what: "bytes"; at: At; whole: boolean }
  | { what: "linked"; tab: string; at: { schema: string; table: string; column: string }; text: string | null; typed: boolean }
  | { what: "run"; tab: string; sql: string; size: number }
  | { what: "columns" | "indexes"; schema: string; table: string }
  | { what: "peek"; tab: string; sql: string; rows: number }      // an agent's: read-only, and little of it
  | { what: "result"; tab: string; query: ResultQuery }
  | { what: "cancel"; tab: string }
  | { what: "review"; tab: string; changes: TableChanges; files?: Wheres }
  | { what: "apply"; tab: string; id: number }     // of the review that was shown
  | { what: "structure"; schema: string; table: string }
  | { what: "object"; kind: "view" | "sequence"; schema: string; name: string }
  | { what: "blank"; schema: string }
  | { what: "shape"; tab: string; schema: string; table: string; to: Shape }
  | { what: "match"; tab: string; schema: string; changes: Change[] }
  | { what: "rematch"; tab: string; id: number; steps: number[]; backups: string[] }
  | { what: "reshape"; tab: string; id: number }   // the change that was shown
  | { what: "facts"; schema: string; table: string }
  | { what: "size"; schema: string; table: string }      // null when the server does not say
  // A copy: one end gives, and the other takes. An export only has the first. `job` is its name on both.
  | { what: "give"; job: string; sql: string }     // the first one also sets the moment
  | { what: "more"; job: string }
  // The rows of a result, for a file. `id` is of the run that gave them.
  | { what: "kept"; tab: string }
  | { what: "keeps"; tab: string; id: number; sort: ResultQuery["sort"]; from: number; most?: number }
  | { what: "again"; job: string; tab: string; id: number }     // runs it once more, only to read. Then `more`, as after `give`
  // SQL of your own that no tab has run, for a file of its rows. Both only read.
  | { what: "try"; job: string; sql: string; rows: number }     // its columns, and the first few rows as a sample
  | { what: "own"; job: string; sql: string }                   // all of its rows. Then `more`, as after `give`
  | { what: "take"; job: string; steps: Step[] }
  // The statements of a file. `whole` for one transaction around them.
  | { what: "script"; job: string; whole: boolean }
  | { what: "does"; job: string; sql: string[] }     // answers with the one that failed, if any
  | { what: "put"; job: string; into: string; each: string[]; rows: (string | null)[][]; free: boolean; after?: string }     // `after` the values
  | { what: "edits"; job: string; list: { sql: string; params: (string | null)[] }[] }     // answers with how many rows it was
  | { what: "also"; job: string; sql: string[]; free?: boolean }
  | { what: "look"; job: string; sql: string }
  | { what: "keep"; job: string }
  | { what: "undo"; job: string }              // answers with the SQL that is left to do
  | { what: "halt" | "given"; job: string }    // stops what runs of it, and: no more of it is needed
  | { what: "back"; tab: string }              // a table's tab, done with SQL of your own
  | { what: "forget"; tab: string };
export type ToWorker = { connect: Order } | { close: true } | { n: number; db: string | null; ask: Ask | Wide | OfDocs };
export interface Failure { said: Said; password?: true; cert?: { why: ServerCert["why"]; pem: Certificate["pem"]; at?: string } }
export type FromWorker =
  | { connected: { product: Product; version: string; copyOf?: string } }
  | { failed: Failure }
  | { lost: true }
  | { n: number; value: unknown }
  | { n: number; said: Said };
