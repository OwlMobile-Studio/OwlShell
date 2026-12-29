// A whole database into a file and back, with the programs that come with it.
import { reactive } from "vue";
import { plain, ui } from "../../../shared/store/state.ts";
import { databaseOf, sqlOf } from "./databases.ts";
import { JOB as EXPORT } from "../../sql/store/export.ts";
import { unsavedIn } from "../../sql/store/edits.ts";
import { SCRIPT, readScript } from "../../sql/store/script.ts";
import { loadDatabase, reload } from "../../sql/store/tables.ts";
import { loadCollections } from "../../mongodb/store/collections.ts";
import { countDocEdits } from "../../mongodb/store/docedits.ts";
import { reloadDocs } from "../../mongodb/store/docs.ts";
import type { BackupWish, NativePlan, RestoreWish } from "../../../../../types/db.ts";
import type { DocTab, LocalGroup, TableTab } from "../../../../../types/state.ts";

export interface NativeJob {
  kind: "backup" | "restore";
  group: LocalGroup;
  database: string;
  file: string;                     // that is put back
  plan: NativePlan | null;
  planning: boolean;
  busy: { stopping: boolean } | null;
  lines: string[];
  done: { path: string; bytes: number } | null;
  bad: { error: string; detail?: string } | null;
}
const JOB = "native", KEPT = 400;
let choosing = false, turn = 0;
const start = (kind: NativeJob["kind"], group: LocalGroup, database: string, file = "") => { ui.native = reactive({ kind, group, database, file, plan: null, planning: true, busy: null, lines: [], done: null, bad: null }); };
export function openBackup(group: LocalGroup, database: string): void { if (!ui.native && databaseOf(group)?.link?.open) start("backup", group, database); }
export async function openRestore(group: LocalGroup, database: string): Promise<void> {
  if (ui.native || ui.scripting || choosing || !databaseOf(group)?.link?.open) return;
  choosing = true;
  const r = await window.owl.databases.openRestore(JOB, SCRIPT).finally(() => { choosing = false; });
  if ("locked" in r) return;
  if (r.error !== undefined) { alert(`The file could not be opened.\n\n${r.error}`); return; }
  if (r.canceled) return;
  if (!r.archive && !sqlOf(group)) { alert(`${r.file} is not a backup of MongoDB. Those are made by mongodump, as one file: an archive.`); return; }
  if (r.archive) start("restore", group, database, r.file); else readScript(group, database, r);
}
export async function planNative(wish: Omit<BackupWish, "from"> & Omit<RestoreWish, "to">): Promise<void> {
  const x = ui.native, mine = ++turn;
  if (!x || x.busy || x.done) return;
  Object.assign(x, { planning: true, bad: null });
  const at = { group: x.group.id, database: x.database }, r = await (x.kind === "backup" ? window.owl.databases.backupPlan(JOB, plain({ from: at, format: wish.format, what: wish.what, gzip: wish.gzip, drop: wish.drop, owners: wish.owners, privileges: wish.privileges })) : window.owl.databases.restorePlan(JOB, plain({ to: at, replace: wish.replace, owners: wish.owners, privileges: wish.privileges, ...(wish.source === undefined ? {} : { source: wish.source }) })));
  if (ui.native !== x || mine !== turn) return;
  x.planning = false;
  if ("locked" in r) return;
  if (r.error !== undefined) { x.bad = r; x.plan = null; } else x.plan = r;
}
export async function runNative(): Promise<void> {
  const x = ui.native;
  if (!x?.plan || x.plan.no || x.planning || x.busy || x.done) return;
  const tabs = x.kind === "restore" ? x.group.tabs.filter((t): t is TableTab => t.kind === "table" && t.database === x.database) : [];
  const docs = x.kind === "restore" ? x.group.tabs.filter((t): t is DocTab => t.kind === "docs" && t.database === x.database) : [], mongo = !sqlOf(x.group);
  if (docs.some(t => countDocEdits(t.id))) { x.bad = { error: "You have changed documents in this database and not saved them. Save or revert those first." }; return; }
  if (unsavedIn(tabs)) { x.bad = { error: "You have changed rows in this database and not saved them. Save or revert those first." }; return; }
  Object.assign(x, { bad: null, lines: [], busy: { stopping: false } });
  const r = await (x.kind === "backup" ? window.owl.databases.backup(JOB, x.plan.id) : window.owl.databases.restore(JOB, x.plan.id));
  x.busy = null;
  if ("locked" in r) { x.bad = { error: "OwlShell was locked, which ended it." }; x.plan = null; return; }
  if (r.error !== undefined) { x.bad = r; return; }
  if ("canceled" in r) return;
  if ("failed" in r && mongo && x.kind === "restore" && databaseOf(x.group)?.link?.open) { loadCollections(x.group, x.database); for (const t of docs) reloadDocs(x.group, t); }
  if ("failed" in r) { x.bad = { ...r.failed, error: `${/[.!?]$/.test(r.failed.error) ? r.failed.error : `${r.failed.error}.`} ${x.kind === "backup" ? "No file was made." : mongo ? "What was put back before that stays." : "The database is as it was."}` }; return; }
  x.done = r.done;
  if (x.kind === "backup" || !databaseOf(x.group)?.link?.open) return;
  if (mongo) { loadCollections(x.group, x.database); for (const t of docs) reloadDocs(x.group, t); return; }
  loadDatabase(x.group, x.database);
  for (const t of tabs) reload(x.group, t);
}
export function nativeCame(job: string, lines: string[]): void {
  const x = ui.native, to = job === JOB ? x?.busy && x.lines : job === EXPORT ? ui.exporting?.busy?.lines : null;
  if (to) { to.push(...lines); to.splice(0, Math.max(0, to.length - KEPT)); }
}
export function stopNative(): void { const b = ui.native?.busy; if (b) { b.stopping = true; window.owl.databases.stopNative(JOB); } }
export function closeNative(): void { if (ui.native && !ui.native.busy) { ui.native = null; window.owl.databases.stopNative(JOB); } }
export async function findProgram(): Promise<boolean> {
  const r = await window.owl.databases.findProgram();
  if ("locked" in r) return false;
  if (r.error !== undefined) { alert(r.error); return false; }
  return r.found;
}
