# Notifications

Tell you when an agent such as Claude Code or Codex has finished, while you are
looking at something else.

**Status: built.** What is still unproven is listed in [section 6](#6-still-to-check).

---

## 1. What it does

- A desktop notification when an agent finishes its turn in a tab you are not
  looking at, titled with the group and the tab: **"Group1.Claude.Rabbit 🐰:
  Task complete!"**. With several agents at work that is what tells them apart,
  so a new agent tab gets a random animal that no other open tab has;
  rename a group or a tab to say what it is for. The agent is named below,
  unless the tab is already called after it.
- **With OwlShell in front, only a toast** in the window, top right under the
  tab strip. Otherwise the desktop notification, and the toast is there as well
  when you come back. "In front" means the main window has the focus.
- The toast goes after 6 seconds, counted only while the window is in front and
  the mouse is not on it, or once you open its tab. Clicking it does that. At
  most four are shown, one per tab.
- **Clicking the notification** brings OwlShell forward, on that tab.
- **Nothing is shown for the tab you are looking at**, with the window in front.
- **The tab keeps a green circle** until you press a key in it, in case you
  missed the notification. See [the tab circles](#the-tab-circles).
- **Settings → Agents → Notify when an agent finishes**, on by default.

Only finishing notifies. Waiting for a permission or an answer shows on the
tab as an amber circle, without a notification.

## 2. How it works

**Decision: listen for OSC 7501, the Program Status Protocol**
([spec](https://www.superlogical.com/rex/docs/build/program-status)). Claude
Code and Codex already send it to report whether they are working, waiting on
you or done, so nothing has to be set up in either.

```
agent prints  ESC ] 7501 ; state=working:app=claude-code BEL
          ... ESC ] 7501 ; state=done:app=claude-code BEL
   →  xterm.js finds it in the tab's output (renderer/src/features/terminal/status.ts)
   →  renderer: working became done or idle; is this tab on screen?
   →  main (app/notify.ts): shorten, limit, show; a click selects the tab
   →  renderer (ToastStack.vue): the same text as a toast
```

Claude Code first asks `ESC ] 7501 ; ? ST` and reports nothing until the
terminal answers with the same sequence. OwlShell answers. Codex reports
without asking.

"Finished" is `working` followed by `done` or `idle`, since which of the two an
agent sends at the end of a turn is its own choice.

| Rejected | Why |
|---|---|
| Claude Code hooks printing OSC 777 | Setup on every device, and only Claude Code. The agents already say this |
| Codex's OSC 9 notifications | The same: a setting to change, when OSC 7501 needs none |
| A local server or socket the hooks call | One more thing listening, and it cannot reach out of a container or from another PC |
| Guessing from silence in the output | An agent that is thinking is silent too |
| "Command ended", from the shell's marks | An agent runs for hours as one command and never ends |

Since the code travels in the output, remote and sandboxed tabs get it with
nothing extra.

### The tab circles

The same reports colour a circle on the tab, on the agent's mark: blue while
working, amber while waiting on you, green when done, red on an error, grey when
idle. A report names the agent (`app=claude-code`), so a tab where you typed
`claude` yourself gets the mark too.

## 3. Rules

- **Reports are untrusted.** Printing a file can produce one. Only short values
  from a fixed alphabet are kept, a report over 4096 bytes is dropped, and at
  most 64 task records are kept per tab.
- **What the agent said is never shown.** A report may carry a message; it is
  not read. It may hold secrets, and a desktop shows notifications on its lock
  screen. Besides the group and tab, the notification says only "Task complete!".
- **Notification text is plain**, one line, at most 100 characters, without
  control characters or markup. A tab's name can be set by its program.
- **Limited:** one per tab every 5 seconds. The latest replaces the one before.
- **A notification does nothing but select a tab.** No links, no buttons.
- **Old output is not news.** Attaching to a remote session replays what it
  printed before, so a remote tab notifies nothing for its first 3 seconds.
- **Back at the prompt**, working and waiting are dropped. A result stays until
  a key is pressed in the tab.
- **While OwlShell is [locked](app-lock.md)** the desktop is told only that a
  task is complete. The tab's name waits behind the lock.

## 4. Setting up the agents

Nothing to set up. Claude Code reports from 2.1.295 on. Codex reports in its
recent releases. OpenCode reports from version 2 on (`@opencode/cli`); version 1
(`opencode-ai`) does not, and is not supported.

**OpenCode ends a failed turn as idle**, so that says "Task complete" too. Its
experiment "Terminal result badges" makes it report errors.

**Gemini CLI** does not send OSC 7501 yet, so it gets no circle and no
notification. When it does, it will work with no change here.

## 5. Done

- Claude Code, Codex and OpenCode 2 report; finishing notifies from a tab you are not
  looking at.
- A flood of reports from one tab shows one notification.
- Tested with the real Claude Code answering its probe, and with `printf` for
  each state. Checked that the desktop received "Task complete".

## 6. Still to check

- That clicking brings the window forward on GNOME under Wayland, which may only
  let the app ask for attention.
- That a reattached remote session's replay stays quiet, which needs two
  machines.
- Windows: the app identity is set, but no notification has been seen there.
