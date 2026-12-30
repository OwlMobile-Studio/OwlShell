// What the window holds, in one reactive object: components read it and
// re-render the parts that changed. What changes it is in the files beside this
// one, and ../../store.ts is all of them together.
import { reactive, computed, toRaw } from "vue";
import { keyOf, COLORS } from "../util.ts";
import { pathOf } from "../../features/groups/groups.ts";
import { inSpace } from "../../features/groups/spaces.ts";
import { SIZE } from "../../../../db/rules.ts";
import type { Copying } from "../../features/sql/store/copy.ts";
import type { Exporting } from "../../features/sql/store/export.ts";
import type { Importing } from "../../features/sql/store/import.ts";
import type { Scripting } from "../../features/sql/store/script.ts";
import type { NativeJob } from "../../features/database/store/native.ts";
import type { DocMatching } from "../../features/mongodb/store/docmatch.ts";
import type { DocCopying } from "../../features/mongodb/store/doccopy.ts";
import type { DocExporting, DocImporting } from "../../features/mongodb/store/docfiles.ts";
import type { RowApplying } from "../../features/sql/store/rowapply.ts";
import type { Matching } from "../../features/sql/store/match.ts";
import type { Pair, Part } from "../../features/sql/dbcompare.ts";
import type { Edits } from "../../features/sql/dbedits.ts";
import type { Saving } from "../../features/sql/store/edits.ts";
import type { AskTab } from "../../../../types/state.ts";
import type { DocPeople, DocWhoSaving, DocWhoShown } from "../../features/mongodb/store/docwho.ts";
import type { RowComparePage, RowCompareSaid, RowCompareStep, RowCompareValue, RowKind } from "../../../../types/db.ts";
import type { DocMade } from "../../../../types/db.ts";
import type { DocChange } from "../../features/mongodb/store/docmade.ts";
import type { StepsWriting } from "../../features/mongodb/store/steps.ts";
import type { DocEdits, DocJson, DocSaving } from "../../features/mongodb/store/docedits.ts";
import type { Shaping } from "../../features/sql/store/structure.ts";
import type { Widths } from "../../features/sql/dbwidths.ts";
import type { Found } from "../../features/terminal/find.ts";
import type { Agent, LimitsRoom, Settings } from "../../../../types/settings.ts";
import type { ConnectAnswer, LockStatus, NetworkInfo, SessionState, ShownDatabase, ShownServer, Toast, Transfer, UsageAccount, WorktreeState } from "../../../../types/ipc.ts";
import type { DocPart, DbFile, Account, ShapePlan, RightChange, DbWho, RoleList, RoleView, DbObject, DocFields, DocObject, DocPage, Typed, DbSchema, DbValue, ResultQuery, RunAnswer, Structure, TablePage } from "../../../../types/db.ts";
import type { RoleTab, Group, LocalGroup, OpenFile, QueryTab, Space, Tab } from "../../../../types/state.ts";

// Anything crossing the IPC bridge must be a plain object. Electron's
// structured clone throws on a reactive Proxy ("An object could not be
// cloned"), which silently broke saving groups and opening sandboxed tabs.
export const plain = <T>(v: T): T => (v == null ? v : JSON.parse(JSON.stringify(toRaw(v))));

// The settings the window acts on, each with a value.
export type Prefs = { agents: Agent[] } & Required<Pick<Settings,
  "theme" | "accent" | "cursorBlink" | "scrollback" | "fontFamily" | "showHidden" | "diffSplit" | "suggest" |
  "reopen" | "rerun" | "recentRuns" | "worktrees" | "notify" | "limits" | "usage" | "sidebar" | "fileWidth" | "fileTree" | "mdPreview" | "tableRows" | "docGrid" | "sqlPane" |
  "dbListWidth" | "agentWidth" | "agentHeight" | "scratchHeight" | "besideWidth">>;

// The other side of the window, while there are two. See sides.ts.
export interface Split {
  group: Group;
  left: boolean;                    // it is the one on the left
  at: number;                       // how much of the width the left one has
}

interface State {
  own: string | null;
  groups: Group[];
  spaces: Space[];
  space: string | null;
  currentGroup: Group | null;
  current: Tab | null;
  split: Split | null;
  slot: 0 | 1;
  net: NetworkInfo | null;
  sandboxAvailable: boolean;
  limitsRoom: LimitsRoom | null;
  usage: UsageAccount[];
  account: string | null;
  servers: ShownServer[];
  databases: ShownDatabase[];
  canSave: { ok: boolean; why: string | null };
  canSaveSsh: { ok: boolean; why: string | null };
  lock: Omit<LockStatus, "theme" | "accent"> & { at: number };
  userName: string;
  prefs: Prefs;
}

export const state: State = reactive<State>({
  own: null,             // the group this window is only for, see main.ts
  groups: [],            // in the order on screen, a sub-group after its parent
  spaces: [],            // the workspaces
  space: null,           // the id of the one on screen
  currentGroup: null,
  current: null,         // the tab on screen, on the side with the focus
  split: null,           // the side without it
  slot: 0,               // which place in the page the one with the focus has
  net: null,             // last remote:describe snapshot
  sandboxAvailable: false,
  limitsRoom: null,      // what this computer has, or null if tabs cannot be limited
  usage: [],             // agent accounts and their limits, from main
  account: null,         // the one the tab on screen is on, if that can be told
  servers: [],           // SSH servers, as main has them stored
  databases: [],         // the connections of Database groups, as main has them
  canSave: { ok: false, why: null },   // whether passwords can be remembered
  canSaveSsh: { ok: false, why: null },  // and those typed for an SSH server
  // The master PIN, as main has it. `wait` is in milliseconds from `at`.
  lock: { on: false, locked: false, kind: "digits", idle: 0, wait: 0, damaged: false, at: 0 },
  userName: "",          // yours here, the likeliest one there
  prefs: { theme: "system", accent: "#f2a93b", cursorBlink: true, scrollback: 10000, fontFamily: "",
           showHidden: false, diffSplit: true, suggest: true, reopen: true, rerun: true,
           recentRuns: [], worktrees: {}, agents: [], notify: true, usage: true,
           limits: { cpu: { on: true, at: 90 }, memory: { on: false, at: 75 }, processes: { on: false, at: 4000 } },
           sidebar: true, fileWidth: 420, fileTree: false, mdPreview: true, tableRows: SIZE, docGrid: false, sqlPane: true,
           dbListWidth: 0, agentWidth: 0, agentHeight: 0, scratchHeight: 0, besideWidth: 0 },
});

// Dialog state. Each dialog is a component that opens when its slot is set,
// so nothing has to reach into the DOM to call showModal().
export type SettingsSection = "appearance" | "terminal" | "agents" | "limits" | "security" | "remote" | "about";
export interface Question { title: string; value: string; options: string[]; resolve: (answer: string | null) => void }
export type MenuItem = { sep: true } | {
  sep?: undefined;
  label: string;
  icon?: string;
  key?: string | null;              // the shortcut, to show beside it
  checked?: boolean;                // there at all for one of several to choose from
  disabled?: boolean;
  state?: SessionState | null;
  action: () => unknown;
};
// What a git dialog is about: `group` is an id, `rel` a path in its folder.
export interface GitFile { group: string; name: string; rel: string; branch?: string }

// What was read of a group's databases, by the connection it came through.
export interface DbList {
  since: number;
  search: string;
  open: string[];                   // the databases that are unfolded
  in: Record<string, DbIn | undefined>;      // by database, once it was opened
}
// The same of a MongoDB group. `shut`: the sections that are folded.
export interface DocList { since: number; search: string; open: string[]; shut: string[]; in: Record<string, { list: DocObject[] | null; sizes: Record<string, number>; error: string } | undefined> }
export interface RolesView { since: number; open: boolean; list: RoleList | null; error: string }
export interface RoleEdits { rights: Record<string, RightChange>; groups: Record<string, DbWho & { give: boolean }> }
// `was` is null for a new one, and `form` for one that is dropped.
export interface Accounting { group: LocalGroup; database: string; was: DbWho | null; me: boolean; form: (Account & { name: string; host: string }) | null }
export interface Granting { group: LocalGroup; tab: RoleTab; plan: ShapePlan | null; busy: boolean; over: boolean; bad: { error: string; detail?: string } | null }
export interface RoleTabView { since: number; database: string; busy: boolean; view: RoleView | null; error: { error: string; detail?: string } | null }
export interface DbIn {
  since: number;
  schemas: DbSchema[] | null;
  objects: Record<string, DbObject[] | undefined>;      // by schema, once it was opened
  open: string[];                   // the schemas that are unfolded
  shut: string[];                   // the sections that are not
  error: string;
}
export interface TableView {
  since: number;
  page: TablePage | null;
  busy: boolean;
  error: { error: string; detail?: string } | null;
  count: number | null;             // of the rows that match, once it was asked for
  at: { row: number; column: number } | null;      // the cell you are on
  saved?: string;                   // what the last save did, until something else is asked for
  open: boolean;                    // its whole value is beside the rows
  value: { busy: true } | { error: string } | (DbValue & { typed?: true; from?: DbFile }) | null;       // `typed`: by you, and not saved
}

// The documents of a collection. `open`: what is unfolded in each, by its path.
export interface DocView {
  since: number;
  turn: number;
  page: DocPage | null;
  busy: boolean;
  error: { error: string; detail?: string; typed?: Typed } | null;
  count: number | null;
  counting: boolean;
  open: Record<string, Record<string, true | undefined>>;      // a new one by its key
}

// Which fields a sample of them has. Kept with the connection, and used for what is suggested.
export interface DocMadeView { since: number; busy: boolean; made: DocMade | null; error: { error: string; detail?: string } | null; rule: { text: string; action: string; was: { text: string; action: string } } | null }
export interface DocFieldsView { since: number; busy: boolean; made: DocFields | null; error: { error: string; detail?: string } | null }

// How a table is made, as it was read.
export interface StructureView {
  since: number;
  made: Structure | null;
  busy: boolean;
  error: { error: string; detail?: string } | null;
}

// What comparing two schemas found. `parts` is null until that one was read.
export interface CompareItem extends Pair { parts: (Part | DocPart)[] | null; error: string; made?: [Structure | null, Structure | null] }
export interface CompareView { busy: boolean; error: { error: string; detail?: string } | null; items: CompareItem[] }

// What comparing the rows of two tables found. Main has the rows; this is the page on screen.
export interface RowCompareView {
  busy: boolean;
  stopped: boolean;
  error: { error: string; detail?: string } | null;
  no: string;                       // why they cannot be compared
  without: string[];                // as it was when they were
  step: RowCompareStep;
  done: Extract<RowCompareSaid, { all: string[] }> | null;
  page: number;
  shown: { kind: RowKind; page: RowComparePage } | null;
  at: { row: number; column: number } | null;      // in the page
  value: RowCompareValue | null;
}

// The same of all tables of a schema, where only how many is known.
export interface RowListItem extends Pair { step: RowCompareStep | null; done: boolean; no: string; bad?: true }     // `no`: why it was not compared, and `bad` when that was an error
export interface RowListView { busy: boolean; stopped: boolean; error: { error: string; detail?: string } | null; items: RowListItem[]; at: number | null }     // `at`: the one that is read now

// What SQL of your own gave, in a query's tab or over a table's rows.
export interface ResultView extends TableView {
  ran: Omit<RunAnswer, "page"> | null;
  began: number;
  ended: number | null;
  stopping: boolean;
  shown: ResultQuery;
}

interface Ui {
  ask: Question | null;
  search: boolean;
  group: LocalGroup | null;
  newGroup: { parent: LocalGroup | null } | null;
  allow: { group: LocalGroup; tab: AskTab; agent: Agent } | null;
  lists: Record<string, DbList | undefined>;
  docLists: Record<string, DocList | undefined>;
  tables: Record<string, TableView | undefined>;
  docViews: Record<string, DocView | undefined>;
  docEdits: Record<string, DocEdits | undefined>;
  docSaving: DocSaving | null;
  writing: StepsWriting | null;
  docMade: Record<string, DocMadeView | undefined>;
  docChange: DocChange | null;
  docJson: DocJson | null;
  docFields: Record<string, DocFieldsView | undefined>;
  results: Record<string, ResultView | undefined>;
  widths: Record<string, Widths | undefined>;
  edits: Record<string, Edits | undefined>;
  saving: Saving | null;
  structures: Record<string, StructureView | undefined>;
  shaping: Shaping | null;
  roles: Record<string, RolesView | undefined>;
  accounting: Accounting | null;
  roleEdits: Record<string, RoleEdits | undefined>;
  granting: Granting | null;
  roleViews: Record<string, RoleTabView | undefined>;
  docPeople: Record<string, DocPeople | undefined>;
  docWho: Record<string, DocWhoShown | undefined>;
  docWhoSaving: DocWhoSaving | null;
  compares: Record<string, CompareView | undefined>;
  rowCompares: Record<string, RowCompareView | undefined>;
  rowLists: Record<string, RowListView | undefined>;
  rowApplying: RowApplying | null;
  matching: Matching | null;
  copying: Copying | null;
  exporting: Exporting | null;
  importing: Importing | null;
  docCopying: DocCopying | null;
  docExport: DocExporting | null;
  docImport: DocImporting | null;
  scripting: Scripting | null;
  native: NativeJob | null;
  docMatching: DocMatching | null;
  docComparing: { group: LocalGroup; database: string; collection: string | null } | null;
  comparing: { group: LocalGroup; database: string; schema: string; table: string | null; view?: boolean; rows?: number | null } | null;     // `rows`: about how many
  pick: LocalGroup | null;
  pickSchemas: { group: LocalGroup; database: string } | null;
  making: { group: LocalGroup; done?: (name: string) => void } | null;     // a new database
  links: Record<string, { busy: boolean; answer: ConnectAnswer | null }>;
  settings: boolean;
  settingsAt: SettingsSection;      // the section on screen, or the last one that was
  devices: boolean;
  files: OpenFile[];
  file: OpenFile | null;
  git?: GitFile | null;
  history?: { group: string; branch?: string } | null;
  branches: { group: string; nested?: boolean } | null;
  worktree: { group: LocalGroup; agent?: Agent } | null;
  treeMaking: string | null;
  treeFolders: { group: LocalGroup; dir: string; branch: string } | null;
  worktrees: LocalGroup | null;
  treeMerge: { group: LocalGroup; dir: string; branch: string } | null;
  treeGone: { group: LocalGroup; state: WorktreeState } | null;
  gitChanged?: number;
  run: { group: LocalGroup; from: { rel?: string; session?: string } } | null;
  toasts: (Toast & { age?: number })[];
  servers: { group: Group | null } | null;
  spaces: { move: LocalGroup | null } | null;
  transfers: Transfer[];
  uploaded: number;
  downloaded: number;
  menu: { x: number; y: number; items: MenuItem[] } | null;
  address: number;
  find: { at: number } | null;
  found: Found | null;
  roomForTwo: boolean;
}

export const ui: Ui = reactive<Ui>({
  ask: null,
  search: false,
  group: null,      // the group whose settings are open
  links: {},        // by group: whether it is connecting, and what stood in the way
  docLists: {},     // the same, for MongoDB
  lists: {},        // what is in each database that was opened, by group
  results: {},      // what SQL of your own gave, by the tab
  docFields: {},
  docEdits: {},     // the same, for documents
  docSaving: null,
  docMade: {},       // the indexes and rules of a collection, with what you typed
  docChange: null,   // what is about to be done to one
  writing: null,     // steps that write, while it is asked
  docJson: null,
  docViews: {},     // the same of a collection of MongoDB
  tables: {},       // what each table tab shows, by its id
  widths: {},       // how wide a tab's grid columns were dragged, by its id
  edits: {},        // rows that were changed and not saved, by the table's tab
  saving: null,     // while looking at the SQL that saves them
  structures: {},   // how a table is made, by its tab
  roles: {},        // who there is on the server, by group, once that was unfolded
  accounting: null, // while somebody is made, changed or dropped
  roleEdits: {},    // rights that were changed and not saved, by the tab
  granting: null,   // while looking at the SQL that saves them
  roleViews: {},    // what one of them may do, by its tab
  docPeople: {},    // the same three for MongoDB: who there is, by group and database,
  docWho: {},       // one of them with what was changed, by its tab,
  docWhoSaving: null,      // and while looking at the commands
  compares: {},     // what comparing two schemas found, by its tab
  rowCompares: {},  // and comparing the rows of two tables
  rowLists: {},     // or of all tables
  rowApplying: null,       // while making the rows of one like the other
  copying: null,    // while copying tables to another place
  exporting: null,  // while writing tables to files
  importing: null,  // while reading a file into a table
  docCopying: null, // and collections
  docExport: null,  // the same two for the documents of a collection
  docImport: null,
  native: null,     // while backing up or putting back a database
  scripting: null,  // while running a .sql file
  matching: null,   // while making one schema like another
  docMatching: null, docComparing: null,      // the same two for collections
  comparing: null,  // while choosing what to compare with
  shaping: null,    // while a column or an index is changed
  making: null,
  pick: null,       // while choosing which databases a group shows
  pickSchemas: null,   // and which schemas of one
  allow: null,      // while asking whether agents may write SQL in a group
  newGroup: null,   // while making one; `parent` is what it was asked for in
  settings: false,
  settingsAt: "appearance",
  devices: false,
  files: [],        // the file tabs on the right, in strip order
  file: null,       // which of them is on screen
  branches: null,   // while choosing a branch
  worktree: null,   // while an agent is given a folder of its own
  treeMaking: null, // the name of one that takes a moment to make
  treeFolders: null,       // while folders are brought into one
  worktrees: null,  // while the list of those is open
  treeMerge: null,  // while what an agent changed in one is shown
  treeGone: null,   // while asked about one that has work in it
  run: null,        // while choosing what to run
  toasts: [],       // newest first, one per tab
  servers: null,    // while the list of servers is open
  spaces: null,     // while the list of workspaces is; `move` is a group to put in one
  transfers: [],    // files moving to or from a server, newest last
  uploaded: 0,      // when one last landed, so an explorer can read again
  downloaded: 0,    // the same, for the pane showing this computer's files
  menu: null,
  address: 0,       // counts up to ask the explorer on screen for its address bar
  find: null,       // while the find bar is open; `at` reopens it on a repeat
  found: null,      // for the tab on screen, from xterm's search
  roomForTwo: true, // the window is wide enough for two sides
});

// Null when it was closed without an answer.
export function ask(title: string, value = "", options: string[] = []): Promise<string | null> {
  return new Promise(resolve => { ui.ask = { title, value, options, resolve }; });
}

// ---- derived -----------------------------------------------------------
export const allTabs = computed(() => state.groups.flatMap(g => g.tabs));

// Replaces the hand-maintained byKey Map: it cannot drift out of step with
// the tabs, because it is derived from them.
export const byKey = computed(() => {
  const m = new Map<string, Tab>();
  for (const t of allTabs.value) {
    m.set(keyOf(t), t);
    // Its terminal has a session too, though it is no tab.
    if ((t.kind === "query" || t.kind === "docs") && t.agent) m.set(keyOf(t.agent), t.agent);
  }
  return m;
});

export const groupOf = (t: Tab): Group | undefined => state.groups.find(g => g.tabs.includes(t));
// "Shop / Backend", for where the sidebar is not there to show it.
export const fullName = (g: Group | null | undefined): string => pathOf(state.groups, g);
// The groups of the workspace on screen, or of another one.
export const groupsHere = (id = state.space): LocalGroup[] => inSpace(state.groups, id);
// "Work \u00b7 Shop / Backend", for where it may be in another workspace.
export const placeName = (g: Group | null | undefined): string => {
  const s = g && g.device === undefined && g.space !== state.space && state.spaces.find(x => x.id === g.space);
  return s ? `${s.name} \u00b7 ${fullName(g)}` : fullName(g);
};
export const deviceName = (pin: string): string =>
  state.net?.devices?.find(d => d.pin === pin)?.name || String(pin).slice(0, 8);

// Colours are positional, so they stay stable as long as the order does.
// A colour you picked wins. Without one the colour is positional, which keeps
// a new group distinct from its neighbours but does shift if groups reorder.
export const colorOf = (g: Group | null | undefined): string => {
  if (!g) return COLORS[0];
  if (g.device === undefined && g.color) return g.color;
  const i = g.device === undefined ? groupsHere(g.space).indexOf(g) : state.groups.indexOf(g);
  return COLORS[(i < 0 ? 0 : i) % COLORS.length];
};
