# OwlShell

A personal terminal with a group sidebar, a tab strip per group, databases beside
the shells, and remote control of sessions on your other machines through a relay
you host yourself.

**Linux and Windows.** Version 0.3.0. Electron + Vue 3 + xterm.js + node-pty.
The site is at **[owlmobile-studio.github.io/OwlShell](https://owlmobile-studio.github.io/OwlShell/)**,
the design docs are in [docs/](docs/README.md), and this page in Vietnamese is
[README_vi.md](README_vi.md).

---

## What it is

OwlShell is a terminal for one person and their own machines. It is built around
a few decisions that do not bend:

- **No accounts, ever.** No sign-up, no user table, no server-side identity.
  Devices are the only principals.
- **Local-first.** Everything but remote control works offline, with no network
  and no server.
- **Self-hosted.** Nothing in the critical path depends on a company's
  infrastructure. The relay runs on your VPS and is treated as a hostile
  network, not as part of the app.
- **Sessions outlive connections.** Closing a laptop does not kill a build
  running on the desktop.

---

## Features

### Groups, tabs and spaces

- A vertical **group** sidebar, each group with a folder and its own tab strip.
- **Sub-groups**, **hidden groups**, and **spaces** — named sets of groups you
  switch between with `Ctrl+Shift+1…9`.
- **Two groups side by side**, with a line to resize them, and a group can be
  opened in a window of its own.
- **Ctrl+K** searches groups, tabs, tables and collections.
- Drag a tab to another group. Close one with the middle button.
- **Reopening your workspace:** the tabs you left come back, a shell and an
  explorer start by themselves, and tabs you closed stay as cards you can bring
  back. See [workspace.md](docs/workspace.md).

### Terminals

Four kinds of tab, one model behind them, so the interface never forks:

| Kind | What it is |
|---|---|
| **Local** | a shell on this computer, `node-pty` / ConPTY |
| **Sandboxed** | a shell inside a Docker container, Linux only — [sandbox.md](docs/sandbox.md) |
| **SSH server** | the system's own `ssh` on a PTY, to any machine running `sshd` — [ssh.md](docs/ssh.md) |
| **Remote** | a session on one of your paired devices — [remote-control.md](docs/remote-control.md) |

Around them:

- **Commands in the scrollback** — `Ctrl+Up` / `Ctrl+Down` jump between
  commands, `Ctrl+Shift+O` copies what the last one printed, and a right-click
  on any line of a command copies it, copies its output, or runs it again.
  [commands.md](docs/commands.md)
- **Find in a tab** — `Ctrl+Shift+F`, searching as you type, every match
  highlighted and marked in the scrollbar, in every tab including a server's and
  a sandbox's. [find.md](docs/find.md)
- **The scratchpad** — `Ctrl+Shift+J` opens a pane under the terminal, the same
  one in every tab and group: paste into it, change it, then `Ctrl+Enter` to run
  it in the tab with the focus. Never written to disk.
  [scratchpad.md](docs/scratchpad.md)
- **Paste an image** into a tab and OwlShell writes it where that shell can
  reach it and types the path instead.

### Agents

OwlShell is built to be left open all day with Claude Code, Codex or OpenCode
working in several tabs at once.

- **Notifications when an agent finishes** a turn in a tab you are not looking
  at — a desktop notification, or a toast with the window in front. Each agent
  tab gets an animal name so several are told apart, and the tab keeps a green
  circle until you come back. [notifications.md](docs/notifications.md)
- **How much of your limits is used**, as a bar per account at the bottom of the
  sidebar, for Claude Code and Codex. Neither question costs tokens, and
  OwlShell never reads a login token. [usage.md](docs/usage.md)
- **Resource limits**, Linux only: the local tabs together leave 10% of the CPU to
  the rest of the computer, and can be held to an amount of memory and a number of
  processes. [limits.md](docs/limits.md)
- **Resuming an agent** after a restart: a reopened tab, or a closed tab's card,
  goes on with the same conversation. Claude Code, Codex and OpenCode 2.
  [resume.md](docs/resume.md)
- **An agent in its own worktree** — a copy of the project on a branch of its
  own, so several agents never write over each other. The tab shows its branch
  and offers **Changes**, **Merge…** and **Delete worktree…**. Nothing is ever
  deleted by itself. [worktrees.md](docs/worktrees.md)

### Files and git

- An **explorer** tab for the group's folder, and a **file panel** beside the
  terminal: edit a file, or read Markdown rendered.
- A server's files over **SFTP**, in a process of its own that ends after five
  minutes of disuse.
- **Git**: branches and switching, history, a commit's detail, and diffs —
  including a diff window of its own.
- **Run**: what a project can run, read from the folder without starting
  anything — npm scripts, Python, Docker Compose, Gradle, Maven, .NET, PHP, Go,
  Cargo, Ruby, Dart and Make targets. `Ctrl+Shift+E`.

### Database groups

A group is a Shell group or a **Database** group.
[group-types.md](docs/group-types.md), [mongodb.md](docs/mongodb.md)

- **PostgreSQL, MariaDB, MySQL and MongoDB**, each connection in its own
  process, optionally through a saved SSH server.
- **Browse** tables and collections: rows, filters, whole values, columns you
  drag to the width you want; **edit rows** and save them together.
- **Query tabs** with completion as you type, Cancel, and SQL kept encrypted on
  disk. MongoDB takes `db.users.find()` as well as a `SELECT`, and aggregates
  step by step.
- **An agent beside the query** that writes SQL for you, read-only unless the
  group allows otherwise.
- **Structure**: tables, columns, indexes, views, sequences, rules and
  collections.
- **Copy and compare** tables or collections between databases and between
  products, apply the differences, or save them as SQL.
- **Export and import** CSV, JSON and SQL, with `pg_dump` / `mysqldump` where it
  helps, and whole-database backup and restore. Export a table, the rows on
  screen, or a query of your own that is never run in the view — it streams, so
  the number of rows is the server's business, not your computer's.
- **Users and rights** for both SQL servers and MongoDB.

### Remote control

Two of your own machines, both behind NAT, each able to drive the other through
a relay on your VPS. [remote-control.md](docs/remote-control.md)

- The relay moves opaque frames. It terminates the outer TLS and never the
  inner one, so it sees ciphertext and routing metadata, never terminal
  content.
- Trust is **pairwise**, never mesh-wide: compromising one device does not yield
  the others. Pinning is the whole security boundary.
- **Open here** opens a fresh local shell in the same folder; **Control
  remotely** attaches to the session on that machine.
- No crypto dependencies: TLS 1.3 from Node's standard library.

### Security

- **An optional master PIN** for the app — digits or any characters, asked at
  start, on **Lock now**, and after a time without use if you choose. Programs
  keep running while locked; only the window is covered.
  [app-lock.md](docs/app-lock.md)
- Passwords, passphrases and query SQL are encrypted by the system keyring
  (libsecret on Linux, DPAPI on Windows), on that device only, and are never
  synced.
- The renderer never touches Node: `contextIsolation: true`,
  `nodeIntegration: false`, a narrow preload API and a strict CSP. Terminal
  output is hostile input by definition.

---

## Keyboard

| Key | What it does |
|---|---|
| `Ctrl+K`, `Ctrl+Shift+P` | Search groups, tabs, tables and collections |
| `Ctrl+Shift+T` | New tab, or a new query in a Database group |
| `Ctrl+Shift+W` | Close the tab |
| `Ctrl+Shift+R` | Rename the tab |
| `Ctrl+Shift+G` | Move the tab to another group |
| `Alt+1…9` | Go to the nth tab |
| `Ctrl+PageUp`, `Ctrl+PageDown` | Previous and next tab |
| `Ctrl+Shift+1…9` | Switch space |
| `Ctrl+Shift+A` | Spaces |
| `Ctrl+Shift+B` | Show and hide the sidebar |
| `Ctrl+Shift+D` | Two groups side by side |
| `Ctrl+Shift+←`, `Ctrl+Shift+→` | Go to the other side |
| `Ctrl+Shift+F` | Find in the tab |
| `Ctrl+Up`, `Ctrl+Down` | Previous and next command |
| `Ctrl+Shift+O` | Copy what the last command printed |
| `Ctrl+Shift+J` | Show and hide the scratchpad |
| `Ctrl+Shift+E` | What this project can run |
| `Ctrl+Shift+S` | Servers and devices |
| `Ctrl+Shift+L` | Lock now |
| `Ctrl+Shift+C`, `Ctrl+Shift+V` | Copy and paste |
| `Ctrl+=`, `Ctrl+-`, `Ctrl+0` | Font size |

---

## Install

**Ubuntu / Debian.** Take the `.deb` from the
[latest release](https://github.com/OwlMobile-Studio/OwlShell/releases/latest):

```bash
sha256sum -c SHA256SUMS                          # check it first, if you like
sudo apt install ./owlshell_0.3.0+*_amd64.deb    # apt, so the dependencies come too
```

The package carries an AppArmor profile granting `userns`, which Chromium's own
sandbox needs on Ubuntu, and loads it on install. Settings live in
`~/.config/owlshell`. To build the package yourself instead:

```bash
npm run release:deb                 # writes dist/owlshell_<version>_amd64.deb
```

**Windows.** There is no zip in the release yet, and it cannot be made on Linux:
the build uses that machine's own `tar.exe` and the `node-pty` parts built for
it. From a checkout on Windows:

```
npm run release:windows             # writes a zip to dist\
```

Unzip it anywhere and start `OwlShell.exe`. No installer. Settings live in
`%APPDATA%\owlshell`.

macOS is not a target and nothing is built for it.

---

## From a checkout

```bash
npm install
npm start           # build the window, then launch
npm run dev         # Vite with hot reload, Electron pointed at it
npm run mockup      # the UI prototype on http://localhost:12312
```

A checkout keeps its settings in `~/.config/owlshell-dev`, so it and the
installed app can be open at once.

On Ubuntu, Electron will not start until the sandbox helper can use user
namespaces:

```bash
sudo ./scripts/setup-apparmor.sh    # survives npm install
```

### Before a commit

```bash
npm run typecheck   # main process, window with its templates, and tests
npm test            # node --test
```

Both must be clean. More, against real servers in throwaway Docker containers:

```bash
npm run test:db     # PostgreSQL, MariaDB, MySQL and MongoDB
npm run test:ssh    # a real SSH server, see .env.ssh.example
```

---

## The relay

On your VPS, from your machine:

```bash
scp -r server/ your-vps:/tmp/owlshell-server
ssh your-vps "sudo bash /tmp/owlshell-server/install.sh"
```

It creates `/opt/owlshell-relay`, generates a self-signed certificate if there
is none, installs the systemd unit and prints the relay's pin. Re-run it to
update; it never overwrites your certificate, key or allowlist. Then open the
port and put one device pin per line in
`/opt/owlshell-relay/allowlist.txt`. See [server/README.md](server/README.md).

No database, no dependencies, no state but one map of `pin -> socket`.

---

## Layout

| Folder | What is in it |
|---|---|
| `app/` | The terminal: main process, IPC, database workers, and `renderer/` |
| `app/renderer/src/features/<name>/` | A feature's components, its plain code and its part of the store |
| `app/types/` | What the window and main share. Types only |
| `server/` | The relay for your VPS |
| `docs/` | Why everything is the way it is |
| `mockup/` | Where a screen is designed before it is built |
| `test/` | `node --test`, with live tests beside them |
| `packaging/`, `scripts/` | Releases, the dev launcher, the typecheck |

Everything is TypeScript but four files, each for a reason given in
[architecture.md](docs/architecture.md#typescript-and-where-it-is-checked).

---

## Where it stands

Built: the app, the relay, remote sessions, the Docker sandbox, git, Run, agent
tabs with notifications, resume and worktrees, SSH servers with SFTP, the file
panel and explorer, the master PIN, find, the scratchpad, workspaces and spaces,
and Database groups for PostgreSQL, MariaDB, MySQL and MongoDB.

Not built: settings sync between devices, Redis and Valkey groups (on hold), and
the rest of [ssh.md](docs/ssh.md) section 6. Windows is supported but less
travelled than Linux. [roadmap.md](docs/roadmap.md) has the whole of it, in
build order.

A personal project, open to anyone: no accounts, no telemetry, no auto-update,
and no macOS.

---

## Licence

**MIT** — see [LICENSE](LICENSE). Use it, change it, ship it, sell it; keep the
notice.

What OwlShell is built on is not all MIT, and a release carries other people's
code. [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) says whose and under
what. One of them asks something of you: the `mariadb` connector is
LGPL-2.1-or-later, so a build you distribute has to carry its licence and leave
it replaceable — which it does already, as it ships as plain files.
