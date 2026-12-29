# Architecture

## The stack

**Electron + Vue 3 + xterm.js + node-pty.**

| Layer | Choice | Role |
|---|---|---|
| Shell | Electron | Linux + Windows, identical Chromium renderer on both |
| Terminal rendering | xterm.js (WebGL addon) | Draws the grid, parses escape sequences |
| PTY | node-pty | forkpty on Unix, ConPTY on Windows |
| UI | Vue 3, built by Vite | Groups, tab strip, search, devices |
| Language | TypeScript, strict | Main process, window and tests |

### Why

The hard part of a terminal emulator is escape-sequence parsing and the PTY, and
both are solved problems with one dominant answer. xterm.js + node-pty is what
VS Code's integrated terminal, Hyper and Tabby all ship, which is as much
validation as this class of decision gets. The UI is already written in the
language Electron speaks, so `mockup/index.html` becomes the frontend rather than
a document we translate.

### What we give up

- **Footprint.** ~150 MB installed, and meaningful RAM per window. For an app
  people leave open all day this is the real cost, and it does not go away.
- **Native modules.** `node-pty` compiles per platform, so CI has to produce
  prebuilds for all three. This is the main build friction.

### The alternative we did not take

**Tauri 2 + xterm.js + portable-pty** is ~10 MB and far lighter on RAM, and the
frontend would be byte-identical. It was rejected for one reason: Tauri renders
in the OS webview, which on Linux — the primary platform — is WebKitGTK, the
least reliable of the three for the WebGL rendering xterm.js depends on for
speed under heavy output.

This is reversible. The frontend does not change, so a later move costs only the
PTY bridge: IPC calls become Tauri channels. The door narrows as Node-specific
dependencies accumulate in the main process, so prefer Rust-portable choices
there when they are free.

If OwlShell's pitch ever becomes "lightweight terminal", revisit this
immediately — Electron contradicts that pitch from first launch.

## Process layout

```
┌─ main process (Node) ──────────────────────────────┐
│  pty manager      one node-pty per local tab       │
│  session store    groups, tabs, cwd, scrollback    │
│  transport        relay client, device keys        │  → see remote-control.md
│  config           settings, trust store            │
└───────────────┬────────────────────────────────────┘
                │ IPC (contextBridge, no nodeIntegration)
┌───────────────┴────────────────────────────────────┐
│  renderer: Vue 3 single-file components            │
│  sidebar: groups   tab strip   xterm.js per tab    │
└────────────────────────────────────────────────────┘
```

### A process for each connection of ours

The connection of a Database group runs in an Electron utility process,
`app/db/worker.ts`, started when you connect and ended when you disconnect,
lock or quit. The files of an SSH server have one as well, `app/sftpworker.ts`,
which ends after five minutes without use. Code that leaks or crashes does so in
there. Shells and SSH tabs are programs of their own already. A worker thread
would share the main process's fate, and with it that of every shell.

### The renderer is built

The renderer started as plain DOM code with one `draw()` that rebuilt the
sidebar on every state change. It is now Vue 3 single-file components over a
single `reactive()` store, built by Vite into `app/renderer/dist/`.

- `npm start` builds, then launches. `npm run dev` runs Vite with hot reload
  and points Electron at it through `OWL_DEV`.
- The built page keeps the strict CSP; the dev server does not get one, so the
  policy that ships is never weakened to suit the toolchain.
- xterm instances live in `terminals.ts`, deliberately outside Vue. A Terminal
  wrapped in a reactive proxy misbehaves, and its internals are not state the
  UI should re-render from. Vue owns the empty `#panes` container and nothing
  inside it.
- Anything crossing the IPC bridge is converted to a plain object first.
  Electron's structured clone throws on a reactive proxy.

The cost of this is a build step and a dependency tree that a zero-build setup
did not have; the benefit is that state changes now update only what changed.

### TypeScript, and where it is checked

Everything is TypeScript but four files. The two sides treat it differently:

- **The main process has no build step.** Electron runs the `.ts` files as they
  are, by removing the types. So only what can be removed is allowed: no `enum`
  and no `namespace`. An import names its file ending, `./x.ts`.
- **The window is built by Vite**, which also only removes the types.

So neither running the app nor building it finds a type error.
`npm run typecheck` does: it checks the main process, the window with its
templates, and the tests, at the same time. Each has a `tsconfig.*.json`.

`app/types/` is what both sides share, and holds types only:

| File | What it describes |
|---|---|
| `ipc.ts` | Every message between the window and main, and its answer |
| `wiring.ts` | Electron's two ends of the bridge, taking only those messages |
| `settings.ts` | What is in `settings.json` |
| `state.ts` | What the window holds: tabs, groups, open files |
| `protocol.ts` | What two paired devices say to each other |

A type is gone when the app runs, so it is not a check. What comes from a file,
a server or a paired device is `unknown` until code has looked at it.

What stays JavaScript: `main.js`, which has to choose the settings folder before
any `import` runs; `preload.js`, which Electron loads in a way that cannot
remove types; `askpass/helper.js`, which `ssh` starts as a program of its own;
and `emoji-data.js`, which a script makes.

### How the window's code is laid out

`app/renderer/src/` is grouped by feature. Each folder has its components and
the plain functions they need side by side, and its part of the store in
`store/`:

| Folder | What is in it |
|---|---|
| `shared/` | What any feature uses: dialogs, icons, the code editor, the state itself |
| `features/database/` | What every engine has: connecting, backups, the agent beside a query |
| `features/sql/` | PostgreSQL and MariaDB |
| `features/mongodb/` | MongoDB |
| `features/terminal/` | Terminals, finding in them, run tabs, the scratchpad |
| `features/files/` | The explorer and the file panel |
| `features/git/` | Branches, history and diffs |
| `features/groups/` | The sidebar, tabs, groups, spaces, and reopening them |
| `features/servers/` | SSH servers and paired devices |
| `features/settings/` | Settings, the look, the lock, agent limits |

The styles are plain CSS, all in `styles/`, in files named after the feature
they dress. `styles/index.css` imports them all, in the order they apply, and
Vite joins them into one file. That order is part of the result: of
two rules that are equally specific, the later one wins.

A component imports from `store.ts`, which lists what there is. `start.ts` is
how the window starts. The features do import each other: the folders say where
a thing is, not what it may use.

**The renderer never touches Node.** `nodeIntegration: false`,
`contextIsolation: true`, and a narrow preload API. Terminal output is hostile
input by definition, so the surface it can reach must be small and explicit.

## Session model

One model serves local and remote tabs, which is what keeps the UI from forking.
It is `SessionTab` in `app/types/state.ts`: what every tab with a terminal has,
and three kinds of it, told apart by `device` and `server`:

| Kind | Its session is |
|---|---|
| `LocalTab` | a shell on this computer |
| `ServerTab` | `ssh`, running on this computer |
| `RemoteTab` | on a paired device |

An explorer and a tab that has not been started yet are tabs too, without a
session.

A tab is a view of a session. Local sessions resolve to a `node-pty` in this
process; remote ones resolve to a session on another device, reached over the
transport. Everything above that line — groups, the tab strip, search, state
dots, renaming — is identical.

## Porting the mockup

The mockup is close to the real UI, so this is mostly substitution:

| Mockup | Becomes |
|---|---|
| `<pre id="out">` + fake `#cmd` form | an `xterm.js` instance per tab |
| `tab()` sample objects | `Session` records from the main process |
| `state` set by hand | derived from PTY activity and exit codes |
| `remote[]` sample array | devices from the trust store |
| "Open here" in the sync dialog | splits into two actions, see below |
| "Sign in" button, "Cloud sync" panel | deleted — there are no accounts |
| Sync dialog | becomes a **Devices** panel: keys, status, revoke |

**Keep:** the group sidebar, tab strip, drag-to-group, `Ctrl+K` search, the
empty-group state, and the state-icon vocabulary. These are designed and work.

**One copy change.** The mockup's devices panel says *"Programs keep running on
the device that started them."* That was true when the only action was opening a
fresh local shell. With remote control there are now two distinct actions and
the UI has to name both:

- **Open here** — new local shell, same folder. Existing behaviour.
- **Control remotely** — attach to the session on that machine. New.

## Platform notes

Linux and Windows are both first-class, and they differ in more places than the
build. Each of these is a real behavioural difference, not a packaging detail.

| | Linux | Windows |
|---|---|---|
| PTY | `forkpty` | **ConPTY** (Windows 10 1809+) |
| Default shell | `$SHELL`, else `/bin/bash` | `pwsh.exe`, else `powershell.exe`, else `cmd.exe` |
| Interrupt | `SIGINT` to the process group | **Write `0x03` to the PTY** — there are no POSIX signals |
| Key storage | libsecret, else a `0600` file | DPAPI — `0600` is meaningless here |
| Path display | `~/Projects/shop` | `C:\Users\…`, no `~` |

Use Electron's `safeStorage` for the device key: it is DPAPI on Windows and
libsecret on Linux, so there is one API instead of two. Keep a `0600` file
fallback for Linux systems with no secret service, and never write that fallback
path on Windows.

Do not set node-pty's `useConpty` option — it is deprecated and ConPTY is the
only Windows backend worth having.

### Chromium's own sandbox is disabled on Ubuntu right now

Electron will not start here without `--no-sandbox`:

```
FATAL ... The SUID sandbox helper binary was found, but is not configured
correctly. Rather than run without sandboxing I'm aborting now.
```

This is the **same** Ubuntu restriction that rules out bubblewrap in
[sandbox.md](sandbox.md): unprivileged user namespaces are denied, so Chromium
falls back to its setuid helper, which an `npm install` cannot chown to root.

It matters because the process layout above leans on Chromium's sandbox as a
layer of defence. Running with `--no-sandbox` keeps `contextIsolation` and
`nodeIntegration:false` intact, but removes that layer. Acceptable while
developing; **not** acceptable in anything installed.

Two real fixes, neither of which is `--no-sandbox` forever:

```bash
sudo ./scripts/setup-apparmor.sh     # preferred: survives npm install
```

That script grants `userns` to the Electron binary and verifies the result. The
alternative is chowning the setuid helper, which works but is wiped by every
`npm install`:

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

For a packaged build, ship an AppArmor profile granting `userns` to the
OwlShell binary — the three-line pattern 95 profiles on this machine already
use. Note the consequence: **packaging needs that profile regardless** of the
decision to drop bubblewrap, because Chromium needs it too.

**The interrupt difference is the one that will bite.** "Send Ctrl+C" is not a
signal on Windows; it is a byte written into the PTY. Any code that reaches for
`kill(pid, SIGINT)` is Linux-only and will need a branch.

## Decisions still open

- **Config store.** Plain JSON in `app.getPath("userData")` is probably enough;
  SQLite only if scrollback persistence grows teeth.
- **Scrollback persistence across restarts.** Deferred. Note that terminal
  output contains secrets, so if this ships it needs the same care as the
  mockup already applies to command history.
- **SSH as a first-class tab type**, separate from remote control. Decided and
  partly built: see [ssh.md](ssh.md).
