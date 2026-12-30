// What the window holds: tabs, the groups they are in, and open files. Main
// knows nothing of these. What is kept of them on disk is in settings.ts.
import type { ClosedTab, GroupType, LastCommand, Run, Sandbox, Startable, TabSandbox, Workspace } from "./settings.ts";
import type { DocWho, DocStep, Filter, RowKind, TableQuery } from "./db.ts";
import type { AgentRan, SessionState, Stat, TabServer } from "./ipc.ts";

// ---- tabs ----------------------------------------------------------------
// What a program in a tab says it is doing. See status.js.
export interface ProgramStatus {
  state: "idle" | "working" | "blocked" | "done" | "error";
  kind: "permission" | "question" | "auth" | null;
  app: string | null;
  task?: string;                    // the one that began last
}

interface TabBase {
  id: string;
  name: string;
  renamed?: boolean;                // by you, so no program may change it
  cwd: string;                      // as it is shown, with ~ for home
  state: SessionState;
}

// A tab with a terminal in it. None of these has a `kind`: `device` and
// `server` say which it is. Compare `device` with undefined: a plain `if` leaves
// room for an empty string, and so for a remote tab.
interface TerminalTab extends TabBase {
  kind?: undefined;
  exit?: number;                    // what a failed command ended with
  status?: ProgramStatus | null;
}

export interface LocalTab extends TerminalTab {
  device?: undefined;
  server?: undefined;
  sessionId: string;
  sandbox?: TabSandbox | null;
  known?: boolean;                  // sandboxed, and its state can be told all the same
  mark?: string;                    // how this shell's own prompt is known
  run?: Run;
  up?: "starting" | "running" | null;     // an agent, until it has stopped
  tools?: true;                     // Claude here was given the ones for other tabs
  last?: LastCommand | null;
  offer?: LastCommand | null;       // the one from last time, to run again
  again?: LastCommand | null;       // that one, while it is being typed
  killed?: boolean;                 // its shell was, and the tab is kept for what it printed
}
export interface ServerTab extends TerminalTab {
  device?: undefined;
  server: TabServer;
  sessionId: string;
  lost?: boolean;                   // cut off, and kept for what it printed
  connecting?: boolean;             // until ssh prints something: a question, or what the server says
}
export interface RemoteTab extends TerminalTab {
  device: string;                   // the pin of the machine it is on
  server?: undefined;
  sid: number;
  attached?: number;
}

// An explorer, and a tab from last time that has not been started. Neither has
// a session.
// One place an explorer pane is showing: a folder of this computer's, or one
// on a server. A tab is itself one of these, and may hold a second beside it.
export interface FilesSide {
  rel: string;
  open?: string[];                  // the folders open in the tree
  server?: { id: string; name: string; where?: string };
}
export interface FilesTab extends TabBase, FilesSide {
  kind: "files";
  device?: undefined;
  fid: number;
  rel: string;
  // This computer's files shown beside a server's, in the same tab. Local on
  // the left, so this is the pane that comes first on screen. Not saved: a
  // tab on a server is not either, and a view is not worth half-restoring.
  beside?: FilesSide;
}
export interface AsleepTab extends TabBase {
  kind: "asleep";
  device?: undefined;
  server?: undefined;
  sleep: Startable;
  waking?: boolean;
}

// A table or a view of a Database group. What it shows is in ui.tables.
export interface TableTab extends TabBase {
  kind: "table";
  device?: undefined;
  server?: undefined;
  database: string;
  schema: string;
  table: string;
  filters: Filter[];
  any: boolean;
  sort: TableQuery["sort"];
  page: number;
  size: number;
  structure?: boolean;              // how it is made is on screen, and not its rows
  own?: string | null;              // typed over the SQL that is behind the rows
}

// What an agent can be beside, and write in.
export interface HasAgent {
  agent?: LocalTab | null;          // the terminal beside it
  agentRan?: AgentRan[];
  by?: { name: string; was: string; now?: string } | null;      // who wrote what is there, and what was before
}
export type AskTab = QueryTab | DocTab;

// SQL of your own. `key` is what it is kept under; `lost` is why it is not.
export interface QueryTab extends TabBase, HasAgent {
  kind: "query";
  device?: undefined;
  server?: undefined;
  database: string;                 // where it runs, or "" while none is chosen
  key: string;
  sql: string;
  version: number;                  // counts what you typed, and not what an agent wrote
  lost?: string | null;
  filed?: string;                   // as it is in a file of yours
  size: number;
  steps?: true;                     // on MongoDB: `sql` has the steps of an aggregation
  docs?: DocTab;                    // on MongoDB: what the SQL became, as if you had asked it in a tab of the collection
}

export type CompareWhat = "structure" | "rows" | "both";
// How the tables of two schemas are made, side by side, or the rows of two tables. Not kept for next time.
export interface CompareTab extends TabBase {
  kind: "compare";
  device?: undefined;
  server?: undefined;
  database: string;
  schema: string;
  there: { group: string; database: string; schema: string };
  one: { here: string; there: string } | null;      // a single table, or all of them
  on: string | null;                // the one of them that is looked at
  all: boolean;                     // what is the same is shown too
  what: CompareWhat;                // what was asked for. The other can still be, from the tab
  side: "structure" | "rows";
  show: RowKind;
  without: string[];                // columns that are left out of comparing rows
  said?: string;                    // what was applied last, and the names of the copies
}

// A collection of MongoDB. The three are what was asked last, and `draft` what is typed.
export interface DocTab extends TabBase, HasAgent {
  kind: "docs";
  device?: undefined;
  server?: undefined;
  database: string;
  collection: string;
  filter: string;
  fields: string;
  sort: string;
  draft: { filter: string; fields: string; sort: string };
  side: "docs" | "fields" | "indexes" | "rules";          // which fields there are is on screen, and not the documents
  page: number;
  size: number;
  skip?: number;                    // of a SELECT, and what it shows in which order
  limit?: number | null;
  names?: string[];
  steps?: DocStep[];                // it is worked out in steps, and not found
}

// Somebody of the server, and what they may do in one database. Not kept for next time.
export interface RoleTab extends TabBase {
  kind: "role";
  device?: undefined;
  server?: undefined;
  database: string;                 // or "" while the group shows none
  who: { name: string; host?: string };
  of?: DocWho;                      // the same for MongoDB. Without a name it is a new one
  side: "rights" | "groups" | "settings";
  find: string;
}

// A new kind goes in here. Whatever has to treat each of them differently ends
// in `t satisfies never`, and is then an error until it knows the new one.
export type SessionTab = LocalTab | ServerTab | RemoteTab;
export type Tab = SessionTab | FilesTab | AsleepTab | TableTab | QueryTab | CompareTab | RoleTab | DocTab;

// ---- groups --------------------------------------------------------------
interface GroupBase {
  name: string;
  tabs: Tab[];
  active?: string;                  // a tab's id
}
export interface LocalGroup extends GroupBase {
  id: string;
  device?: undefined;
  space: string;                    // the workspace's id
  type?: GroupType;                 // none is a shell group
  cwd?: string;
  color?: string;
  sandbox?: Sandbox;
  parent?: string;                  // the id of the group it is in
  folded?: boolean;
  hidden?: boolean;
  noList?: boolean;                 // a Database group's tables are not listed
  agentTabs?: boolean;              // Claude may use the tabs of other agents here
  waiting?: { tabs: unknown[]; active: number };    // as saved, and not opened yet
  recent?: ClosedTab[];
}
// Another machine's sessions. Nothing about it is kept here.
export interface DeviceGroup extends GroupBase {
  id?: undefined;
  device: string;
}
export type Group = LocalGroup | DeviceGroup;

export type Space = Workspace;

// ---- files open on the right ---------------------------------------------
export interface FileSource {
  tab: Tab;
  path: string;
  real?: string;                    // which file on this computer it is
  stat?: Partial<Omit<Extract<Stat, { exists: true }>, "exists">>;
  explorer?: { group: string | undefined };   // from an explorer, not a terminal
  // Which side of a two-pane explorer it came from, since a tab on a server
  // may show this computer's files beside them and so no longer says. Absent
  // means the tab is what says, which is every other way a file is opened.
  side?: { server?: { id: string; name: string; where?: string } };
}
export interface OpenFile extends FileSource { id: string; name: string; dirty: boolean }

