// Every message between the window and the main process: what goes in and what
// comes back. Both sides are checked against this by the type check, so a message
// changed on one side only is an error, and test/messages.test.ts finds one that
// nobody answers. Main still checks what it is sent.
//
// Used by both sides, so nothing of Node's or Electron's belongs here. What
// Electron adds is in wiring.ts.
import type { Agent, AgentKind, Database, Engine, LastCommand, LimitsRoom, ResourceLimits, Sandbox, Server, ServerAuth, SqlEngine, Settings, SettingsRead, TabSandbox, Talk, Theme, Worktree } from "./settings.ts";
import type { HostedSession, Opened } from "./protocol.ts";
import type { DocWho, DocWhoAnswer, DocWhoList, DocWhoPlan, DocWhoView, DocWhoWish, DocExportAnswer, DocExportPlan, DocExportWish, DocMatchAnswer, DocMatchPlan, DocPart, DocCopyAnswer, DocCopyPlan, DocCopyStep, DocCopyWish, DocImportAnswer, DocImportPlan, DocImportStep, DocImportWish, DbColumn, DbFile, Looked, BackupWish, NativeAnswer, NativePlan, RestoreWish, Change, CopyAnswer, CopyPlan, CopyWish, DatabasePlan, DbWho, RoleList, AccountPlan, AccountWish, RoleView, RoleWish, ExportAnswer, ExportPlan, ExportWish, ImportAnswer, ImportPlan, ImportWish, MatchPlan, RowApplyAnswer, RowApplyPlan, RowApplyStep, RowApplyWish, SqlFileAnswer, RowCompareAt, RowComparePage, RowCompareSaid, RowCompareStep, RowCompareValue, RowKind, SchemaAt, DbName, DbObject, DocChanges, DocDraft, DocOp, DocReview, DocMade, DocPlanned, DocWish, DocSample, DocSteps, DocWrite, DocSaved, DocFields, DocNode, DocObject, DocPage, DocSql, DocQuery, Typed, DbSchema, DbValue, ResultQuery, Review, RunAnswer, SaveAnswer, ScriptAnswer, ScriptPlan, SequenceMade, Shape, ShapeAnswer, ShapePlan, Structure, TableBlank, TableChanges, TablePage, TableQuery, ViewMade } from "./db.ts";

// ---- answers -------------------------------------------------------------
export interface Failed { error: string }
export type Or<T> = (T & { error?: undefined }) | Failed;
// The same where a failure is thrown and not answered.
export type Ok<T> = Exclude<T, { error: string }>;
export type Done = Or<{ ok: true }>;
// SQL in a file of yours. Without a name when you chose none.
export type SqlFile = Or<{ name: string; text: string } | { name: null }>;
// What nearly everything gets while OwlShell is locked.
export interface Refused { error: string; locked: true }

// ---- sessions ------------------------------------------------------------
export type SessionState = "idle" | "running" | "done" | "failed";
export interface NewSession { cwd?: string | null; cols?: number; rows?: number; sandbox?: Sandbox | TabSandbox | null }
export interface SessionInfo {
  id: string;
  pid: number;
  shell: string;
  cwd: string;
  state: SessionState;
  sandbox: TabSandbox | null;
}
export interface TabServer { id: string; name: string; where: string }
export interface Exit { exitCode?: number; signal?: number; lost?: boolean; killed?: boolean }
// `replace`: this shell cannot take it, start again in a new one.
export type Started = Or<{ ok: true; replace?: undefined } | { replace: true; ok?: undefined }>;

// ---- the master PIN ------------------------------------------------------
export type LockKind = "digits" | "any";
export interface LockStatus {
  on: boolean;
  locked: boolean;
  kind: LockKind;
  idle: number;                     // minutes, 0 for never
  wait: number;                     // ms until the next try
  damaged: boolean;
  theme: Theme;
  accent: string;
}

// ---- files ---------------------------------------------------------------
export type FileKind = "image" | "svg" | "text" | "other";
export type Stat =
  | { exists: false }
  | { exists: true; dir: true; name: string; path?: string; bytes?: number; kind?: "dir"; mtime?: number }
  | { exists: true; dir: false; name: string; path?: string; bytes: number; kind: FileKind; mtime: number };

export interface Entry {
  name: string;
  dir: boolean;
  link: boolean;
  hidden: boolean;
  bytes: number | null;
  mtime: number;
  kind: FileKind | "dir";
}
export interface Listing {
  root: string;
  path: string;
  atRoot: boolean;
  entries: Entry[];
  total: number;                    // more than there are entries if some were left out
  truncated?: boolean;
  sandboxed?: boolean;
}
export interface Where { real: string; path: string }      // `path` for whoever asked
// What is under a folder, before it is copied somewhere else: folders in the
// order they must be made, then the files. See docs/ssh.md section 7a for
// what is left out and why.
export interface Tree {
  dirs: string[];
  files: { rel: string; bytes: number }[];
  bytes: number;
  links: number;                    // symbolic links, counted and not followed
  odd: number;                      // sockets, pipes and whatever cannot be read
  git: boolean;                     // it has a .git, which is not carried
}
// The same, counted rather than listed: what is said before a copy starts,
// without a name for every file crossing the bridge to say it.
export interface Measure { name: string; files: number; dirs: number; bytes: number; links: number; odd: number; git: boolean }
export interface Located { path: string; file: { name: string; bytes: number } | null }

export type Preview =
  | { kind: "dir"; name: string; entries: { name: string; dir: boolean; bytes: number | null }[]; total: number; truncated: boolean }
  | { kind: "text" | "hex"; name: string; bytes: number; text: string; truncated: boolean }
  | { kind: "image"; name: string; bytes: number; full: boolean; mime: string; data: string;
      width?: number; height?: number; previewWidth?: number };

export interface FileText { text: string; bytes: number; mtime: number; path?: string }
// `stale`: someone else has written it since it was read.
export type Saved = Or<{ ok: true; bytes: number; mtime: number; stale?: undefined } | { stale: true; mtime: number; ok?: undefined }>;
export type Named = Or<{ ok: true; name: string }>;

// Where a pasted image goes: a tab here, or one on another machine.
export type PasteInto = { id: string; device?: undefined } | { device: string; sid: number };
export type Pasted = Or<{ empty: true; path?: undefined } | { path: string; bytes: number; remote?: boolean; empty?: undefined }>;

// ---- a server's files ----------------------------------------------------
export interface Job { job: number; name: string }
export type Canceled = { canceled: true };
export interface Transfer extends Job {
  server: string;
  way: "up" | "down";
  state: "going" | "done" | "stopped" | "failed";
  done?: number;
  total?: number;
  error?: string | null;
}

// ---- git -----------------------------------------------------------------
export type RepoInfo =
  | { repo: false; error?: undefined }
  | { repo: true; repoRoot: string; nested: boolean; branch: string; status: Record<string, string>; dirty: number; error?: undefined }
  | { repo?: true; error: string };
export interface Commit { hash: string; short: string; who: string; when: string; subject: string }
export interface CommitDetail extends Commit { body: string; files: { code: string; path: string }[] }
export interface Branch {
  ref: string;
  name: string;
  when: string;
  subject: string;
  current?: boolean;
  elsewhere?: boolean;              // checked out in another worktree
  remote?: string;
}
// `from` is the branch it begins at, `free` what the disk has left, and `dirty`
// how many files are not committed, which it would not have.
export interface WorktreeDir { dir: string; size: number }
export interface WorktreePlan { repo: string; dirs: WorktreeDir[]; branch: string; dir: string; from: string; subject: string; size: number; free: number | null; dirty: number }
// What would be lost with one. Lists are cut short, and the counts are not.
export interface WorktreeState {
  dir: string;
  branch: string;
  into: string;                     // the branch your own folder is on
  missing: boolean;                 // somebody deleted the folder
  files: string[];                  // not committed
  fileCount: number;
  ignored: string[];                // by git, which deletes them without a word
  ignoredCount: number;
  commits: { short: string; subject: string; when: string }[];     // that `into` does not have
  commitCount: number;
  loose: number;                    // commits that are on no branch
  same: boolean;                    // `into` has all of it, as other commits
  clean: boolean;                   // nothing would be
  seen: string;                     // stands for all of this
  busy?: string[];                  // what runs in it
}
export interface WorktreeChanges {
  state: WorktreeState;
  files: { file: string; code: string; loose: boolean }[];         // all since the two parted; `loose`: not committed
  fileCount: number;
  conflicts: string[] | null;       // files that would conflict, or do now; null: git cannot say
  blocked: string | null;           // why it cannot be merged here
  merging: boolean;                 // it stopped at a conflict, and is not finished
  other: string | null;             // what the worktree is on, if not its own branch
  seen: string;
}
export interface WorktreeRow { dir: string; branch: string | null; state: WorktreeState | null; error?: string }      // no state: OwlShell did not make it
export interface Branches { branches: Branch[]; detached: boolean; head: string }

// ---- the diff window -----------------------------------------------------
export interface DiffJob {
  group: string;
  hash: string | null;              // null for what is not committed
  label: string;
  leftLabel: string;
  rightLabel: string;
  files: { path: string; code: string }[];
  index: number;
}
export interface DiffPayload extends DiffJob { theme: Theme; accent: string; diffSplit: boolean }

// ---- what a project can run ----------------------------------------------
export interface RunTarget { id: string; name: string; command: string; cwd: string; where: string; detail: string; kind: string }
export interface RunList { root: string; truncated: boolean; targets: RunTarget[] }

// ---- agents' limits ------------------------------------------------------
export interface UsageAccount {
  id: string;
  kind: AgentKind;
  name: string;
  windows: { label: string; used: number; resets: number | null }[];
  at?: number;
  failed: boolean;
  loading: boolean;
}

// ---- servers -------------------------------------------------------------
export interface ShownServer extends Server { saved: boolean }   // that a password is, never which
// Whether ssh will take a private key as it is. See keyfile.ts.
export type KeyAccess =
  | { state: "ok" }
  | { state: "missing" }
  | { state: "open"; who: string[] }          // who else can use it
  | { state: "unknown"; why: string };        // could not be told
// As typed in the form. Main checks every field.
export type ServerForm = { id?: string; auth: ServerAuth; port: number | string | null } &
  { [K in "name" | "host" | "user" | "keyFile" | "folder" | "jump"]: string | null };

// ---- databases -----------------------------------------------------------
// As with SqlEngine: what makes SQL takes a SqlProduct.
export type SqlProduct = "PostgreSQL" | "MariaDB" | "MySQL";
export type Product = SqlProduct | "MongoDB";
// `since` tells one connection from the next. `copyOf`: a member of a replica set that
// only follows, and where the one is that it follows, or "" when it does not know.
export type LinkState<P extends Product = Product> = { open: true; since: number; product: P; version: string; copyOf?: string } | { open: false; lost: number };
// An answer from the database, or what it said instead.
export type Told<T> = (T & { error?: undefined }) | { error: string; detail?: string; typed?: Typed };
// A value in the page that a tab shows.
export interface ValueAt { tab: string; row: number; column: string; nth?: number }
export interface ShownDatabase extends Omit<Database, "cert" | "databases" | "schemas"> {
  databases: string[];              // the ones to show
  schemas: Record<string, string[]>;   // and of them, by database. All of one that is not in it
  saved: boolean;                   // that a password is, never which
  link: LinkState | null;           // null for one that was not opened
  cert: { kind: "pin" | "ca"; fingerprint: string } | null;
}
export interface ShownSql extends ShownDatabase { engine: SqlEngine; link: LinkState<SqlProduct> | null }
// ---- an agent beside a query. Main asks the window for the SQL of a tab, and
// gives it what the agent wrote. `version` counts what was typed, so that nothing is
// written over what the agent has not seen.
// On MongoDB `docs` is what the text means, for a tab that holds something else than text.
export type PaneAsk = { what: "show" } | { what: "write"; sql: string; seen: number | null; docs?: DocSql };
export type PaneAnswer = { sql: string; holds?: "steps" | "find"; version: number; error: string | null } | { error: string };
export type AgentRan = { sql: string; rows: number; ms: number; error?: undefined } | { sql: string; error: string };
// A certificate that was refused, and why.
export interface ServerCert {
  why: "unknown" | "name" | "expired";
  fingerprint: string;
  subject: string;
  issuer: string;
  until: number;
  at?: string;                       // which server of a cluster showed it
}
// `trusted` is the fingerprint of the one you trusted, when this is another.
export type ConnectAnswer =
  | { ok: true; product?: Product; version?: string; need?: undefined; error?: undefined }
  | { need: "password"; wrong?: { error: string; detail?: string }; ok?: undefined; error?: undefined }
  | { need: "certificate"; cert: ServerCert; trusted?: string; ok?: undefined; error?: undefined }
  | { error: string; detail?: string; stopped?: true; ok?: undefined; need?: undefined };
export type DatabaseForm = { engine: Engine; tls: Database["tls"]; readOnly: boolean; port: number | string | null; via?: string; cluster?: "" | "set" | "srv"; authDb?: string; agents?: "" | "write" | "run"; agentRows?: number; databases?: string[] } &
  Record<"host" | "user" | "database", string>;

// ---- notifications -------------------------------------------------------
export interface Toast { key: string; title: string; body: string; waits?: true }      // waits: on you, and has not finished

// ---- agents that work for another ----------------------------------------
// What Claude asks through its tools, once main has allowed it, and what it is told.
export type LinkAsk = { what: "tabs" } | { what: "open"; agent: string } | { what: "send"; tab: string; message: string } | { what: "read"; tab: string };
export type LinkAnswer = { text: string } | { error: string };

// ---- paired devices ------------------------------------------------------
export interface Device {
  pin: string;
  name: string;
  added?: string;
  online: boolean;
  linked: boolean;
  sessions: HostedSession[];
}
export interface NetworkInfo {
  pin: string | null;
  identityError?: string | null;
  relayHost: string;
  relayPort: number;
  localOnly: boolean;
  allowIncoming: boolean;
  connected: boolean;
  lastError: string | null;
  devices: Device[];
  hostedHere: HostedSession[];
}

export interface SettingsAnswer extends Omit<SettingsRead, "servers" | "databases"> {
  servers: ShownServer[];
  databases: ShownDatabase[];
  sandboxAvailable: boolean;
  limits: ResourceLimits;
  limitsRoom: LimitsRoom | null;            // null where tabs cannot be limited
  userName: string;
  canSave: { ok: boolean; why: string | null };
  canSaveSsh: { ok: boolean; why: string | null };   // also needs what ssh starts to ask
}

// ==== the messages ========================================================
// `group` is always a group's id. `rel` is a path inside its folder.

// Asked by the window, and answered.
export interface Asks {
  // `agent`: what is to be started in it, and in which group. `tools`: it was
  // given the ones for other tabs.
  "session:create": (opts?: NewSession & { agent?: { kind: AgentKind; group: string } }) => Or<SessionInfo & { mark?: string; tools?: true }>;
  "session:busy": (ids: string[]) => string[];

  "lock:status": () => LockStatus;
  "lock:unlock": (pin: string) => Done;
  "lock:reset": () => Done;
  "lock:enable": (pin: string, kind: LockKind) => Done;
  "lock:change": (current: string, pin: string, kind: LockKind) => Done;
  "lock:disable": (current: string) => Done;
  "lock:idle": (minutes: number) => Done;

  "remote:describe": () => NetworkInfo;
  "remote:pair": (pin: string, name: string) => Done;
  "remote:open": (pin: string, opts?: { cwd?: string; cols?: number; rows?: number }) => Or<Opened>;
  "remote:stat": (pin: string, sid: number, path: string) => Stat;
  "remote:preview": (pin: string, sid: number, path: string, width?: number) => Or<Preview>;

  "diff:open": (job: DiffJob) => Done;
  "diff:payload": () => DiffPayload | null;
  "diff:title": (title: string) => void;
  "diff:close": () => void;

  "git:info": (group: string) => RepoInfo;
  "git:diff": (group: string, rel?: string | null, opts?: { untracked?: boolean }) => Or<{ text: string }>;
  "git:log": (group: string, rel: string) => Or<{ commits: Commit[] }>;
  "git:show": (group: string, hash: string, rel?: string | null) => Or<{ text: string }>;
  "git:revert": (group: string, rel: string) => Done;
  "git:history": (group: string, opts?: { limit?: number; skip?: number }) => Or<{ commits: Commit[]; more: boolean }>;
  "git:commit": (group: string, hash: string) => Or<CommitDetail>;
  "git:branches": (group: string) => Or<Branches>;
  "git:switch": (group: string, ref: string) => Or<{ ok: true; branch: string }>;

  "worktree:here": (group: string) => Or<{ repo: string | null; count: number }>;
  "worktree:plan": (group: string, name: string) => Or<WorktreePlan>;
  "worktree:add": (group: string, name: string, without: string[], copy: string[]) => Or<{ tree: Worktree; cwd: string; notes: string[] }>;
  "worktree:folders": (group: string, dir: string) => Or<{ dirs: WorktreeDir[]; without: string[]; free: number | null }>;
  "worktree:bring": (group: string, dir: string, without: string[]) => Or<{ ok: true }>;
  "worktree:list": (group: string) => Or<{ rows: WorktreeRow[] }>;
  "worktree:state": (group: string, dir: string) => Or<WorktreeState>;
  "worktree:size": (group: string, dir: string) => Or<{ size: number }>;
  "worktree:changes": (group: string, dir: string) => Or<WorktreeChanges>;
  "worktree:diff": (group: string, dir: string, file: string) => Or<{ text: string }>;
  "worktree:merge": (group: string, dir: string, seen: string) => Or<{ ok: true; conflicts: boolean }>;
  "worktree:takeBack": (group: string, dir: string) => Done;
  "worktree:remove": (group: string, dir: string, how: "clean" | "keep" | "all", seen: string) => Or<{ ok: true; kept: string | null }>;

  "run:list": (group: string, from?: { rel?: string; session?: string }) => Or<RunList>;
  "run:start": (id: string, command: string, dir?: string | null, first?: string | null) => Started;
  // Go on with a conversation of an agent, and whether that can be done.
  "run:resume": (id: string, command: string, talk: Talk) => Started;
  "run:canResume": (command: string, talk: Talk) => Or<{ can: boolean }>;
  // `was` is the one it had, and `others` those of other tabs. `said` is what
  // OpenCode called it, and only given for an OpenCode tab.
  "run:talk": (session: string, was: string | null, others: string[], said: string | null) => Or<{ talk: Talk | null }>;
  // What an agent answered to the message with that tag, sent at `since`.
  "links:reply": (session: string, tag: string, since: number) => Or<{ reply: { text: string } | { stopped: true } | { failed: string } | null }>;
  "run:again": (id: string, command: LastCommand["command"], dir: LastCommand["dir"]) => Done;

  "url:open": (url: string) => Done;
  "agents:detect": () => Agent[];
  "usage:start": () => UsageAccount[];
  "usage:of": (session: string) => string | null;     // an account's id

  "servers:save": (server: ServerForm) => Done;
  "servers:remove": (id: string) => Done;
  "servers:forget": (id: string) => Done;
  "servers:chooseKey": () => string | null;
  "servers:keyAccess": (file: string) => Or<KeyAccess>;
  "servers:fixKey": (file: string) => Or<KeyAccess>;
  "servers:open": (group: string, id: string) => Or<SessionInfo & { server: TabServer }>;
  "servers:reconnect": (session: string, id: string, cols: number, rows: number) => Or<SessionInfo & { server: TabServer }>;

  // `kept` is whether the password was: without a keyring there is nowhere to.
  "databases:save": (group: string, form: DatabaseForm, password?: string) => Or<{ ok: true; kept: boolean }>;
  "databases:forget": (group: string) => Done;
  "databases:remove": (group: string) => Done;
  "databases:forgetCert": (group: string) => Done;
  "db:connect": (group: string, given?: { password: string; remember: boolean }) => ConnectAnswer;
  "db:close": (group: string) => Done;
  // `group` when it has one, for what is saved of it.
  "db:test": (form: DatabaseForm, password: string, group?: string) => ConnectAnswer;
  "db:trust": (group: string, fingerprint: string) => Done;
  // The ones there are to choose from, and the ones to show.
  "db:databases": (group: string) => Told<{ databases: DbName[] }>;
  "databases:choose": (group: string, names: string[]) => Done;
  "databases:schemas": (group: string, db: string, names: string[] | null) => Done;   // null for all, also ones made later
  "db:newPlan": (group: string, name: string) => Told<DatabasePlan>;
  "db:new": (group: string, name: string) => Told<{ name: string }>;       // makes a database, and shows it
  "db:roles": (group: string) => Told<RoleList>;
  "db:role": (group: string, db: string, who: DbWho) => Told<RoleView>;      // `db` or "" when the group shows none
  "db:grants": (group: string, db: string, tab: string, wish: RoleWish) => Told<ShapePlan>;
  "db:grant": (group: string, db: string, tab: string, id: number) => Told<ShapeAnswer>;
  "db:account": (group: string, db: string, wish: AccountWish) => Told<AccountPlan>;
  "db:saveAccount": (group: string, db: string, id: number, password: string) => Told<ShapeAnswer>;
  "db:schemas": (group: string, db: string) => Told<{ schemas: DbSchema[] }>;
  "db:objects": (group: string, db: string, schema: string) => Told<{ objects: DbObject[] }>;
  "db:collections": (group: string, db: string) => Told<{ collections: DocObject[] }>;
  "db:docSizes": (group: string, db: string) => Told<{ sizes: Record<string, number> }>;      // the server's guess
  "db:docFind": (group: string, db: string, tab: string, query: DocQuery) => Told<DocPage>;
  "db:docCount": (group: string, db: string, tab: string, query: DocQuery) => Told<{ count: number }>;
  "db:docSql": (group: string, db: string, sql: string, size: number) => Told<DocSql>;      // what a SELECT becomes. Nothing runs
  "db:docFields": (group: string, db: string, tab: string, collection: string) => Told<DocFields>;      // from a sample
  "db:docStop": (group: string, db: string, tab: string) => Told<{ was: boolean }>;
  "db:docOpen": (group: string, db: string, tab: string, doc: number, path: number[], from: number) => Told<{ node: DocNode }>;      // more of one value on screen
  "db:docSteps": (group: string, db: string, tab: string, query: DocSteps, page: number, size: number, again: boolean) => Told<DocPage>;      // `again`: not from what came out before
  "db:docSample": (group: string, db: string, tab: string, query: DocSteps) => Told<{ start: DocNode[]; steps: DocSample[] }>;      // `start`: some of what goes in
  "db:docStepsText": (group: string, db: string, query: DocSteps) => Told<{ text: string }>;
  "db:docTarget": (group: string, db: string, tab: string, query: DocSteps) => Told<DocWrite>;      // what $out or $merge would write over. Nothing runs
  "db:docWrite": (group: string, db: string, tab: string, id: number) => Told<{ written: true; ms: number } | { unsure: string }>;
  "db:docMade": (group: string, db: string, collection: string) => Told<DocMade>;
  "db:docIntend": (group: string, db: string, tab: string, wish: DocWish, look: boolean) => Told<DocPlanned>;      // nothing runs yet
  "db:docCarry": (group: string, db: string, tab: string, id: number) => Told<{ ms: number; gone?: number } | { unsure: string }>;
  "db:docDraft": (group: string, db: string, tab: string, of: { doc: number } | { was: string | null; now: string } | null, op: DocOp | null) => Told<DocDraft>;      // a change, worked out. Nothing is sent
  "db:docPeek": (group: string, db: string, was: string | null, now: string, path: number[], from: number) => Told<{ node: DocNode }>;      // more of one that is changed
  "db:docJson": (group: string, db: string, tab: string, of: { doc: number } | { now: string } | null, copy: boolean) => Told<{ text: string }>;
  "db:docReview": (group: string, db: string, tab: string, changes: DocChanges) => Told<DocReview>;
  "db:docApply": (group: string, db: string, tab: string, id: number) => Told<DocSaved>;
  "db:docText": (group: string, db: string, tab: string, doc: number | { was: string | null; now: string }, path: number[]) => Told<{ text: string }>;      // all of it, for mongosh
  "db:page": (group: string, db: string, tab: string, query: TableQuery) => Told<TablePage>;
  "db:count": (group: string, db: string, tab: string, query: TableQuery) => Told<{ count: number }>;
  "db:value": (group: string, db: string, at: ValueAt) => Told<DbValue>;
  "db:run": (group: string, db: string, tab: string, sql: string, size: number) => Told<RunAnswer>;
  // Bytes of a binary value in base64: all of them, or how it begins. And of a file that was chosen for one.
  "db:look": (group: string, db: string, tab: string, at: { schema: string; table: string; column: string }, text: string | null, typed: boolean) => Told<Looked>;
  "db:bytes": (group: string, db: string, at: ValueAt, whole: boolean) => Told<{ data: string }>;
  "db:fileBytes": (file: number, whole: boolean) => Told<{ data: string }>;
  "db:pick": (column: string) => Told<{ file: DbFile | null }>;       // null when none was chosen
  "db:review": (group: string, db: string, tab: string, changes: TableChanges) => Told<Review>;
  "db:apply": (group: string, db: string, tab: string, id: number) => Told<SaveAnswer>;
  "db:columns": (group: string, db: string, schema: string, table: string) => Told<{ columns: DbColumn[] }>;    // for suggesting them
  "db:structure": (group: string, db: string, schema: string, table: string) => Told<Structure>;
  "db:object": (group: string, db: string, kind: "view" | "sequence", schema: string, name: string) => Told<ViewMade | SequenceMade>;
  "db:blank": (group: string, db: string, schema: string) => Told<TableBlank>;
  "db:shape": (group: string, db: string, tab: string, schema: string, table: string, to: Shape) => Told<ShapePlan>;
  "db:reshape": (group: string, db: string, tab: string, id: number) => Told<ShapeAnswer>;
  // Many changes at once, of which some are chosen to run, after a copy of the tables you choose.
  "db:docExportPlan": (job: string, wish: DocExportWish) => Told<DocExportPlan>;
  "db:docExport": (job: string, id: number) => Told<DocExportAnswer>;      // asks where to
  "db:docImportOpen": (job: string, group: string, db: string) => Told<{ file: string; bytes: number; canceled?: undefined } | { canceled: true }>;      // asks which
  "db:docImportPlan": (job: string, group: string, db: string, wish: DocImportWish) => Told<DocImportPlan>;
  "db:docPair": (here: { group: string; database: string }, a: string, there: { group: string; database: string }, b: string) => Told<{ parts: DocPart[] }>;
  "db:docMatchPlan": (job: string, model: { group: string; database: string }, to: { group: string; database: string }, pairs: { from: string; to: string }[]) => Told<DocMatchPlan>;
  "db:docMatch": (job: string, id: number, steps: number[]) => Told<DocMatchAnswer>;
  "db:docPeople": (group: string, db: string) => Told<DocWhoList>;
  "db:docWho": (group: string, db: string, who: DocWho) => Told<DocWhoView>;
  "db:docWhoPlan": (group: string, db: string, tab: string, wish: DocWhoWish) => Told<DocWhoPlan>;
  "db:docWhoRun": (group: string, db: string, tab: string, id: number, password: string) => Told<DocWhoAnswer>;
  "db:docCopyPlan": (job: string, wish: DocCopyWish) => Told<DocCopyPlan>;
  "db:docCopy": (job: string, id: number) => Told<DocCopyAnswer>;
  "db:docImport": (job: string, group: string, db: string, id: number) => Told<DocImportAnswer>;
  "db:exportPlan": (job: string, wish: ExportWish) => Told<ExportPlan>;
  "db:export": (job: string, id: number) => Told<ExportAnswer>;      // asks where to
  "db:backupPlan": (job: string, wish: BackupWish) => Told<NativePlan>;
  "db:backup": (job: string, id: number) => Told<NativeAnswer>;      // asks where to
  "db:restoreOpen": (job: string, script: string) => Told<{ file: string; bytes: number; archive: boolean; canceled?: undefined } | { canceled: true }>;      // asks which file. One of SQL goes to the job `script`
  "db:restorePlan": (job: string, wish: RestoreWish) => Told<NativePlan>;
  "db:restore": (job: string, id: number) => Told<NativeAnswer>;
  "db:nativeFind": () => Told<{ found: boolean }>;                  // asks which program
  "db:scriptOpen": (job: string) => Told<{ file: string; bytes: number; canceled?: undefined } | { canceled: true }>;      // asks which file
  "db:scriptPlan": (job: string, group: string, database: string) => Told<ScriptPlan>;      // reads all of it
  "db:script": (job: string, id: number) => Told<ScriptAnswer>;
  "db:importOpen": (job: string) => Told<{ file: string; bytes: number; canceled?: undefined } | { canceled: true }>;      // asks which file
  "db:importPlan": (job: string, wish: ImportWish) => Told<ImportPlan>;
  "db:import": (job: string, id: number) => Told<ImportAnswer>;
  "db:importSave": (job: string) => Told<{ path: string; bytes: number; canceled?: undefined } | { canceled: true }>;      // the rows that were left out. Asks where to
  "db:copyPlan": (job: string, wish: CopyWish) => Told<CopyPlan>;
  "db:copy": (job: string, id: number, backups: string[]) => Told<CopyAnswer>;
  // The rows of two tables. What was found is kept by main, under the tab, and asked for a page at a time.
  "db:rowCompare": (tab: string, from: SchemaAt, to: SchemaAt, at: RowCompareAt) => Told<RowCompareSaid>;
  "db:rowComparePage": (tab: string, kind: RowKind, page: number) => Told<RowComparePage>;
  "db:rowCompareValue": (tab: string, kind: RowKind, row: number, column: number) => Told<RowCompareValue>;
  "db:rowApplyPlan": (tab: string, into: "here" | "there") => Told<RowApplyPlan>;
  "db:rowApply": (tab: string, wish: RowApplyWish) => Told<RowApplyAnswer>;
  "db:rowApplySave": (tab: string, wish: RowApplyWish) => Told<SqlFileAnswer>;     // asks where to
  "db:matchSave": (group: string, db: string, name: string, sql: string[]) => Told<SqlFileAnswer>;     // the same for how tables are made
  "db:match": (group: string, db: string, tab: string, schema: string, changes: Change[]) => Told<MatchPlan>;
  "db:rematch": (group: string, db: string, tab: string, id: number, steps: number[], backups: string[]) => Told<ShapeAnswer>;
  "db:result": (group: string, db: string, tab: string, query: ResultQuery) => Told<TablePage>;
  // The terminal of an agent beside a query, and what to type in it to start it.
  "db:agent": (group: string, db: string, tab: string, kind: AgentKind, command: string) => Or<SessionInfo & { mark?: string; line: string }>;
  "db:agents": (group: string, may: "" | "write" | "run") => Done;
  "db:cancel": (group: string, db: string, tab: string) => Told<{ was: boolean }>;     // whether there was anything to stop
  // The SQL of a query tab, by the tab's key. `why` is why it was not kept.
  "sql:keep": (group: string, key: string, text: string) => Or<{ kept: boolean; why: string | null }>;
  "sql:read": (group: string, key: string) => Or<{ text: string | null }>;
  "db:save": (group: string, db: string, at: ValueAt, name: string) => Told<{ bytes: number | null }>;   // null when no file was chosen
  "db:authority": (group: string) => Or<{ ok: boolean }>;   // false when no file was chosen

  "sftp:list": (server: string, dir: string) => Or<Listing>;
  "sftp:read": (server: string, path: string) => Or<FileText>;
  "sftp:preview": (server: string, path: string) => Or<Preview>;
  "sftp:save": (server: string, path: string, text: string, mtime?: number | null) => Saved;
  "sftp:stat": (server: string, path: string) => Stat;
  "sftp:close": (server: string) => Done;
  "sftp:download": (server: string, path: string) => Or<Job | Canceled>;
  // Into the Downloads folder, under a name that is free there.
  "sftp:downloadHere": (server: string, path: string) => Or<Job>;
  // Into a folder of a group, rather than one a dialog chose. Refuses a name
  // that is already in use there: a drop named no file to replace.
  "sftp:downloadInto": (server: string, path: string, group: string, rel: string) => Or<Job>;
  "sftp:upload": (server: string, dir: string, files?: string[] | null) => Or<{ jobs: Job[] } | Canceled>;
  // A whole folder, in one job. Refuses a name already on the server.
  "sftp:uploadFolder": (server: string, dir: string, group: string, rel: string) => Or<Job>;
  "sftp:cancel": (job: number) => { ok: true; stopped: boolean };
  "sftp:create": (server: string, dir: string, name: string) => Named;
  "sftp:rename": (server: string, path: string, name: string) => Named;
  "sftp:remove": (server: string, path: string) => Done;

  "suggest:sources": (session: string) => { commands: string[]; history: string[] };

  "files:stat": (session: string, path: string) => Stat;
  "files:where": (session: string, path: string) => Or<Where>;
  "files:whereIn": (group: string, rel: string) => Or<Where>;
  "files:measure": (group: string, rel: string) => Or<Measure>;
  "files:preview": (session: string, path: string, width?: number) => Or<Preview>;
  "files:read": (session: string, path: string) => Or<FileText>;
  "files:save": (session: string, path: string, text: string, mtime?: number | null) => Saved;
  "files:list": (group: string, rel: string) => Or<Listing>;
  "files:locate": (group: string, cur: string, typed: string) => Or<Located>;
  "files:previewIn": (group: string, rel: string, width?: number) => Or<Preview>;
  "files:openNative": (group: string, rel: string) => Done;
  "files:showNative": (group: string, rel: string) => Done;      // in the system's file manager
  "files:createIn": (group: string, rel: string, name: string) => Named;
  "files:renameIn": (group: string, rel: string, name: string) => Named;
  "files:removeIn": (group: string, rel: string) => Done;
  "files:readIn": (group: string, rel: string) => Or<FileText>;
  "files:saveIn": (group: string, rel: string, text: string, mtime?: number | null) => Saved;
  "paste:image": (into: PasteInto, bytes: Uint8Array, ext: string) => Pasted;

  "settings:get": () => SettingsAnswer;
  "window:open": (group: string) => Done;               // in a process of its own
  "folder:choose": (from: string) => string | null;     // null when you chose none
  "sql:open": () => SqlFile;
  "sql:save": (name: string, text: string) => SqlFile;
}

// Said by the window, with no answer.
export interface Tells {
  "session:close": (id: string) => void;
  "session:write": (id: string, data: string) => void;
  "session:resize": (id: string, cols: number, rows: number) => void;
  "session:interrupt": (id: string) => void;
  "session:active": (ids: string[]) => void;
  "lock:now": () => void;
  "remote:unpair": (pin: string) => void;
  "remote:localOnly": (on: boolean) => void;
  "remote:allowIncoming": (on: boolean) => void;
  "remote:setRelay": (host: string, port: number) => void;
  "remote:write": (pin: string, sid: number, data: string) => void;
  "remote:resize": (pin: string, sid: number, cols: number, rows: number) => void;
  "remote:interrupt": (pin: string, sid: number) => void;
  "remote:close": (pin: string, sid: number) => void;
  "usage:refresh": (account: string) => void;
  "usage:working": (sessions: string[]) => void;
  "notify:show": (job: Toast) => void;
  "links:answer": (n: number, answer: LinkAnswer) => void;
  "db:exportStop": (job: string) => void;               // or forgets what was shown
  "db:docExportStop": (job: string) => void;
  "db:docImportStop": (job: string) => void;
  "db:docMatchStop": (job: string, to: { group: string; database: string }) => void;
  "db:docCopyStop": (job: string) => void;               // or forgets what was shown
  "db:exportShow": () => void;                          // the last one, in the file manager
  "db:nativeStop": (job: string) => void;
  "db:scriptStop": (job: string) => void;
  "db:importStop": (job: string) => void;               // or forgets the file
  "db:copyStop": (job: string) => void;                 // or forgets what was shown
  "db:rowApplyStop": (tab: string) => void;             // or forgets what was shown
  "db:rowCompareStop": (tab: string, forget: boolean) => void;     // what it found stays, unless it is to be forgotten
  "db:forget": (group: string, db: string, tab: string) => void;
  "db:docLeave": (group: string, db: string, tab: string) => void;
  "db:agentIn": (tab: string, db: string) => void;
  "db:unsaved": (rows: number, queries: number) => void;
  "db:back": (group: string, db: string, tab: string) => void;
  "pane:answer": (n: number, answer: PaneAnswer) => void;
  "sql:drop": (key: string) => void;
  "settings:set": (patch: Partial<Settings>) => void;
}

// Said by main.
export interface Events {
  "session:data": (id: string, data: string) => void;
  "session:state": (id: string, state: SessionState, code?: number) => void;
  "session:known": (id: string) => void;     // it can be told what runs in this container
  "session:cwd": (id: string, cwd: string) => void;
  "session:exit": (id: string, info: Exit) => void;
  "lock:changed": (status: LockStatus) => void;
  "usage:changed": (accounts: UsageAccount[]) => void;
  "servers:changed": (servers: ShownServer[]) => void;
  "pane:ask": (n: number, tab: string, what: PaneAsk) => void;
  "db:exporting": (job: string, table: string, done: number, rows: number) => void;
  "db:docExporting": (job: string, docs: number) => void;
  "db:docMatching": (job: string, nth: number, of: number) => void;
  "db:docCopying": (job: string, step: DocCopyStep) => void;
  "db:docImporting": (job: string, step: DocImportStep) => void;
  "db:native": (job: string, lines: string[]) => void;     // what the program says
  "db:scripting": (job: string, statements: number, part: number) => void;     // while it is read, and then while it runs
  "db:importing": (job: string, rows: number, part: number, out: number) => void;     // `out`: left out so far. `part` of the file, up to 1
  "db:rowApplying": (tab: string, step: RowApplyStep) => void;
  "db:rowComparing": (tab: string, step: RowCompareStep) => void;
  "db:copying": (job: string, table: string, done: number, rows: number) => void;     // `done`: tables before this one
  "pane:ran": (tab: string, what: AgentRan) => void;
  // What Claude in that session wants of the tabs that work for it.
  "links:ask": (n: number, session: string, what: LinkAsk) => void;
  "links:back": (session: string) => void;    // it was refused while locked
  "databases:changed": (databases: ShownDatabase[]) => void;
  "sftp:transfer": (transfer: Transfer) => void;
  "notify:toast": (toast: Toast) => void;
  "notify:click": (key: string) => void;
  "remote:changed": (net: NetworkInfo) => void;
  "remote:data": (pin: string, sid: number, text: string) => void;
  "remote:state": (pin: string, sid: number, state: SessionState) => void;
  "remote:closed": (pin: string, sid: number) => void;
}

// The questions that are answered while locked too. Has to say the same as
// WHILE_LOCKED in ipc/index.ts, which test/messages.test.ts checks.
export type WhileLocked = "lock:status" | "lock:unlock" | "lock:reset";

// What the window gets back, which is not always what the handler returned.
export type Answer<C extends keyof Asks> = ReturnType<Asks[C]> | (C extends WhileLocked ? never : Refused);

// ==== window.owl ==========================================================
type Ask<C extends keyof Asks> = (...args: Parameters<Asks[C]>) => Promise<Answer<C>>;
type Tell<C extends keyof Tells> = Tells[C];
type Hear<C extends keyof Events> = (cb: Events[C]) => void;

export interface Owl {
  session: {
    create: Ask<"session:create">;
    busy: Ask<"session:busy">;
    close: Tell<"session:close">;
    write: Tell<"session:write">;
    resize: Tell<"session:resize">;
    interrupt: Tell<"session:interrupt">;
    setActive: Tell<"session:active">;
  };
  lock: {
    status: Ask<"lock:status">;
    unlock: Ask<"lock:unlock">;
    reset: Ask<"lock:reset">;
    enable: Ask<"lock:enable">;
    change: Ask<"lock:change">;
    disable: Ask<"lock:disable">;
    setIdle: Ask<"lock:idle">;
    now: Tell<"lock:now">;
    onChanged: Hear<"lock:changed">;
  };
  remote: {
    describe: Ask<"remote:describe">;
    pair: Ask<"remote:pair">;
    unpair: Tell<"remote:unpair">;
    setLocalOnly: Tell<"remote:localOnly">;
    setAllowIncoming: Tell<"remote:allowIncoming">;
    setRelay: Tell<"remote:setRelay">;
    open: Ask<"remote:open">;
    write: Tell<"remote:write">;
    resize: Tell<"remote:resize">;
    interrupt: Tell<"remote:interrupt">;
    close: Tell<"remote:close">;
    stat: Ask<"remote:stat">;
    preview: Ask<"remote:preview">;
  };
  diff: {
    open: Ask<"diff:open">;
    payload: Ask<"diff:payload">;
    title: Ask<"diff:title">;
    close: Ask<"diff:close">;
  };
  git: {
    info: Ask<"git:info">;
    diff: Ask<"git:diff">;
    log: Ask<"git:log">;
    show: Ask<"git:show">;
    revert: Ask<"git:revert">;
    history: Ask<"git:history">;
    commit: Ask<"git:commit">;
    branches: Ask<"git:branches">;
    switchBranch: Ask<"git:switch">;
  };
  worktree: {
    here: Ask<"worktree:here">;
    plan: Ask<"worktree:plan">;
    add: Ask<"worktree:add">;
    folders: Ask<"worktree:folders">;
    bring: Ask<"worktree:bring">;
    list: Ask<"worktree:list">;
    state: Ask<"worktree:state">;
    size: Ask<"worktree:size">;
    changes: Ask<"worktree:changes">;
    diff: Ask<"worktree:diff">;
    merge: Ask<"worktree:merge">;
    takeBack: Ask<"worktree:takeBack">;
    remove: Ask<"worktree:remove">;
  };
  run: {
    list: Ask<"run:list">;
    start: Ask<"run:start">;
    again: Ask<"run:again">;
    resume: Ask<"run:resume">;
    canResume: Ask<"run:canResume">;
    talk: Ask<"run:talk">;
  };
  openUrl: Ask<"url:open">;
  agents: { detect: Ask<"agents:detect"> };
  usage: {
    start: Ask<"usage:start">;
    refresh: Tell<"usage:refresh">;
    of: Ask<"usage:of">;
    working: Tell<"usage:working">;
    onChanged: Hear<"usage:changed">;
  };
  servers: {
    save: Ask<"servers:save">;
    remove: Ask<"servers:remove">;
    forget: Ask<"servers:forget">;
    chooseKey: Ask<"servers:chooseKey">;
    keyAccess: Ask<"servers:keyAccess">;
    fixKey: Ask<"servers:fixKey">;
    open: Ask<"servers:open">;
    reconnect: Ask<"servers:reconnect">;
    onChanged: Hear<"servers:changed">;
  };
  databases: {
    save: Ask<"databases:save">;
    forget: Ask<"databases:forget">;
    remove: Ask<"databases:remove">;
    forgetCert: Ask<"databases:forgetCert">;
    connect: Ask<"db:connect">;
    close: Ask<"db:close">;
    test: Ask<"db:test">;
    trust: Ask<"db:trust">;
    authority: Ask<"db:authority">;
    names: Ask<"db:databases">;
    choose: Ask<"databases:choose">;
    chooseSchemas: Ask<"databases:schemas">;
    newPlan: Ask<"db:newPlan">;
    create: Ask<"db:new">;
    roles: Ask<"db:roles">;
    role: Ask<"db:role">;
    grants: Ask<"db:grants">;
    account: Ask<"db:account">;
    saveAccount: Ask<"db:saveAccount">;
    grant: Ask<"db:grant">;
    schemas: Ask<"db:schemas">;
    objects: Ask<"db:objects">;
    collections: Ask<"db:collections">;
    docSizes: Ask<"db:docSizes">;
    docFind: Ask<"db:docFind">;
    docCount: Ask<"db:docCount">;
    docSql: Ask<"db:docSql">;
    docFields: Ask<"db:docFields">;
    docStop: Ask<"db:docStop">;
    docOpen: Ask<"db:docOpen">;
    docSteps: Ask<"db:docSteps">;
    docSample: Ask<"db:docSample">;
    docStepsText: Ask<"db:docStepsText">;
    docTarget: Ask<"db:docTarget">;
    docWrite: Ask<"db:docWrite">;
    docMade: Ask<"db:docMade">;
    docIntend: Ask<"db:docIntend">;
    docCarry: Ask<"db:docCarry">;
    docDraft: Ask<"db:docDraft">;
    docPeek: Ask<"db:docPeek">;
    docJson: Ask<"db:docJson">;
    docReview: Ask<"db:docReview">;
    docApply: Ask<"db:docApply">;
    docText: Ask<"db:docText">;
    docLeave: Tell<"db:docLeave">;
    page: Ask<"db:page">;
    count: Ask<"db:count">;
    value: Ask<"db:value">;
    saveValue: Ask<"db:save">;
    look: Ask<"db:look">;
    bytes: Ask<"db:bytes">;
    fileBytes: Ask<"db:fileBytes">;
    pickFile: Ask<"db:pick">;
    forgetTab: Tell<"db:forget">;
    run: Ask<"db:run">;
    review: Ask<"db:review">;
    apply: Ask<"db:apply">;
    columns: Ask<"db:columns">;
    structure: Ask<"db:structure">;
    object: Ask<"db:object">;
    blank: Ask<"db:blank">;
    shape: Ask<"db:shape">;
    reshape: Ask<"db:reshape">;
    docExportPlan: Ask<"db:docExportPlan">;
    docExport: Ask<"db:docExport">;
    docExportStop: Tell<"db:docExportStop">;
    onDocExporting: Hear<"db:docExporting">;
    docImportOpen: Ask<"db:docImportOpen">;
    docImportPlan: Ask<"db:docImportPlan">;
    docImport: Ask<"db:docImport">;
    docImportStop: Tell<"db:docImportStop">;
    docPair: Ask<"db:docPair">;
    docPeople: Ask<"db:docPeople">;
    docWho: Ask<"db:docWho">;
    docWhoPlan: Ask<"db:docWhoPlan">;
    docWhoRun: Ask<"db:docWhoRun">;
    docMatchPlan: Ask<"db:docMatchPlan">;
    docMatch: Ask<"db:docMatch">;
    docMatchStop: Tell<"db:docMatchStop">;
    onDocMatching: Hear<"db:docMatching">;
    docCopyPlan: Ask<"db:docCopyPlan">;
    docCopy: Ask<"db:docCopy">;
    docCopyStop: Tell<"db:docCopyStop">;
    onDocCopying: Hear<"db:docCopying">;
    onDocImporting: Hear<"db:docImporting">;
    exportPlan: Ask<"db:exportPlan">;
    export: Ask<"db:export">;
    stopExport: Tell<"db:exportStop">;
    showExport: Tell<"db:exportShow">;
    onExporting: Hear<"db:exporting">;
    backupPlan: Ask<"db:backupPlan">;
    backup: Ask<"db:backup">;
    openRestore: Ask<"db:restoreOpen">;
    restorePlan: Ask<"db:restorePlan">;
    restore: Ask<"db:restore">;
    findProgram: Ask<"db:nativeFind">;
    stopNative: Tell<"db:nativeStop">;
    onNative: Hear<"db:native">;
    openScript: Ask<"db:scriptOpen">;
    scriptPlan: Ask<"db:scriptPlan">;
    script: Ask<"db:script">;
    stopScript: Tell<"db:scriptStop">;
    onScripting: Hear<"db:scripting">;
    openImport: Ask<"db:importOpen">;
    importPlan: Ask<"db:importPlan">;
    import: Ask<"db:import">;
    saveLeftOut: Ask<"db:importSave">;
    stopImport: Tell<"db:importStop">;
    onImporting: Hear<"db:importing">;
    copyPlan: Ask<"db:copyPlan">;
    copy: Ask<"db:copy">;
    stopCopy: Tell<"db:copyStop">;
    onCopying: Hear<"db:copying">;
    rowCompare: Ask<"db:rowCompare">;
    rowComparePage: Ask<"db:rowComparePage">;
    rowCompareValue: Ask<"db:rowCompareValue">;
    stopRowCompare: Tell<"db:rowCompareStop">;
    onRowComparing: Hear<"db:rowComparing">;
    rowApplyPlan: Ask<"db:rowApplyPlan">;
    rowApply: Ask<"db:rowApply">;
    saveRowApply: Ask<"db:rowApplySave">;
    stopRowApply: Tell<"db:rowApplyStop">;
    onRowApplying: Hear<"db:rowApplying">;
    saveMatch: Ask<"db:matchSave">;
    match: Ask<"db:match">;
    rematch: Ask<"db:rematch">;
    unsaved: Tell<"db:unsaved">;
    openSql: Ask<"sql:open">;
    saveSql: Ask<"sql:save">;
    result: Ask<"db:result">;
    cancel: Ask<"db:cancel">;
    agent: Ask<"db:agent">;
    agentIn: Tell<"db:agentIn">;
    allowAgents: Ask<"db:agents">;
    onPaneAsk: Hear<"pane:ask">;
    paneAnswer: Tell<"pane:answer">;
    onAgentRan: Hear<"pane:ran">;
    back: Tell<"db:back">;
    keepSql: Ask<"sql:keep">;
    readSql: Ask<"sql:read">;
    dropSql: Tell<"sql:drop">;
    onChanged: Hear<"databases:changed">;
  };
  sftp: {
    list: Ask<"sftp:list">;
    read: Ask<"sftp:read">;
    preview: Ask<"sftp:preview">;
    save: Ask<"sftp:save">;
    stat: Ask<"sftp:stat">;
    close: Ask<"sftp:close">;
    download: Ask<"sftp:download">;
    downloadHere: Ask<"sftp:downloadHere">;
    downloadInto: Ask<"sftp:downloadInto">;
    upload: Ask<"sftp:upload">;
    uploadFolder: Ask<"sftp:uploadFolder">;
    cancel: Ask<"sftp:cancel">;
    create: Ask<"sftp:create">;
    rename: Ask<"sftp:rename">;
    remove: Ask<"sftp:remove">;
    onTransfer: Hear<"sftp:transfer">;
    pathOf: (file: File) => string | null;
  };
  links: {
    onAsk: Hear<"links:ask">;
    onBack: Hear<"links:back">;
    answer: Tell<"links:answer">;
    reply: Ask<"links:reply">;
  };
  notify: Tell<"notify:show">;
  onToast: Hear<"notify:toast">;
  onNotifyClick: Hear<"notify:click">;
  suggest: Ask<"suggest:sources">;
  files: {
    stat: Ask<"files:stat">;
    where: Ask<"files:where">;
    whereIn: Ask<"files:whereIn">;
    measure: Ask<"files:measure">;
    preview: Ask<"files:preview">;
    list: Ask<"files:list">;
    locate: Ask<"files:locate">;
    previewIn: Ask<"files:previewIn">;
    openNative: Ask<"files:openNative">;
    showNative: Ask<"files:showNative">;
    read: Ask<"files:read">;
    save: Ask<"files:save">;
    createIn: Ask<"files:createIn">;
    renameIn: Ask<"files:renameIn">;
    removeIn: Ask<"files:removeIn">;
    readIn: Ask<"files:readIn">;
    saveIn: Ask<"files:saveIn">;
    pasteImage: Ask<"paste:image">;
  };
  settings: {
    get: Ask<"settings:get">;
    set: Tell<"settings:set">;
  };
  onData: Hear<"session:data">;
  onState: Hear<"session:state">;
  onKnown: Hear<"session:known">;
  onCwd: Hear<"session:cwd">;
  onExit: Hear<"session:exit">;
  onRemoteChanged: Hear<"remote:changed">;
  onRemoteData: Hear<"remote:data">;
  onRemoteState: Hear<"remote:state">;
  onRemoteClosed: Hear<"remote:closed">;
  platform: string;                 // process.platform
  own: string | null;               // the group this window is only for, see ownwindow.ts
  openWindow: Ask<"window:open">;
  chooseFolder: Ask<"folder:choose">;
}
