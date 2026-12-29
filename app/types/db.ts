// What a database has in it, as the window asks for it. Types only: both
// sides and the process of the connection use them.
import type { FILTER_OPS } from "../db/rules.ts";
import type { SqlProduct } from "./ipc.ts";

export interface DbName { name: string; allowed: boolean }              // whether you may open it
export interface DbSchema { name: string; shown: boolean; count: number }    // `shown`: found without naming it
export interface DbObject { name: string; kind: "table" | "view" | "sequence"; rows: number | null }   // the database's own estimate
// What a database of MongoDB has in it.
// What you ask of a collection, each part as text that mongosh would take.
export interface DocQuery { collection: string; filter: string; fields: string; sort: string; page: number; size: number; skip?: number; limit?: number | null }     // skip and limit: of all of it, and not of a page
// Where a mistake is in what you typed, by its character.
export interface Typed { part: "filter" | "fields" | "sort" | "sql" | "step" | "keys" | "partial" | "rules"; at: number; step?: number }          // -1: it does not say where
// A value as its text, or what is in it. `size`: of a list or an object how much is in
// it, which can be more than `kids` has, and of a text that is `cut` how long it is.
// `mark`: in one you changed, what is different. "in": something inside it is.
// `was`: what a changed one is without your change.
export interface DocNode { t: string; text: string; size?: number; cut?: true; mark?: "new" | "ch" | "gone" | "in"; was?: string; kids?: { name: string; value: DocNode }[] }
// One change. The path is by name, and in a list by place.
export type DocOp =
  | { do: "set"; path: string[]; type: string; text: string }
  | { do: "remove" | "revert"; path: string[] }
  | { do: "json"; text: string };
// A document you changed: its bytes as they were and as they will be, which only go back
// and forth. `same`: nothing is different any more. `id`: to tell it by.
export interface DocDraft { was: string | null; now: string; node: DocNode; same: boolean; id: string; key: string }
export interface DocChanges { collection: string; changed: { key: string; was: string; now: string | null }[]; added: { key: string; now: string }[] }
export interface DocReview { id: number; commands: string[]; atomic: boolean }
// `done`: what was saved before it ended, by key. In `clashes` a document is as it is
// there now, with your changes on it. One without `was` is gone.
export type DocSaved = { saved: number } | { done: string[] } & (
  | { clashes: { key: string; paths: string[][]; was: string | null; now: string | null }[] }
  | { failed: { error: string; detail?: string } }
  | { unsure: string });
// `all`: every document is read for it. `sorts`: they are sorted without an index.
export interface DocPlan { index: string | null; all: boolean; sorts: boolean }
export interface DocPage {
  docs: DocNode[];
  more: boolean;
  from: number;                     // how many come before this page
  short: boolean;                   // they are so big that fewer fit
  ms: number;
  plan: DocPlan | null;             // null when the server did not say
  command: string;                  // the same for mongosh
  keys: string[] | null;            // what each is told by, or null where they cannot be changed
  total?: number;                   // of steps: how many came out
  capped?: true;                    // and there were more than are kept
}
// A field of a sample: in how many it is, out of those that could have it, and what it
// holds. More than one type can be a mistake.
export interface DocField { path: string[]; n: number; of: number; types: { t: string; n: number }[]; values: string[] }
export interface DocIndex { name: string; keys: { name: string; way: string }[]; unique: boolean; partial: boolean }
export interface DocPeek { docs: string[]; more: boolean; ms: number; notes: string[] }       // for an agent: each as text
export interface DocFields { fields: DocField[]; docs: number; more: boolean; ms: number }      // more: there are too many to show
// What a SELECT or a db.users.find() became. `command` is the first page of it, as it will run.
export interface DocSql {
  collection: string;
  filter: string; fields: string; sort: string;
  skip: number;
  limit: number | null;
  names: string[];
  asksId: boolean;
  nulls: boolean;                   // it sorts, and does not say where null goes
  notes: string[];
  command: string;
  steps?: DocStep[];                // it is worked out in steps, and then there is no filter
}
// One step of an aggregation, as it was typed. One that is `off` is left out.
export interface DocStep { op: string; text: string; off?: true }
export interface DocSteps { collection: string; steps: DocStep[] }
// What comes out of a step, from a sample. `wait`: one before it is not right.
export type DocSample = { off: true } | { wait: true } | { writes: true } | { error: string; at: number } | { docs: DocNode[]; more: boolean };
// Where steps would write, before they do. `there`: what it is now, if it is there.
export interface DocWrite { id: number; database: string; collection: string; how: "replace" | "merge"; matched: string; fresh: string; there: DocObject["kind"] | null; count: number | null; command: string }
// How a collection is made. `used`: since when, and only on this server. Each part that
// is null was not to be had.
export interface DocMadeIndex { name: string; keys: string; unique: boolean; sparse: boolean; hidden: boolean; expires: number | null; partial: string | null; used: { n: number; since: number } | null; bytes: number | null }
export interface DocRules { text: string; filter: boolean; action: string; level: string }       // filter: it is one, and no JSON Schema
export interface DocMade { indexes: DocMadeIndex[]; rules: DocRules | null; capped: { bytes: number } | null }
// What you want to do to a collection, and what that means for what is in it now.
export type DocWish = { collection: string } & (
  | { do: "create"; kind: "collection" | "capped" | "timeseries"; mb: number | string; time: string; meta: string }
  | { do: "index"; keys: string; unique: boolean; expires: number | null; partial: string }
  | { do: "dropIndex"; name: string }
  | { do: "rules"; text: string; action: string; was: { text: string; action: string } }
  | { do: "empty" | "drop" });
export interface DocPlanned {
  id: number;                       // 0: only the command, to be shown while you type
  command: string;
  count?: number | null;            // the documents that go
  guess?: true;                     // that many is the server's guess
  views?: string[];                 // they read it, and stop working
  goes?: number | null;             // older than an index lets them be. Null here and below: it took too long to look
  doubles?: { count: number; some: { key: string; n: number }[] } | null;
  breaks?: { count: number; some: string[] } | null;
  level?: string;
  index?: DocMadeIndex;             // the one that goes
}
// ---- documents in files. What is written: what a tab shows, or all of a collection.
export type DocSource = { query: DocQuery } | { steps: DocSteps };
// `fields`: the columns of a CSV, or null for all that were found.
export interface DocFormat { format: "ejson" | "json" | "csv"; lines: boolean; fields: string[][] | null; separator: string; names: boolean; bom: boolean }
export interface DocExportWish { from: { group: string; database: string }; what: DocSource; as: DocFormat; gzip: boolean }
// The first documents, and what the file will look like. `about`: how many there are, as far as the server knows.
export interface DocOutline { fields: string[][]; sample: string; about: number | null; say: string[]; none?: true }
export interface DocExportPlan extends DocOutline { id: number; name: string; no?: string }
export type DocExportAnswer = { done: { path: string; bytes: number; docs: number; say: string[] } } | { failed: { error: string; detail?: string } } | { canceled: true };
// A file into a collection. What a cell of a CSV becomes; null: the column is left out.
export type DocCell = "string" | "number" | "bool" | "date" | "objectId" | "json";
export interface DocImportWish {
  collection: string;
  fresh: boolean;                   // it is made for it
  separator: string | null;         // null, for each of these: as OwlShell sees it
  encoding: "utf8" | "utf16" | "windows" | null;
  names: boolean | null;
  types: (DocCell | "out" | null)[] | null;
  there: "stop" | "skip" | "replace";      // when a document with its _id is there
  bad: "stop" | "skip";
}
export interface DocImportPlan {
  id: number;
  docs: number;
  ids: number;                      // how many have an _id of their own
  words: number;                    // values in the words of Extended JSON
  read: { separator: string; encoding: "utf8" | "utf16" | "windows"; names: boolean } | null;     // of a CSV
  columns: { name: string; type: DocCell; out: boolean; sample: (string | null)[] }[];
  sample: string[];                 // the first ones, as they will be
  kind: DocObject["kind"] | null;   // what is there by that name
  clashes: { n: number; some: string[] };      // the _ids that are there already
  bad: LeftOut;
  say: string[];
  no?: string;
}
export interface DocImportStep { docs: number; part: number; added: number; replaced: number; skipped: number; out: number; over?: DocImportAnswer }
export type DocImportAnswer =
  | { done: { added: number; replaced: number; skipped: number; out: LeftOut } }
  | { failed: { error: string; detail?: string; line?: number }; left: number; stays?: true }     // left: how many are in it now. `stays`: the new collection could not be removed
  | { unsure: string; left: number };
// ---- collections that go to another place. `fresh`: into a database that is not there
// yet. `there`: when a collection is, and `same`: when a document with that _id is.
export interface DocCopyWish {
  from: { group: string; database: string };
  to: { group: string; database: string };
  fresh: boolean;
  what: "both" | "made" | "docs";
  items: { from: string; to: string }[];
  there: "stop" | "skip" | "add";
  same: "stop" | "skip" | "replace";
}
// How one is made, as the server says it. `options` and `indexes` are documents in base64.
export interface DocShape { name: string; kind: DocObject["kind"]; options: string; indexes: string[]; about: number | null }
// Two of them side by side. Null is what that side does not have.
export interface DocPart { kind: "kind" | "index" | "rules" | "option" | "reads" | "steps"; name: string; here: string | null; there: string | null; same: boolean }
// What makes one like the other. `on`: it is chosen at first. `no`: why it cannot be done.
export interface DocMatchStep { collection: string; what: "rules" | "add" | "change" | "remove"; name: string; commands: string[]; notes: string[]; on: boolean; no?: string }
export interface DocMatchPlan { id: number; steps: DocMatchStep[]; cannot: { collection: string; what: string }[] }
// `at`: the step that did not go. `back`: the index that it took away is there again, or is gone.
export type DocMatchAnswer =
  | { done: number; failed?: undefined; unsure?: undefined }
  | { failed: { error: string; detail?: string }; unsure?: undefined; done: number; at?: number; back?: "again" | "gone" }
  | { unsure: string; failed?: undefined; done: number; at?: number };
// Users and roles of MongoDB. `db`: where they are kept, which is not where they have rights.
export interface DocWho { kind: "user" | "role"; name: string; db: string }
// `partial`: why these are not all. `roles` is null when they may not be seen.
export interface DocWhoList { users: (DocWho & { me?: true })[]; roles: DocWho[] | null; makes: { user: boolean; role: boolean }; partial?: string }
// One collection, or all of them where it has no name. `own`: rights of the role itself.
// `via`: by right, the roles that give it. `gone`: there is no such collection.
export interface DocWhoRow { collection: string; own: string[]; via: Record<string, string[]>; gone?: true }
export interface DocWhoView {
  who: DocWho;                      // without a name it is a new one
  me: boolean;
  homes: string[];                  // where a new one can be kept
  roles: { name: string; on: boolean; made?: { rights: { collection: string; actions: string[] }[]; roles: string[] } }[];      // those of this database. `made`: not the server's own
  others: string[];                 // roles they have in other databases
  rows: DocWhoRow[];
  more: string[];                   // rights that are in no row or column
  notes: string[];
  from: { text: string; no?: string } | null;      // the addresses of a user. `no`: why they cannot be changed here
  holders: string[] | null;         // who has this role, or null when that may not be seen
  outside: boolean;                 // it is not MongoDB that keeps the password
  may: { roles: boolean; settings: boolean; drop: boolean };
}
// Only what changes. `password`: there is a new one, which is only given when it runs.
export type DocWhoWish =
  | { who: DocWho; make: boolean; roles: { name: string; give: boolean }[]; rights: { collection: string; action: string; give: boolean }[]; from: string | null; password: boolean }
  | { who: DocWho; drop: true };
export interface DocWhoPlan { id: number; commands: string[]; notes: string[] }
export type DocWhoAnswer =
  | { done: number; failed?: undefined; unsure?: undefined }
  | { failed: { error: string; detail?: string }; unsure?: undefined; done: number }
  | { unsure: string; failed?: undefined; done: number };
export interface DocCopyItem { from: string; to: string; kind: DocObject["kind"]; as: "new" | "add" | "skip"; note: string; about: number | null }
// `items` are in the order in which they are copied. `check`: whether an _id is there is looked up first.
export interface DocCopyPlan { id: number; items: DocCopyItem[]; commands: string; say: string[]; check: boolean; old: number | null; no?: string }
export interface DocCopyStep { name: string; nth: number; of: number; docs: number; about: number | null; doing: "check" | "docs" | "indexes" }
// `left`: what is in collections that were there before. `stays`: new ones that may still
// be there. `unsure`: the connection was cut, so the last part may be in or not.
export type DocCopyAnswer =
  | { done: { made: number; into: number; added: number; replaced: number; skipped: number } }
  | { failed: { error: string; detail?: string }; left: { name: string; docs: number }[]; stays: string[]; unsure: boolean };
export interface DocObject { name: string; kind: "collection" | "timeseries" | "view" }
export type ColumnKind = "number" | "text" | "json" | "binary" | "other";
export interface DbColumn {
  name: string;
  type: string;                     // as the database writes it
  kind: ColumnKind;
  key: boolean;                     // part of the primary key
  nullable?: boolean;
  fk?: { schema: string; table: string; column: string };
  values?: string[];                // the only ones an enum takes
}

// Rows that a value could point to: what is in the column it links to, and what
// says best which row that is.
export interface Looked { rows: { value: string; label: string | null }[]; by: string | null; more: boolean; slow?: true }
export type FilterOp = typeof FILTER_OPS[number];
export interface Filter { column: string; op: FilterOp; value: string }
export interface TableQuery {
  schema: string;
  table: string;
  filters: Filter[];
  any: boolean;                     // one of them is enough
  sort: { column: string; desc: boolean } | null;
  page: number;
  size: number;                     // rows on one, of SIZES
}

// A value as its text. One that is long comes cut, a very big one as its size
// only, and binary as how much there is and how it begins.
export type DbCell = null | string | { cut: string } | { big: number } | { bytes: number; head: string };
export interface TablePage {
  sql?: string;                     // that shows the same, for you to go on from
  columns: DbColumn[];
  rows: DbCell[][];
  more: boolean;                    // there is another page
  keys?: string[][];                // of each row, where there is a primary key
  ms: number;
}
export interface DbIndex { name: string; columns: string; unique: boolean }
// What an agent ran, up to a hundred rows, and long values cut.
export interface Peek { columns: string[]; rows: (string | null)[][]; more: boolean; ms: number }
// One statement of what was run.
export interface Ran { command: string; rows: number | null; ms: number }    // sent back, or changed
export interface RunAnswer {
  done: Ran[];
  page: TablePage | null;           // the first of what the last one with rows gave
  total: number;                    // of them that are kept to look through
  capped: boolean;                  // there were more
  failed?: { error: string; detail?: string; nth: number; of: number; stopped?: true };
}
export interface ResultQuery { page: number; size: number; sort: { column: number; desc: boolean } | null }

// Rows you changed and have not saved. A row is known by its primary key, as
// text. `was` is what you saw of it, and `full` the whole of a value that you
// changed and that did not fit in its cell.
// A file that was chosen to become a binary value. `file` is its number in main,
// which alone knows where it is.
export interface DbFile { file: number; name: string; bytes: number; head: string }
export interface RowChange { key: string[]; was: Record<string, DbCell>; full: Record<string, string>; set: Record<string, string | DbFile | null> }
export interface TableChanges {
  schema: string;
  table: string;
  gone: Omit<RowChange, "set">[];
  changed: RowChange[];
  added: Record<string, string | DbFile | null>[];       // a column that is left out gets its default
}
// The SQL that saves them, for you to read. Saving runs the ones that were shown.
export interface Review { id: number; sql: string[]; atomic: boolean }   // `atomic`: all of it or nothing
// Changed by somebody else since you saw it, or not there any more.
export interface Clash { key: string[]; now: Record<string, DbCell> | null; full: Record<string, string | null> }
export type SaveAnswer =
  | { saved: number }
  | { clashes: Clash[] }
  | { failed: { error: string; detail?: string; sql?: string; partly?: number } }     // `partly`: how many stayed, without transactions
  | { unsure: string };             // cut off while it was being made final

// The whole of one value, or as much as is shown.
export type DbValue = { text: string; size: number; cut: boolean } | { bytes: number; head: string } | { none: true };

// ---- how a table is made -----------------------------------------------------
export interface StructureColumn {
  name: string;
  type: string;
  nullable: boolean;
  default: string;                  // as SQL, or "" for none
  key: boolean;
  fk?: DbColumn["fk"];
  comment?: string;
  auto?: true;                      // numbered by the database, so it has no default to change
  fixed?: string;                   // why the form cannot change it
}
export interface StructureIndex {
  name: string;
  shown: string;                    // what it is on, in the database's words
  columns: string[] | null;         // null when there is more to it than the form has
  unique: boolean;
  method: string;
  key: boolean;                     // the primary key's own
}
export interface Structure {
  view: boolean;
  definition?: string;              // of a view
  columns: StructureColumn[];
  indexes: StructureIndex[];
  types: string[];                  // to choose from. Any other can be typed
  methods: string[];
}
// One change, as the form has it. `was` is its name so far, or null for a new one.
export interface ColumnShape { what: "column"; was: string | null; name: string; type: string; nullable: boolean; default: string }
export interface IndexShape { what: "index"; was: string | null; name: string; columns: string[] | null; unique: boolean; method: string }
export interface DropShape { what: "drop"; kind: "column" | "index" | "view" | "sequence" | "table"; name: string }
export interface TruncateShape { what: "truncate"; name: string }     // a table, which stays
export interface ViewShape { what: "view"; was: string | null; name: string; query: string }
// Numbers as text, which is exact. An empty limit is none. `next` is null while
// it was not touched: the sequence goes on meanwhile, and must not be put back.
export interface SequenceShape { what: "sequence"; was: string | null; name: string; next: string | null; step: string; min: string; max: string; cycle: boolean }
export interface NewColumn {
  name: string;
  type: string;
  key: boolean;
  auto: boolean;                    // the database numbers it
  nullable: boolean;
  default: string;
  refers: { table: string; column: string } | null;     // in the same schema
}
export interface TableShape { what: "table"; was: null; name: string; columns: NewColumn[] }
export type Shape = ColumnShape | IndexShape | DropShape | TruncateShape | ViewShape | SequenceShape | TableShape;
// What there is of one now.
export interface ViewMade { query: string; material?: true }        // `material`: its rows are stored, and its query stays
export interface SequenceMade {
  next: string;                     // or "" when you may not see it
  step: string;
  min: string;
  max: string;
  cycle: boolean;
  ahead?: true;                     // the server put numbers aside up to `next`, and can still give those
  owner?: string;                   // the column that takes its numbers from it
}
// To begin a new table with.
export interface TableBlank { types: string[]; keys: { table: string; column: string; type: string }[] }
// Its SQL, for you to read. What was shown is what runs.
export interface ShapePlan {
  id: number;
  sql: string[];                    // none when nothing is different
  notes: string[];                  // what to know before it runs
  no?: string;                      // why it cannot run as it is
}
export type ShapeAnswer = { done: true } | { failed: { error: string; detail?: string; partly?: number } } | { unsure: string };     // `partly`: how many steps stayed

// ---- making one schema like another ----------------------------------------
// One change to one table. `also` are the indexes of a table that is made.
export interface Change { table: string; to: Shape; also?: IndexShape[] }
export interface Backup { table: string; as: string; sql: string[]; bytes: number | null }     // about how big. null when the server does not say
export interface MatchPlan { id: number; steps: { sql: string[]; notes: string[]; no?: string }[]; backups: Backup[] }

// ---- copying tables ----------------------------------------------------------
export interface SchemaAt { group: string; database: string; schema: string }
// ---- comparing rows --------------------------------------------------------------
// Matched by the primary key. "here" and "there": rows that only one side has.
export type RowKind = "changed" | "here" | "there";
export interface RowCompareAt { here: string; there: string; without: string[]; count?: true }     // two tables, and the columns that are left out. `count`: none of the rows is kept
export interface RowCompareStep { changed: number; here: number; there: number; same: number; read: [number, number] }     // so far, and how many rows of each were read
export interface RowCompareColumn { name: string; type: string; there?: string; key: boolean; kind: ColumnKind }     // `there`: its type on the other side, when that is another one
export type RowCompareSaid =
  | { no: string; columns?: undefined }     // why they cannot be compared
  | (RowCompareStep & { columns: RowCompareColumn[]; all: string[]; say: string[]; no?: undefined })     // `all`: that can be compared, without the key
export interface RowDiff { here: DbCell[] | null; there: DbCell[] | null; off: number[] }     // `off`: the columns that differ
export interface RowComparePage { columns: RowCompareColumn[]; rows: RowDiff[]; kept: number }     // `kept`: how many there are to page through
interface OneValue { text: string | null; size: number }     // `size` is more than there is when it was cut. Bytes are hex
export interface RowCompareValue { here?: OneValue; there?: OneValue }     // missing where there is no such row
// Making the rows of one side like the other. The counts are of what was compared.
export type RowOp = "remove" | "update" | "add";
export interface RowApplyPlan {
  id: number;
  into: "here" | "there";           // the side that is changed
  ops: Record<RowOp, { rows: number; sql: string; no?: string }>;     // `sql`: how the first of them look
  notes: string[];
  backup: Backup;
  no?: string;                      // why it can only be saved to a file
}
export interface RowApplyWish { id: number; ops: RowOp[]; backup: boolean }
export interface RowApplyStep { doing: "read" | "write"; rows: number }
export type RowApplyAnswer =
  | { done: Record<RowOp, number> & { backup: string | null } }
  | { failed: { error: string; detail?: string }; left: string[] }     // `left`: SQL that still has to be run to have it as it was
  | { unsure: string };
export type SqlFileAnswer = { done: { path: string; bytes: number } } | { failed: { error: string; detail?: string } } | { canceled: true };
// ---- who there is, and what they may do ----------------------------------------------------
export interface DbWho { name: string; host?: string }                  // `host` for a user of MariaDB or MySQL
export interface DbRole extends DbWho { login: boolean; super: boolean; me: boolean }     // `me`: the one OwlShell is connected as
export interface RoleList { roles: DbRole[]; partial?: string }         // `partial`: why these are not all
// Where a right comes from. `over`: it was given on more than this one thing.
// `later`: only after SET ROLE. `columns`: on these alone. `more`: they may give it to others.
export interface RightFrom { by: "own" | "owner" | "role" | "everyone"; name?: string; over?: string; later?: true; columns?: string[]; more?: true }
export interface RightsOn {
  // The last two are what is made later, on PostgreSQL: `name` is who makes it, and `schema` where.
  kind: "server" | "database" | "schema" | "table" | "view" | "sequence" | "newtable" | "newsequence";
  schema: string;
  name: string;
  can: string[];                    // what they really can do, on the whole of it
  from: Record<string, RightFrom[]>;
}
export interface RoleView {
  role: DbRole;
  database: string;
  facts: [string, string][];
  groups: (DbWho & { on: boolean; more: boolean })[];      // whose rights it gets. `on`: without asking for them
  members: DbWho[] | null;          // who gets its rights, or null when that may not be read
  on: RightsOn[];
  rights: Partial<Record<RightsOn["kind"], string[]>>;     // all that there are, by what they are on
  others: string[];
  notes: string[];
  // On MariaDB and MySQL. `pattern`: what their rights on this database were given for. `other`: that is more than this one.
  // `starts`: how it is said which roles are on when they connect.
  account?: Account;                // not there when it may not be read
  pattern?: { name: string; other: boolean };
  starts?: "one" | "list" | "unknown";
}
// How somebody signs in, and what goes for the whole server. Each engine has some of it. A password is never in here.
export interface Account {
  login: boolean;
  limit: string;                    // connections at once, or "" for no limit
  super?: boolean; createdb?: boolean; createrole?: boolean; until?: string;      // PostgreSQL
  lock?: boolean; tls?: boolean;    // MariaDB and MySQL
}
// `password`: there is a new one, which is only given when it runs. `heir`: who gets what they own.
export type AccountWish = { was: DbWho | null; to: Account & DbWho; password: boolean } | { was: DbWho; drop: true; heir: string };
export interface AccountPlan extends ShapePlan { owns?: string[] }
export interface RightChange { kind: RightsOn["kind"]; schema: string; name: string; right: string; give: boolean }
export interface RoleWish { who: DbWho; rights: RightChange[]; groups: (DbWho & { give: boolean })[] }
// A database that is not there yet.
export interface DatabasePlan { sql: string; no?: string }
export interface CopyWish {
  from: SchemaAt;
  to: SchemaAt;
  tables: { from: string; to: string }[];
  what: "both" | "structure" | "rows";
  there: "stop" | "skip" | "add" | "empty";     // for a table that is already there
  fresh: boolean;                   // the database of `to` is a new one, made by the copy
}
export interface CopyTable {
  from: string;
  to: string;
  as: "new" | "add" | "empty" | "skip";
  note: string;                     // in a word or two
  say: string[];                    // what is lost, or different
  no?: string;                      // why the copy cannot be made
  rows: number | null;              // about how many there are to copy
  backup: Backup | null;
}
export interface CopyPlan { id: number; tables: CopyTable[]; sql: { text: string; backup?: string }[]; no?: string }     // `backup`: only when that table is backed up
export type CopyAnswer =
  | { done: { tables: number; rows: number; backups: string[]; database?: string } }     // `database`: the new one, as the server calls it
  | { failed: { error: string; detail?: string }; left: string[] }     // `left`: SQL that still has to be run to have it as it was
  | { unsure: string; left: string[] };

// ---- tables into files ---------------------------------------------------------
export interface ExportWish {
  from: SchemaAt;
  tables: { name: string; without: string[] }[];     // `without`: columns that are left out
  look: string | null;              // whose rows the sample shows
  format: "sql" | "csv" | "json";
  gzip: boolean;
  what: "both" | "structure" | "rows";     // these three for SQL
  product: SqlProduct;                 // whose SQL it is
  drop: boolean;
  separator: string;                // and these for CSV
  nil: string;                      // how NULL is written
  names: boolean;                   // the first row has the names of the columns
  bom: boolean;                     // Excel takes it for UTF-8 only with this
  lines: boolean;                   // JSON: a row on each line, and not one list
  // The rows that SQL of your own gave, and not a table's. `tables` then has one, for its name and columns.
  result?: { tab: string; sort: ResultQuery["sort"]; all: boolean; into: string };     // `all`: run again when more were left out. `into`: the table that SQL is for
  // SQL of your own that was never run in a tab: it is read once, straight into the file. `tables` has one as well.
  query?: { sql: string; into: string };     // `into`: the table that its INSERTs are for
}
export interface ExportTable { name: string; columns: string[]; rows: number | null; bytes: number | null; say: string[]; no?: string }     // both as the server guesses
export interface ExportPlan { id: number; tables: ExportTable[]; sample: string; name: string; files: number; no?: string; kept?: { total: number; capped: boolean; again: boolean } }     // `name`: of the file, or of the folder for several. `again`: a result that can be read once more
export type ExportAnswer =
  | { done: { path: string; bytes: number; tables: { name: string; rows: number | null; file: string | null }[] } }
  | { failed: { error: string; detail?: string } }
  | { canceled: true };              // no place was chosen

// ---- a CSV or JSON file into a table -----------------------------------------------------
// What is null is for main to guess.
export type There = "stop" | "skip" | "update";     // for a row whose primary key is there already
export interface ImportWish {
  to: SchemaAt;
  table: string | null;             // null for the name of the file, in a new table
  fresh: ImportFresh | null;        // for a new table, and what was changed of it
  separator: string | null;
  nil: string | null;               // how NULL is written, without quotes around it
  names: boolean | null;            // the first row has the names of the columns
  encoding: "utf8" | "utf16" | "windows" | null;
  there: There;
  bad: "stop" | "skip";            // for a row that does not fit. Only where the table can take rows back
  map: (string | null)[] | null;    // the column that each of the file goes to, or null to leave it out
}
// `columns` has one for each of the file. `key` is the place of one of those.
export interface ImportFresh { columns: { name: string | null; type: string | null; out: boolean }[] | null; key: number | "guess" | null }
export interface ImportPlan {
  id: number;
  file: string;
  bytes: number;
  read: { separator: string; nil: string; names: boolean; encoding: "utf8" | "utf16" | "windows" };
  json?: { rows: number };          // a JSON file, of which nothing in `read` can be chosen
  columns: { name: string; into: string | null; sample: (string | null)[] }[];     // of the file
  table: { name: string; type: string; fixed: boolean; needed: boolean }[];        // `needed`: it takes no NULL and has no default
  keys: string[];                   // the primary key of a table that is there
  into: string;                     // its name
  // A new table: its columns, those that are left out too, and the types there are.
  fresh?: { columns: { name: string; type: string }[]; key: number | null; types: string[]; rows: number | null };
  sql: string;
  say: string[];
  atomic: boolean;                  // the table can take all of it back
  no?: string;
}
// Rows that did not fit. All are counted, and the first are listed.
export interface LeftOut { count: number; first: { line: number; why: string }[] }
export type ImportAnswer =
  | { done: { rows: number; updated?: number; skipped?: number; out?: LeftOut } }     // `rows` were added
  | { failed: { error: string; detail?: string; line?: number }; partly?: number; left?: string[] }     // `left`: the SQL that takes away a new table, if that could not be done. Of a JSON file `line` is the row. `partly`: rows up to about that line can be in, and stay
  | { unsure: string };

// ---- a .sql file -------------------------------------------------------------------
// What a failure leaves: nothing of it, no rows but in tables that keep them, or all that ran before.
export type Undo = "all" | "rows" | "none";
export interface ScriptPlan {
  id: number;
  file: string;
  bytes: number;
  statements: number;
  rows: number;                     // that come after a COPY
  kinds: { name: string; count: number }[];
  // What takes something away. Not all of them are listed when there are many.
  dangers: { what: "all" | "gone"; line: number; text: string }[];
  dangerous: number;
  say: string[];
  undo: Undo;
  no?: string;
}
export type ScriptAnswer =
  | { done: { statements: number; rows: number } }
  | { failed: { error: string; detail?: string; line?: number; text?: string }; undo: Undo }
  | { unsure: string };

// ---- a whole database, with the programs that come with it -------------------------------
export interface BackupWish {
  from: { group: string; database: string };
  format: "archive" | "sql";        // an archive is only for PostgreSQL
  what: "both" | "structure" | "rows";
  gzip: boolean;                    // these three for SQL
  drop: boolean;
  owners: boolean;                  // who owns what, and who may do what. PostgreSQL
  privileges: boolean;
  tables?: { schema: string; names: string[] };     // only these, and not all of the database. SQL
}
export interface RestoreWish { to: { group: string; database: string }; replace: boolean; owners: boolean; privileges: boolean; source?: string }      // source: which database of the backup. MongoDB
export interface NativePlan {
  id: number;
  program: string;                  // where it is
  version: string;
  command: string;
  say: string[];
  name: string;                     // of the file
  bytes?: number;
  kinds?: { name: string; count: number }[];     // what is in a backup
  server?: string;                  // and the version it is from
  sources?: string[];               // the databases in it. MongoDB
  source?: string;
  no?: string;
  missing?: boolean;                // then you can say where the program is
}
export type NativeAnswer = { done: { path: string; bytes: number } } | { failed: { error: string; detail?: string } } | { canceled: true };
