// What is in settings.json. This is what OwlShell writes: a file on disk can be
// edited by anyone, so what is read back is checked by code before it is one of
// these. See store.ts.

export type Theme = "system" | "dark" | "light";
export type AgentKind = "claude" | "codex" | "gemini" | "opencode";

// An agent the + menu offers.
export interface Agent { name: string; command: string; kind: AgentKind }

// How a group's tabs are isolated. A tab records only the first two.
export interface Sandbox { image: string; folder: string; shell?: string; network?: boolean }
export type TabSandbox = Pick<Sandbox, "image" | "folder">;

// A command a tab was opened for: an agent, when it says which, or one of a
// project's.
export interface Run {
  key: string;
  name: string;
  command: string;
  cwd: string | null;
  sandbox: TabSandbox | null;
  agent?: AgentKind;
  talk?: Talk;                      // the conversation it last had
  tree?: Worktree;                  // made for it, and `cwd` is in it
}

// A git worktree that was made for an agent: its folder, the first folder of
// that repository, its branch, and the commit it began at.
// `part`: some folders were left out of it.
export interface Worktree { dir: string; repo: string; branch: string; base: string; part?: true }
// For a repository: whether agents open in one, which folders are not in it, which
// files that git ignores are copied into it, and what is run there before the agent.
export interface TreeChoice { on: boolean; without: string[]; copy: string[]; run: string }

// A conversation of an agent: its ID, the folder it is in, and the config folder
// of the account it is on. Never what was said. No ID is one that could not be
// told, and is chosen from the agent's own list. No agent is Claude Code, as it
// was the only one at first. For OpenCode `home` is the file it keeps them in.
// See talks.ts.
export interface Talk { id: string | null; dir: string; home: string; agent?: "codex" | "opencode" }

export interface LastCommand { command: string; dir: string }

// ---- a tab, as it is kept ------------------------------------------------
export interface SavedShell {
  kind: "shell";
  name: string | null;              // null unless you gave it one
  cwd: string | null;
  sandbox: TabSandbox | null;
  last?: LastCommand;
}
export interface SavedFiles { kind: "files"; name: string; rel: string }
// `database` is left out by older versions, and is then the one opened first.
// Where it is, and not what was filtered by: that can be somebody's data.
export interface SavedTable { kind: "table"; name: string; database?: string; schema: string; table: string }
export interface SavedDocs { kind: "docs"; name: string; database: string; collection: string }
export interface SavedAgent { kind: "agent"; name: string; run: Run }
export interface SavedRun { kind: "run"; name: string; run: Run }
export interface SavedServer { kind: "server"; name: string; server: string }   // the server's id

// The ones that have to be started come back asleep.
export type Startable = SavedAgent | SavedRun | SavedServer;
// Its SQL is kept apart and encrypted, by the key. See queries.ts.
export interface SavedQuery { kind: "query"; name: string; database?: string; key: string; steps?: true }      // steps: of an aggregation
export type SavedTab = SavedShell | SavedFiles | SavedTable | SavedDocs | SavedQuery | Startable;
export type ClosedTab = SavedTab & { closed: number };   // when, in ms

// ---- groups and workspaces -----------------------------------------------
// What a group is for. Set when it is made, and not changed after that.
export type GroupType = "shell" | "database";

export interface SavedGroup {
  id: string;
  name: string;
  workspace?: string;               // that workspace's id
  type?: GroupType;                 // none is a shell group
  cwd?: string | null;
  color?: string | null;
  sandbox?: Sandbox | null;
  parent?: string;                  // the id of the group it is in
  folded?: boolean;
  hidden?: boolean;
  noList?: boolean;                 // a Database group's tables are not listed
  agentTabs?: boolean;              // Claude may use the tabs of other agents here
  // Each a SavedTab, unless somebody edited the file or a later version wrote
  // it: look with isSavedTab() before opening one.
  tabs?: unknown[];
  active?: number;                  // a place in `tabs`, -1 for none
  recent?: ClosedTab[];
}

export interface Workspace {
  id: string;
  name: string;
  group: string | null;             // the one last on screen in it
  used?: number;
  beside?: Beside;                  // what was on screen with it
}
export interface Beside {
  group: string;
  left: boolean;                    // that one is on the left
  at: number;                       // how much of the width the left one has, 0 to 1
}

// ---- SSH servers ---------------------------------------------------------
export type ServerAuth = "key" | "agent" | "password";
export interface Server {
  id: string;
  name: string;
  host: string;
  user: string;
  port: number | null;
  auth: ServerAuth;
  keyFile: string | null;
  folder: string | null;
  jump: string | null;
  used: number;
}

// ---- databases -----------------------------------------------------------
// The ones that speak SQL. MySQL is the second one too. All that makes or reads
// SQL takes one of these, so that nothing else ends up there by mistake.
export type SqlEngine = "postgres" | "mariadb";
export type Engine = SqlEngine | "mongodb";
// The connection of a Database group. The password is kept apart, encrypted.
// One certificate and no other, or the authorities a server's must be from.
export interface Certificate { kind: "pin" | "ca"; pem: string }
export interface Database {
  id: string;                       // the group's
  engine: Engine;
  host: string;
  port: number | null;              // null for the engine's own
  cluster?: "set" | "srv";          // MongoDB: find its servers, from the ones here or by a name in DNS. Without it, this server alone
  more?: string[];                  // other servers of a "set", each host:port
  user: string;                     // "" for none, which only MongoDB can do
  authDb?: string;                  // MongoDB: the database that holds the user, if not admin
  database: string;                 // the one to open first, or "" for none
  databases?: string[];             // the ones to show; without it, that one
  schemas?: Record<string, string[]>;   // the schemas to show, by database. All of one that is not in it. PostgreSQL only
  tls: "verify" | "off";
  cert?: Certificate;               // none for the ones everybody trusts
  readOnly: boolean;
  via?: string;                     // the id of an SSH server to go through
  product?: "MariaDB" | "MySQL";    // which it was when last connected, only for its logo
  agents?: "write" | "run";         // what agents may do here: nothing, unless it says so
  agentRows?: number;               // the most that one query of theirs gives, if not the usual
}

// What the local tabs may use, all together. See limits.ts. The first two are in
// percent of this computer, the third is a number of processes and threads.
export interface Limit { on: boolean; at: number }
export interface ResourceLimits { cpu: Limit; memory: Limit; processes: Limit }
export interface LimitsRoom { cpus: number; memory: number }      // what there is; memory in bytes

export interface Relay { host: string; port: number }

// ---- the file ------------------------------------------------------------
export interface Settings {
  window: { width: number; height: number; x?: number; y?: number };
  fontSize: number;
  fontFamily?: string;
  theme: Theme;
  accent: string;
  cursorBlink: boolean;
  showHidden: boolean;
  diffSplit: boolean;
  scrollback: number;
  recentRuns: string[];
  worktrees: Record<string, TreeChoice>;      // by the first folder of the repository
  agents: Agent[] | null;           // null until they were looked for once
  servers: Server[];
  databases: Database[];
  notify: boolean;
  limits: ResourceLimits;
  usage: boolean;
  suggest?: boolean;
  sidebar: boolean;
  fileWidth: number;
  fileTree: boolean;
  mdPreview: boolean;
  sqlPane: boolean;                 // above the rows of a table
  docGrid: boolean;                 // the documents of MongoDB as a grid, and not as a list
  tableRows: number;                // on one page of a database's table
  dbListWidth: number;              // 0 until dragged, as the four below
  agentWidth: number;               // beside a query
  agentHeight: number;              // below it, in a narrow window
  scratchHeight: number;            // under a terminal
  besideWidth: number;              // this computer's files beside a server's
  groups: SavedGroup[];
  workspaces: Workspace[];
  activeWorkspace: string | null;
  activeGroup: number;              // from before there were workspaces
  reopen: boolean;
  rerun: boolean;
  dbTools?: string[];               // folders with pg_dump and the like, that you chose
  localOnly: boolean;
  allowIncoming: boolean;
  relay: Relay;
}

// What reading it gives. The parts that are acted on are anything at all until
// they were looked at; the rest are plain choices, shown or taken as on or off.
export type SettingsRead = Omit<Settings, "groups" | "servers" | "databases" | "agents" | "workspaces" | "limits"> &
  { groups: unknown; servers: unknown; databases: unknown; agents: unknown; workspaces: unknown; limits: unknown };
