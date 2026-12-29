# Agent limits

How much of each Claude Code and Codex account's limits is used, as bars at the
bottom of the sidebar.

**Status: built** for local tabs on Linux. Not tried on Windows.

## What it shows

- **One bar per account, not per tab.** An account is a config folder: `claude`
  and an alias that sets `CLAUDE_CONFIG_DIR` are two. They come from the agents
  in Settings, and two entries for the same folder share a bar.
- Both limits as numbers. The bar is whichever is closer to running out: amber
  from 75%, red from 90%.
- The account of the tab on screen stands out and the others are dimmed. It is
  read from the agent running in the tab (`/proc`, Linux only), so typing the
  alias yourself counts. If it cannot be told, nothing stands out.
- Hovering gives the reset times. Clicking asks again.
- **Settings → Agents → Show how much of your limits is used**, on by default.

## Where the numbers come from

| Agent | Question |
|---|---|
| Codex | `account/rateLimits/read` to `codex app-server` |
| Claude Code | `claude -p "/usage" --output-format json`, without hooks or MCP servers |

Neither is a prompt, so neither uses tokens. The agents sign in themselves:
OwlShell never reads a token.

Claude Code answers in text for people, so a new version may word it
differently. Then the bar goes away; no number is ever guessed. If a version
takes `/usage` for a prompt, it is not asked again until OwlShell restarts.

| Rejected | Why |
|---|---|
| Claude Code's status line, which has the numbers as data | Means changing the agent's settings, and only speaks after a first reply |
| Asking Anthropic's server directly | Means reading the login token |

## When it asks

| When | What |
|---|---|
| OwlShell starts | Every account |
| An agent finishes a turn | Its account, at most every 2 minutes |
| An agent is still working | Its account, every 5 minutes |
| A limit resets | That account, once |
| You click a bar | That account, now |

One at a time. With no agent working, nothing is asked. If asking fails, the
last numbers stay and the tooltip says how old they are.

## Not covered

Gemini, OpenCode, sandboxed tabs, SSH servers and paired devices.
