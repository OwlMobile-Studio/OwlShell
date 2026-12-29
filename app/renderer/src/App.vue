<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import Sidebar from "./features/groups/Sidebar.vue";
import GroupSide from "./features/groups/GroupSide.vue";
import SplitLine from "./features/groups/SplitLine.vue";
import ScratchPane from "./features/terminal/ScratchPane.vue";
import ServersDialog from "./features/servers/ServersDialog.vue";
import SpacesDialog from "./features/groups/SpacesDialog.vue";
import ToastStack from "./shared/ToastStack.vue";
import AskDialog from "./shared/AskDialog.vue";
import SearchDialog from "./features/groups/SearchDialog.vue";
import GroupDialog from "./features/groups/GroupDialog.vue";
import CompareDialog from "./features/sql/CompareDialog.vue";
import CopyDialog from "./features/sql/CopyDialog.vue";
import ExportDialog from "./features/sql/ExportDialog.vue";
import ImportDialog from "./features/sql/ImportDialog.vue";
import ScriptDialog from "./features/sql/ScriptDialog.vue";
import RowApplyDialog from "./features/sql/RowApplyDialog.vue";
import MatchDialog from "./features/sql/MatchDialog.vue";
import NewDatabase from "./features/sql/NewDatabase.vue";
import PickDatabases from "./features/database/PickDatabases.vue";
import PickSchemas from "./features/sql/PickSchemas.vue";
import SaveRights from "./features/sql/SaveRights.vue";
import DocJson from "./features/mongodb/DocJson.vue";
import DocChange from "./features/mongodb/DocChange.vue";
import WriteSteps from "./features/mongodb/WriteSteps.vue";
import SaveDocs from "./features/mongodb/SaveDocs.vue";
import SaveDocWho from "./features/mongodb/SaveDocWho.vue";
import SaveRows from "./features/sql/SaveRows.vue";
import ShapeDialog from "./features/sql/ShapeDialog.vue";
import AccountDialog from "./features/sql/AccountDialog.vue";
import DocExport from "./features/mongodb/DocExport.vue";
import DocCompareWith from "./features/mongodb/DocCompareWith.vue";
import DocMatch from "./features/mongodb/DocMatch.vue";
import DocCopy from "./features/mongodb/DocCopy.vue";
import DocImport from "./features/mongodb/DocImport.vue";
import BackupDialog from "./features/database/BackupDialog.vue";
import AllowAgents from "./features/database/AllowAgents.vue";
import NewGroupDialog from "./features/groups/NewGroupDialog.vue";
import SettingsDialog from "./features/settings/SettingsDialog.vue";
import DevicesDialog from "./features/servers/DevicesDialog.vue";
import ContextMenu from "./shared/ContextMenu.vue";
import FilePanel from "./features/files/FilePanel.vue";
import GitDialog from "./features/git/GitDialog.vue";
import HistoryDialog from "./features/git/HistoryDialog.vue";
import BranchDialog from "./features/git/BranchDialog.vue";
import WorktreeDialog from "./features/worktrees/WorktreeDialog.vue";
import WorktreeFolders from "./features/worktrees/WorktreeFolders.vue";
import WorktreeList from "./features/worktrees/WorktreeList.vue";
import MergeWorktree from "./features/worktrees/MergeWorktree.vue";
import DeleteWorktree from "./features/worktrees/DeleteWorktree.vue";
import RunDialog from "./features/terminal/RunDialog.vue";
import LockScreen from "./features/settings/LockScreen.vue";
import * as Terminals from "./features/terminal/terminals.ts";
import { state, ui, pad, setPanesHost, sides } from "./store.ts";
import { fitsTwo } from "./features/groups/spaces.ts";
import { shortcut } from "./features/groups/shortcuts.ts";
import { keyOf } from "./shared/util.ts";

const app = document.getElementById("app")!;          // where main.ts puts this
const attic = ref<HTMLElement | null>(null);           // where terminals are that no side shows
app.classList.toggle("own", !!state.own);
const main = ref<HTMLElement | null>(null);

// The file editor is a real textarea outside any dialog, so the shortcuts
// would fire into it as you type. Named exactly: xterm's own input is a
// hidden textarea too, and it must keep every shortcut it has.
const inEditor = (e: Event) => e.target instanceof HTMLTextAreaElement && e.target.classList.contains("edit");
// The same for the find field, named by its bar rather than by being an input:
// xterm's own input is one too, and it must keep every shortcut it has.
const inFind = (e: Event) => e.target instanceof Element && !!e.target.closest(".findbar");

function onKey(e: KeyboardEvent) {
  if (document.querySelector("dialog[open]") || ui.menu || inEditor(e) || inFind(e)) return;
  const run = shortcut(e);
  if (!run) return;
  e.preventDefault();
  e.stopPropagation();             // or the terminal sends it to the shell as well
  run();
}

let rt: ReturnType<typeof setTimeout> | undefined;
const onResize = () => { clearTimeout(rt); rt = setTimeout(() => Terminals.refit(), 60); };

// The grid lives on the mount point, which is outside this component, so the
// collapsed state is written there rather than onto a wrapper of our own.
let st: ReturnType<typeof setTimeout> | undefined;
watch([() => state.prefs.sidebar, () => !!ui.files.length], ([on, file]) => {
  app.classList.toggle("sideoff", !on);
  app.classList.toggle("fileon", file);
  // With motion turned off there is no transition to end, so the terminal
  // would keep the old width. Refitting twice costs nothing: the fit addon
  // only resizes when the measured size has actually changed.
  clearTimeout(st);
  st = setTimeout(() => Terminals.refit(), 240);
}, { immediate: true });

// The pane only has its new width once the slide is over; refitting earlier
// would tell the shell a size it is about to lose. A transition on anything
// else must not trigger this, hence the property check.
const onSlide = (e: TransitionEvent) => {
  if (e.propertyName === "margin-left" || e.propertyName === "margin-right") Terminals.refit();
};

// Dragging the panel's edge resizes the terminal continuously, which is the
// only way the drag can show you what you are choosing.
watch(() => state.prefs.fileWidth, () => { if (ui.files.length) Terminals.refit(); }, { flush: "post" });

// The find bar takes a line from the terminal, which only knows its size once
// the bar is really there or gone.
watch(() => !!ui.find, () => Terminals.refit(), { flush: "post" });

// Each side is as wide as the other leaves it.
watch([() => sides.value.length, () => state.split?.at], () => Terminals.refit(), { flush: "post" });
const width = new ResizeObserver(([e]) => { ui.roomForTwo = fitsTwo(e.contentRect.width); });

// Closing any dialog hands focus back to the shell. Only once it has really
// closed: until then nothing behind it can take focus, and on closing the
// browser gives it to the button that opened it.
const openNow = () => [ui.ask, ui.search, ui.group, ui.settings, ui.devices, ui.menu, ui.run, ui.servers];
watch(openNow, () => setTimeout(() => {
  if (!openNow().some(Boolean) && state.current) Terminals.show(keyOf(state.current));
}));

// The same after the lock screen, unless a dialog was open under it.
watch(() => state.lock.locked, on => setTimeout(() => {
  if (!on && !openNow().some(Boolean) && state.current) Terminals.show(keyOf(state.current));
}));

onMounted(() => {
  if (attic.value) setPanesHost(attic.value);
  if (main.value) width.observe(main.value);
  addEventListener("keydown", onKey, true);
  addEventListener("resize", onResize);
  app.addEventListener("transitionend", onSlide);
});
onBeforeUnmount(() => {
  width.disconnect();
  removeEventListener("keydown", onKey, true);
  removeEventListener("resize", onResize);
  app.removeEventListener("transitionend", onSlide);
});
</script>

<template>
  <Sidebar v-if="!state.own" />

  <!-- Keyed by its place in the page, so that a side stays where it is, and its
       terminal with it, when the focus moves or the other one goes. -->
  <div class="desk">
  <main ref="main" :class="{ two: sides.length > 1 }" :style="{ '--share': state.split?.at ?? 0.5 }">
    <template v-for="(s, i) in sides" :key="s.slot">
      <GroupSide :side="s" :first="i === 0" :last="i === sides.length - 1" />
    </template>
    <SplitLine v-if="sides.length > 1" />
  </main>
  <ScratchPane v-if="pad.open" />
  </div>
  <div ref="attic" hidden />

  <FilePanel />

  <AskDialog />
  <SearchDialog />
  <GroupDialog />
  <NewGroupDialog />
  <AllowAgents />
  <SaveRows />
  <SaveDocs />
  <SaveDocWho />
  <WriteSteps />
  <DocChange />
  <DocJson />
  <SaveRights />
  <AccountDialog />
  <BackupDialog />
  <DocExport />
  <DocCompareWith />
  <DocMatch />
  <DocCopy />
  <DocImport />
  <ShapeDialog />
  <PickDatabases />
  <PickSchemas />
  <NewDatabase />
  <CompareDialog />
  <MatchDialog />
  <RowApplyDialog />
  <CopyDialog />
  <ExportDialog />
  <ImportDialog />
  <ScriptDialog />
  <SettingsDialog />
  <DevicesDialog />
  <GitDialog />
  <HistoryDialog />
  <BranchDialog />
  <WorktreeDialog />
  <WorktreeFolders />
  <WorktreeList />
  <MergeWorktree />
  <DeleteWorktree />
  <RunDialog />
  <ServersDialog />
  <SpacesDialog />
  <ToastStack />
  <ContextMenu />
  <LockScreen />
</template>
