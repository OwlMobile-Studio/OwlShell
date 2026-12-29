# Reopening your workspace

Start OwlShell and find the tabs you left, in their groups, in their order,
each in the folder it was in.

**Status: built.** `app/renderer/src/features/groups/workspace.ts` decides what is kept,
`shared/store/saving.ts` writes it, `features/groups/store/reopen.ts` opens the tabs again, and
`SleepPane.vue` is what a tab that has not been started yet shows.

---

## 1. What comes back, and what starts

**A tab is the thing you arranged. The process in it is not.** So every tab
comes back, and nothing it printed does.

| Was | Comes back as | Starts on its own? |
|---|---|---|
| A shell | A shell, in the same folder, with the name you gave it | **Yes** — opening a shell runs nothing of yours |
| An explorer | The same folder of the same group | **Yes** — it reads, and only when you look at it |
| An agent | The tab, named as it was, with the agent's mark. Claude Code and Codex can [go on with their conversation](resume.md) | **No** — one click |
| A project command | The tab, with the command it ran | **No** — one click |
| A server | The tab, with the address | **No** — one click |

A tab that has not been started shows what it would be and a button. Until
that button is pressed it owns no shell, writes to none, and is in every other
respect a bookmark.

**Why those three wait.** Starting an agent costs money and begins a
conversation. Running a project command does whatever that command does —
`npm run deploy` is a project command. Connecting to a server reaches the
network and may ask for a password. None of that is a terminal's decision to
make because of how it was closed yesterday. Opening a shell is.

**Settings → Terminal → Reopen tabs when OwlShell starts**, on by default.
Turned off, OwlShell starts with one shell as it always did, and your tabs are
still written down — turning it back on brings back the last ones you had.

**A group in a window of its own brings nothing back.** See
[A new window](#a-new-window).

## 2. What is written down

Per group: its name, folder, colour and sandbox, as before, and now its tabs
and which of them was on screen. Plus the [workspaces](#9-workspaces), and which
group was on screen in each.

For each tab, only what it would take to arrange it again: its kind, its name
if you gave it one, its folder, the command for an agent or a run, the id of a
server. It goes in `settings.json` beside everything else.

**Not the output.** Terminal output holds secrets — tokens echoed by a script,
a password typed in the clear, the contents of a file you printed — and it is
not written to disk, here or anywhere. Reopening gives you an empty shell in
the right place, not yesterday's screen. That remains
[out of scope](roadmap.md#deliberately-not-in-scope) and needs its own design.

**Not another machine's tabs.** A paired device's group is a view of what is
running over there; its own arrangement is its own. Nothing of it is kept here.

**Not a server's explorer.** It would have to connect to show a single name.

**A shell's last command, if you allow it.** Each open shell tab keeps the last
command entered in it and the folder it ran in, so that the reopened tab can
offer it: a bar above the terminal with the command, **Rerun** and a cross.
Nothing is typed until Rerun is pressed, and the bar goes once anything else is
run in the tab. An agent run this way begins a new conversation.

- A command can hold a secret, and this puts it in `settings.json`. One that
  begins with a space is not kept, as with the shell's own history, and
  **Settings → Terminal → Offer to rerun a reopened tab's last command** turns
  it off and removes what was kept.
- A command of several lines or a bare `cd` is not kept, and nothing older is
  offered in its place. A closed tab's card does not have it.
- It runs in the folder it ran in before. If that folder is gone it is refused.
- Local bash tabs only: the text comes from the marks in
  [commands.md](commands.md), and only bash gives it.

## 3. When it is written

Whenever the arrangement changes: a tab opened, closed, renamed, moved, woken,
a group added, removed, renamed or reordered.

Three things are written lazily, at most once every five seconds, because they
change constantly and are worth having rather than worth having exactly: the
folder a shell has `cd`'d into, its last command, and which tab you are looking
at.

While a workspace is being reopened nothing is written at all. Twelve tabs
opening one after another would otherwise write twelve half-built workspaces,
and a crash in the middle would save one of them.

`settings.json` is written in full beside itself and then put in place, so a
crash leaves the old one or the new one and never half of one. The version
before it is kept as `settings.json.bak`, and is read when `settings.json`
cannot be. With the rerun offer turned off the backup is of the same version,
so that no command stays behind in it. Removing `settings.json` starts afresh:
the backup is not read then. `app/safefile.ts` does all of this.

## 4. What a restored tab does not have

- **No scrollback.** See above.
- **No shell history of its own beyond the machine's.** `~/.bash_history` is
  the shell's, and it is shared as it always was.
- **No process.** A command that was running when you quit was killed when
  OwlShell closed, as it always has been, and it is not started again. A tab
  that was running `npm run dev` comes back asleep for exactly this reason: you
  decide whether it runs again.

## 5. When the world has changed since

| | What happens |
|---|---|
| A folder has been renamed or deleted | The shell opens in your home folder, as it already did. No dialog: one per tab would be its own problem |
| A server has been removed from the list | The tab still comes back; pressing Connect says the server is gone |
| An agent has been removed from Settings | Nothing changes: the tab holds the command, not a reference to the list |
| `settings.json` was edited by hand, or written by a later version | A tab of a kind this version does not know is skipped rather than guessed at |

## 6. Tabs you closed

A group with no tabs shows the last six closed in it as cards, newest first,
under **New tab**. Pressing one opens it again in the same place.

- A card starts what it describes, agents, commands and servers included.
  Pressing it is the click that section 1 asks for. Claude Code and
  Codex go on with [their conversation](resume.md) if that is still there, and the card says
  **Resume**. Start new is in its menu. Any other agent begins a new one.
- The same tab closed twice is one card. Agents count as the same when their
  command is, whatever animal they were named after, unless they have
  different conversations to go back to.
- They are kept in `settings.json` with the group, under the rule in section 2:
  what it takes to open the tab, never what it printed.
- A card that no longer fits is not shown: a server you removed, or a tab whose
  sandbox is not the one the group has now.
- Not on another machine's group, whose tabs are not ours to keep.

## 7. Groups you hide

Right-click a group and choose **Hide group**, or use the switch in its
settings. It moves under **Hidden** at the bottom of the list, where one click
unfolds it. **Show group** puts it back where it was.

- Hiding closes no shell. What is running in the group goes on running, its
  notifications still arrive, and the folded row shows its state.
- Hiding a Database group disconnects it, and so does hiding the group it is
  in. It asks first when rows are not saved or a query is still running.
- At launch a hidden group's tabs are **not** opened and none of its shells
  start. They open, as section 1 says, when you open the group, add a tab to
  it or move one into it. Unfolding **Hidden** or showing the group again does
  not open them.
- Until then what was saved of them is written back unchanged, so they last
  through any number of launches. Ctrl+K lists the group, there being no tabs.
- Quit while in a hidden group and the next launch starts in the visible one
  nearest to it. The last visible group cannot be hidden. If you delete it, no
  hidden group is opened in its place.
- With reopening turned off, a hidden group's tabs do not come back either.
- Not for another machine's group, which is not ours to keep.

`hidden: true` on the group in `settings.json` is all that is added.

## 8. Groups inside groups

A project with a frontend, a backend and a mobile app can be one group with
three in it. **New sub-group** in a group's menu makes one, or drop a group on
the middle of another. One level only.

- A sub-group is a group: its own tabs, folder, colour and sandbox. It starts
  with a copy of its parent's folder and sandbox, so that one made in a
  sandboxed project is sandboxed too. Changing the parent later does not
  change it.
- Folding a group is remembered. Its row then shows the state of what is
  inside, and the sub-group you are in keeps its row.
- Dropped on the edge of a row, a group is reordered. One that holds others
  moves with them and cannot go inside another.
- Hiding a group hides what is in it, and none of it opens at launch. Each
  opens its own tabs when you open it. A sub-group can also be hidden alone.
- Deleting a group closes its own tabs only. Its sub-groups move to the top
  level, still hidden if it was, and take its name along if theirs is taken.
- A name is used once within a group. Elsewhere, as in Ctrl+K, a sub-group is
  written "Shop / Backend".

In `settings.json` every group has an `id`, and a sub-group its `parent`. Main
finds a group's folder and sandbox by that id and never by the name, which two
groups may share. A group without one is given it when the settings are read.

## 9. Workspaces

A workspace is a set of groups shown together. Its name is at the top left,
where the menu to change it is. `app/renderer/src/features/groups/spaces.ts` calls them spaces,
since "workspace" was already the word for all of what is reopened.

- Going to another one closes nothing. You come back to the group and the tab
  you left. **Ctrl+Shift+1** to **9** go to them in order, and Ctrl+K finds tabs
  in all of them.
- **All workspaces** in that menu, or Ctrl+Shift+A, lists every one: find one by
  name, go to it, add, rename or delete one, or drag them into another order.
  With more than nine the menu itself has only the ones you used last.
- At launch only the one you were in opens its tabs. A group in another opens
  its own when you open the group, just as a hidden one does (section 7).
- A dot beside the name says that something in another workspace has finished,
  failed or is asking.
- **Move to workspace** in a group's menu takes what is in the group along and
  closes nothing. A sub-group moved this way becomes a top-level group.
- A group's name is used once within a workspace. Seen from another one it is
  written "Work · Shop / Backend".
- Another machine's groups are shown in every workspace.

Deleting a workspace deletes its groups, so it is refused while anything runs
in them: a program, a connected server, or a sandboxed tab, whose inside cannot
be seen. Hidden groups count. What is in the way is named, and there is no way
to delete it anyway. Shells at their prompt are closed, after asking. The last
workspace cannot be deleted.

In `settings.json`: `workspaces`, each with an `id`, a `name`, the `group`
last on screen in it, the one `beside` it (section 10) and when it was last `used`, `activeWorkspace`, and on every group its `workspace`.
Settings from before there were any become one workspace called Main. A group
whose workspace is missing goes in the first.

## 10. Two groups side by side

Right-click a group and choose **Open on the side**, Ctrl+click it, or use the
button at the right end of the tabs. The window is then two groups, each with
its own tabs. `features/groups/store/sides.ts` is what is on screen, `features/groups/store/split.ts` is what
changes it, and `mockup/split.html` is the design.

- The side with the coloured line has the focus. Typing, shortcuts and a click
  on a group in the list go there. A click in the other side moves the focus,
  and so does **Ctrl+Shift+Left** or **Right**.
- Opening a third group on the side puts it where the focus is not.
- Drag the line between them, or double-click it for equal halves. A side is
  never under 320 pixels. Without the room for two, the one with the focus is
  shown, and both come back when there is.
- The button at the left of a Database group's bar hides its list of tables, to
  leave the width to the rows. The group keeps that.
- The cross of a side closes that side and nothing in it. **Ctrl+Shift+D**
  closes the one without the focus, or asks what to open when there is one.
- A tab can be dragged from one strip to the other, as onto a group in the list.
- A tab on either side counts as looked at, so it does not notify you.
- A workspace keeps its own two sides, as `beside`: the other group, whether
  that one is on the left, and the left one's share of the width. Another
  machine's group is not written down, so a split with one ends with the
  workspace being left, or a restart.
- A group is on one side at most, a terminal being in one place at a time.

In the code the side with the focus is `state.current` and `state.currentGroup`,
as when there is one, so what acts on "the tab on screen" knows nothing of this.
`state.split` is the other one, and moving the focus is the two trading places.

## 11. Still to check

- Windows.
- A workspace with many tabs: twelve shells open in a row, and whether that is
  slow enough to notice.
- Whether a sleeping tab should offer to be turned into a plain shell in the
  same folder, rather than only the thing it was.

## A new window

**Open in new window**, in a group's menu, is for work that is over when you
close it. The window shows that group and no other, and starts fresh: a new
shell, or a new connection to the database. What you have open stays where it is.

**It is a second OwlShell**, a process of its own (`app/ownwindow.ts`). So the
tabs, shells and connections of the two cannot be mixed up, and one that stops
does not take the other with it. Closing the main window leaves it open.

**Only the main window writes.** Each process has all settings in memory and
writes the whole file, so two that write would undo each other. The new one reads
`settings.json`, the saved passwords and nothing else, and what is changed in it
is only remembered until it closes. `freeze()` in `store.ts` and `own` in
`secrets.ts` see to it, and `mainOnly()` refuses what makes no sense there:
editing groups, connections, servers and the PIN.

| | In a new window |
|---|---|
| Tabs, and the SQL in them | Gone when it closes. It asks first if there is SQL that is in no file |
| A password, or a certificate you trust | For as long as it is open |
| Devices | Not there: two with one identity would fight over the relay |
| Chromium's files, and what an agent is told | In `windows/<process>`, removed the next time one starts |

**The PIN** is asked for in each window. Locking one locks them all, by the time
of the file `lock-now`, but each has its own time without use. Wrong tries are
counted together: they are the one thing that a new window writes to `lock.json`.
