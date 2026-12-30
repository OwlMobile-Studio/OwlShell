# Agents that work for another

Claude in one tab can give work to Codex, OpenCode or another Claude, in tabs of their own,
and is told when each has finished. You do not have to carry messages between them.

**Status: built**, on Linux, with Claude Code 2.1.358, Codex 0.180.0 and OpenCode 2.6.7. Tried with the
real app: one Claude and two Codex at once in one folder.

## 1. How it is used

1. Turn on **Claude can use other agents here** in the settings of a group. It is off at
   first, and holds for Claude tabs opened from then on.
2. Ask Claude in your own words: "write the briefs, and have Codex draw them, two at a
   time". It opens the tabs that it needs.
3. To use a tab that is open already, right-click it and choose **Let Claude use this
   tab…**.

A tab that works for another has a ↳ before it and stands beside it. The bar under the
strip says who it works for, with **Pause** and **Unlink**. In Claude's own tab the bar
lists its helpers, what each is doing and how many messages wait, with **Stop all**.

## 2. What Claude gets

An MCP server called `owl-tabs`, added to the command as Claude is started. None of its
own settings change.

| Tool | What it does |
|---|---|
| `tabs` | Its helpers and what each is doing, and which agents it can open |
| `open` | Opens an agent of your list, in the folder that Claude works in |
| `send` | Puts a message in the queue of one helper, and returns at once |
| `read` | What a helper is doing, and its last reply in full |

It never waits. A reply comes as a new message, once Claude's own turn is over. Several
that came in the meantime come together.

## 3. How a message gets there

- **It is pasted and sent as you would do it**, so the tab shows all that was said.
- **Only to an agent that has said it is free** (OSC 7501, as in
  [notifications.md](notifications.md)). Codex says "blocked" while it asks whether to trust
  a folder, so nothing answers that question for you.
- **Not over your typing.** While something is half typed there the message waits, and the
  bar says so. What is typed is guessed from the keys. Enter or Ctrl+C clears it.
- **Every message has a tag.** The reply is taken from the conversation file with that tag
  in it, so several agents in one folder are never mixed up. This is the one place where
  OwlShell reads what was said, and only after the tag. It is not kept after the tabs close.
- **OpenCode 2 keeps its conversations in one SQLite file**, which is opened to read only. A
  turn that failed reports as if it were done, so how it ended is read there too.

## 4. Limits

- 4 helpers for one Claude, and 20 messages that wait for one helper.
- A helper works for one Claude, and nobody works for a helper.
- After 50 rounds without you it stops until you say something to Claude.
- A helper that ends, or stops with an error, is paused. You and Claude are told.
- While OwlShell is locked nothing is passed on. It goes on when you unlock it.
- Who works for whom is not kept over a restart.

## 5. Safety

- Main decides each time, from the group's settings as they are then. Turning the setting
  off ends it at once.
- Claude can only reach tabs in its own group that it opened or that you gave it. It names
  an agent from your list, and never a command.
- A helper has its own permissions, and you answer its questions. OwlShell tells you when
  one is waiting on you.
- A reply is text by another agent. Claude is told that it is not from you, but nothing can
  make sure that it is never misled by one.
- **What it does not protect against:** an agent is a program running as you, and could
  start another by itself in any shell.

## 6. Not built

- A helper shown beside Claude, in the same tab.
- Codex or OpenCode as the one that gives the work.
- Windows, where the reply of an agent cannot be found yet.
