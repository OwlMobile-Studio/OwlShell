// Settings on disk. Small, synchronous, and forgiving of a corrupt file —
// losing settings must never stop the terminal from opening.
import { app } from "electron";
import path from "node:path";
import { withIds } from "./groups.ts";
import { DEFAULT_LIMITS } from "./limits.ts";
import { SafeFile } from "./safefile.ts";
import type { Settings, SettingsRead } from "./types/settings.ts";

export const DEFAULTS: Settings = {
  window: { width: 1100, height: 720 },
  fontSize: 14,

  // Appearance. "system" follows the desktop and changes with it.
  theme: "system",
  accent: "#f2a93b",
  cursorBlink: true,
  showHidden: false,
  diffSplit: true,
  scrollback: 10000,
  recentRuns: [],
  worktrees: {},
  // Agents the + menu offers: [{ name, command, kind }]. null until detected
  // once; an emptied list stays empty.
  agents: null,
  // SSH servers. See servers.ts, which is the only thing that writes them.
  servers: [],
  // The connections of Database groups, by the group's id. See databases.ts,
  // which is the only thing that writes them.
  databases: [],
  // A desktop notification when an agent in another tab finishes.
  notify: true,
  // How much of this computer the local tabs may use. See limits.ts.
  limits: DEFAULT_LIMITS,
  // The bars that show how much of each agent account's limits is used.
  usage: true,
  // Whether the group sidebar is shown. Collapsing it is a view preference,
  // so it survives a restart like the other appearance settings.
  sidebar: true,
  // How wide the right-hand file view is. Whether it is open is not stored:
  // it opens on the file you click, and there is no file on a fresh start.
  fileWidth: 420,
  // The explorer as a tree of folders opened in place, rather than one folder
  // at a time. Which folders are open belongs to a tab, not to the settings.
  fileTree: false,
  // A Markdown file rendered in the file view, rather than as its source.
  mdPreview: true,
  // How many rows of a database's table are on one page.
  docGrid: false,
  tableRows: 500,
  // Whether the SQL behind a table's rows is shown above them.
  sqlPane: true,
  // How wide the list of a Database group and the agent beside a query are, and
  // how high the agent is where it goes below. 0 until dragged.
  dbListWidth: 0,
  agentWidth: 0,
  agentHeight: 0,
  // How wide this computer's files are when shown beside a server's.
  besideWidth: 0,
  // How high the scratchpad under a terminal is, 0 until dragged. Its text is
  // never written down.
  scratchHeight: 0,
  // Groups, and the tabs each one had: enough of a tab to open it again, never
  // what it printed. A shell and an explorer come back by themselves; an agent,
  // a command and a server come back asleep, since starting one is the user's
  // to ask for. Each also keeps the last few tabs closed in it, described the
  // same way. See docs/workspace.md.
  groups: [{ id: "", name: "General" }],
  // Workspaces, each a set of those groups: [{ id, name, group, used }], `group`
  // being the one last on screen in it. Empty until the window has read the groups
  // and put them all in the first. A group names its own in `workspace`.
  workspaces: [],
  activeWorkspace: null,
  // Which group was on screen, by position in that list. Only read from a file
  // that is older than workspaces.
  activeGroup: 0,
  // Whether to bring the tabs back at all.
  reopen: true,
  // Whether a shell's last command is kept with its tab, to offer it again.
  rerun: true,

  // Remote control. Both default to the closed position: a fresh install talks
  // to nothing until the user says otherwise.
  //
  // localOnly is the master switch and covers BOTH directions, because it stops
  // the relay connection existing at all. allowIncoming only governs whether a
  // trusted device may open a shell here; it cannot re-enable anything while
  // localOnly is set.
  localOnly: true,
  allowIncoming: false,
  // Where the relay lives. Empty until you have one, which is why nothing
  // dials out on a fresh install.
  relay: { host: "", port: 8443 },
};

let cache: SettingsRead | null = null;
let disk: SafeFile | null = null;
const file = (): SafeFile => (disk ||= new SafeFile(path.join(app.getPath("userData"), "settings.json")));

export function load(): SettingsRead {
  if (cache) return cache;
  const saved = file().read();
  cache = { ...DEFAULTS, ...saved };
  if (!saved) {
    cache.groups = withIds(cache.groups);
    return cache;
  }
  // Here and not in the window: a group is looked up by its id, so it has to
  // have one on disk before the first of its tabs is opened again.
  const groups = withIds(cache.groups);
  if (groups !== cache.groups) save({ groups });
  return cache;
}

// In a group's own window: what is saved there is only remembered. See ownwindow.ts.
let frozen = false;
export const freeze = (): void => { frozen = true; };

export function save(patch: Partial<SettingsRead>): SettingsRead {
  cache = { ...load(), ...patch };
  if (frozen) return cache;
  try {
    // With rerun off, no command may be left behind in the backup either.
    file().write(cache, cache.rerun === false);
  } catch (e) {
    console.error("could not save settings:", e instanceof Error ? e.message : e);
  }
  return cache;
}
