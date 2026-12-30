# Resuming an agent

Start OwlShell again and go on with the conversation each agent tab had, not
with an empty one.

**Status: steps 1 to 4 are built**, Claude Code, Codex and OpenCode 2 in a reopened
tab and on the card of a closed one, on Linux. The rest is
designed: see [section 5](#5-build-order). `app/talks.ts` finds the conversation, with
`app/codextalks.ts` for Codex and `app/opencodetalks.ts` for OpenCode, and
makes the line that is typed, and `features/terminal/store/talk.ts` keeps it with
the tab.

---

## 1. What it does

- **A reopened agent tab** has two buttons: **Resume**, which goes on with that
  tab's own conversation, and **Start new**, which is what Start does today.
- **The card of a closed agent tab** resumes too, with Start new in its menu.
  Two conversations of one agent become two cards. Today they are one.
- **Nothing starts by itself.** Resume is a click, for the reasons in
  [workspace.md](workspace.md#1-what-comes-back-and-what-starts).
- Several agents in one folder each get their own conversation back, and so do
  two accounts, such as `claude` and `claude-quantm`.
- **When it cannot be told which conversation it was**, the button is
  **Choose…** and opens the agent's own list. OwlShell never guesses.
- With no conversation to go back to, there is only Start, as now.

## 2. What was tried first

On 2026-12-27, on Linux, with Claude Code 2.1.358 and Codex 0.180.0.

**Claude Code** writes `sessions/<pid>.json` in its config folder while it runs,
with `sessionId` and `cwd` in it.

| Question | What happens | So |
|---|---|---|
| Does it follow `/clear`? | Yes, the file has the new ID | Read it again after each turn, not only at the start |
| Does the ID stay after `--resume`? | Yes | A tab can be resumed any number of times |
| Is it there after the agent ends? | No, after `/exit` or when its terminal closes. After a `kill -9` it stays behind | Read it while the agent runs. Never trust a file whose process is gone |
| A conversation in which nothing was asked | "No conversation found", exit code 1 | Keep an ID only once the conversation has a file. Until then the one before it stays |
| An ID that does not exist | The same | Look for it before offering Resume |
| Resume from another folder | It works, but asks whether to trust that folder | Go to the folder it ran in first |
| The same conversation in two tabs | Both open, and the second one warns | Go to the tab that has it instead |

**Codex** has no such file, and often one background process serves every tab, so
the files a process holds open do not say either. But each conversation has a file,
`sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`, whose first line has the
folder, and the ID has the time in it.

| Question | What happens | So |
|---|---|---|
| When is it written to? | As a turn ends, which OwlShell hears of | It is the one in that folder that was just written to |
| Two turns that end together in one folder | Both were just written to | Leave out those of other tabs, then look at the start |
| Two started 1.5 s apart | IDs made 0.68 s and 0.63 s after each start | An ID is of the Codex that started last before it |
| `/new` | A new ID, and the file comes with the first turn | Found as that turn ends |
| `codex resume <id>` | The same conversation, with its ID | A tab can be resumed any number of times |

**OpenCode**, tried with 2.6.7, says the ID in what it reports as it works
(`state=working:id=ses_...`), and keeps every conversation in one SQLite file.

| Question | What happens | So |
|---|---|---|
| Is the ID there after a turn? | No, then it only says `idle` | Remember the one that began last |
| Several conversations open in one tab | Each is reported by its own ID | It is the one you last asked something in |
| `--session` with an ID that does not exist | It begins one by that ID | Look in the file before offering Resume |
| `opencode-ai`, version 1 | Reports nothing | Only Start |

**Not tried:** Windows, and what older versions of either agent do.

## 3. How it works

```
agent reports working or done (OSC 7501, already heard; Codex only as a turn ends)
   →  main: find the agent under the tab's shell, as usage.ts does
   →  its config folder, from its environment: CLAUDE_CONFIG_DIR, CODEX_HOME
   →  the ID and both folders, kept with the tab in settings.json
Resume
   →  is the conversation still there?
   →  in its folder, type:  claude-quantm --resume <id>   or   codex resume <id>
```

It is typed into the shell like Start, so aliases work and leaving the agent
leaves a prompt. `run` in the saved tab gains `talk: { id, dir, home }`, `home`
being the config folder, where Resume looks whether the conversation is still
there. An older version ignores it.

| Rejected | Why |
|---|---|
| `claude --continue`, `codex resume --last` | The latest in the folder, which with two agents is the wrong one for one of them |
| Giving Claude Code an ID with `--session-id` | Wrong after `/clear`, and nothing for an agent you typed yourself |
| Hooks in the agents | Setup for each account, and they change the user's settings |
| Codex's `terminal_title` with the ID in it | It cuts the ID short, and setting it at the start turned off the background process |
| Starting Codex with `--no-daemon` | It would take away what the background process is for |
| Reading the ID off the screen when the agent ends | Not there when a tab is closed, and any output can fake it |

## 4. Rules

- **An ID is typed into a shell**, and both files can be edited by anybody. Only
  a UUID is taken, or `ses_` with letters and digits for OpenCode, from the agent and
  again from `settings.json`.
- **What OpenCode reports can be faked** by any output in its tab. The ID counts only
  while OpenCode runs there and has a conversation by it.
- **Only the ID and the two folders are kept.** What was said stays with the agent, and
  OwlShell does not take it, except for the reply of an agent that works for another, see
  [agent-tabs.md](agent-tabs.md). Whether a conversation is there is told by the name of
  its file. Of Codex's the first line is read too, which has the folder and how
  Codex was set up.
- An agent whose command already says `--resume`, `--continue` or a like word, or
  is more than one command, has only Start.
- **An agent may delete old conversations.** Then Resume goes away and Start stays.
- If the file is missing or looks different in a new version, there is no Resume.
  Nothing else breaks.

## 5. Build order

1. **Done. Claude Code**: read the ID, keep it, Resume and Start new on a reopened tab.
2. **Done. Closed tabs**: Resume on their cards, one card for each conversation.
3. **Done. Codex**: the one just written to, and **Choose…** when it is not clear.
4. **Done. OpenCode 2**: the ID it reports, looked up in its file.
5. **An agent you typed yourself** in a shell tab: the bar that offers
   [the last command](workspace.md#2-what-is-written-down) offers Resume.

**Done when:** two Claude tabs in one folder and one on another account each come
back to their own conversation, after `/clear` in one of them and after OwlShell
was killed; and a forged ID in `settings.json` is never typed.
Checked with the real app and real accounts, and for Codex with two tabs in one
folder whose turns ended together.

## 6. Not covered

Gemini CLI, which does not report its state. OpenCode 1. Sandboxed tabs,
servers and paired devices, where the process cannot be seen. The agent beside a
query. Windows, until it is tried: there is no `/proc` there.
