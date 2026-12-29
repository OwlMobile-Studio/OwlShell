# Roadmap

Ordered so that each phase proves the riskiest remaining unknown, and so there
is something usable early. Estimates assume one person part-time; treat them as
relative sizes, not promises.

---

## Phase 0 — PTY spike  ·  ~2 days

One window, one xterm.js, one real shell. No groups, no tabs, none of the mockup.

**Run it on both machines.** Windows is where this spike earns its keep: ConPTY
is a different backend, `node-pty` is a native module that has to build there,
and interrupts work differently. Finding that out now costs two days; finding it
out in Phase 3 costs a redesign.

**Proves:** `node-pty` builds on Linux *and* Windows, keystrokes reach the shell,
output renders, resize propagates, and the WebGL renderer survives `yes` and a
big `git log`.

**Done when:** an interactive program behaves on both — `vim`/`htop` on Linux,
and on Windows a PowerShell session plus something full-screen. Check that
Ctrl+C interrupts a running command on each, since that path differs by OS.

Ship nothing. Throw this away if it is ugly.

---

## Phase 1 — The mockup becomes the app  ·  ~1 week

Port `mockup/index.html` onto Phase 0. Groups in the sidebar, tab strip across
the top, one xterm.js per tab, `Ctrl+K` search, drag-to-group, empty-group state.

- Real `Session` records in the main process, IPC to the renderer.
- Tab state derived from actual PTY activity and exit codes, not hand-set.
- Settings persisted: font, colours, keybindings, window size.
- Keybindings from `tabsh/README.md` — that table is already designed, reuse it.

**Done when:** you use OwlShell as your daily terminal and stop reaching for the
old one. Everything after this point is additive, so this is the real milestone.

**Since done:** the `failed` tab state, through hooks for bash, zsh and
PowerShell in `app/shell/`, and for bash and plain `sh` in a sandboxed tab, see
[sandbox.md](sandbox.md#what-a-sandboxed-tab-can-tell). What follows is why it had
to wait.

**Deferred within Phase 1:** the `failed` tab state. Running/idle/finished are
derived from `pty.process`, which is reliable; per-command *exit codes* are not
visible without shell integration (OSC 133). The state exists in the model and
the UI already renders it, so adding shell integration later lights it up with
no redesign.

---

## Phase 2 — Identity and the relay  ·  ~4 days

No terminal features. Transport only. Shorter than it was, because with no
accounts there is no pairing protocol to build.

- Device keypair generation and storage (keychain, 0600 fallback).
- The relay: WebSocket, allowlist + challenge/response auth, frame routing,
  presence, rate limits. Deploy to the VPS behind TLS.
- **Noise_IK only.** Both static keys are always known in advance, by
  construction — see [enrolment](remote-control.md#4-enrolment).
- Trust store, Devices panel showing fingerprints and status, revoke.
- Enrolment is manual: copy fingerprints between machines, add both to the
  relay's allowlist file. No phrases, no tokens, no SAS UI.

**Proves:** two machines behind NAT can establish an authenticated, encrypted,
bidirectional channel through your VPS.

**Done when:** `Devices` lists the other PC as online and a debug ping
round-trips. Then test the negative case, which is the one that matters:
a device whose key is *not* in the trust store must be refused, and a frame
the relay tampers with must fail authentication rather than be accepted.

---

## Phase 3 — Remote sessions  ·  ~1 week

The feature. Session protocol over the Phase 2 channel.

- `open` / `data` / `resize` / `close`, host and client roles, both symmetric.
- Remote sessions as tabs in the existing UI — a remote tab is a tab.
- Reattach by `seq`, host-side ring buffer, sessions surviving disconnect.
- Flow control window.
- Consent surface: opt-in, active indicator, instant revoke, audit log.
- Split the mockup's "Open here" into **Open here** and **Control remotely**,
  and fix the copy that says programs stay on the device that started them.

**Done when:** you start a long build on the desktop, close the laptop, reopen
it, and reattach to the running build with its scrollback intact.

---

## Phase 4 — Settings sync  ·  optional, ~2 days

Was a week when it meant accounts and a cloud blob store. With no accounts it is
just: push settings to a paired device over the tunnel that already exists.

- Device-to-device, last-write-wins per record. No CRDTs, no server state.
- Opt-in per category, exactly as the mockup's panel already specifies — and
  keep command history off by default, because commands contain secrets.
- Terminal output is never synced.
- Neither are passwords, private keys or their paths. The list of
  [SSH servers](ssh.md#across-devices) can be.
- Each group's folder is set per device, since paths differ between machines.

**Consider skipping it.** For two machines you could copy a config file once and
be done. Build this only if you find yourself re-tweaking settings twice.

---

## Phase 5 — Packaging  ·  ~1 day

**Done for Ubuntu:** `npm run release:deb` writes an installable package to
`dist/`, using only `dpkg-deb` and the Electron already in `node_modules`. It
carries the AppArmor profile. The installed app keeps its settings in
`~/.config/owlshell`; one run from a checkout uses `~/.config/owlshell-dev`, so
both can be open at once.

**Done for Windows:** `npm run release:windows` writes a zip to `dist/`, using
only Windows' own `tar.exe` and the Electron already in `node_modules`. It is a
folder to unzip anywhere and start `OwlShell.exe` from, with no installer. Its
settings are in `%APPDATA%\owlshell`, and a checkout's in `owlshell-dev`.
`packaging/app.js` is what both releases put in the app. Not yet: the icon of
`OwlShell.exe` itself, which is Electron's until something writes it into the
exe, and a Start menu entry, without which Windows may not show notifications.

For a personal tool this nearly disappears. You need a build that runs on your
own machines, not a distributable product.

- `electron-builder` producing a local artifact per platform you actually use.
- Prebuilt `node-pty` for those platforms only.
- **An AppArmor profile granting `userns`**, which is not optional on Ubuntu:
  without it Chromium's sandbox cannot start and the app would have to ship
  with `--no-sandbox`. See
  [architecture.md](architecture.md#chromiums-own-sandbox-is-disabled-on-ubuntu-right-now).

**Dropped, because there are no other users:** code signing, auto-update
infrastructure, installer polish, crash reporting, onboarding — and macOS
entirely, with its notarization and developer account. If OwlShell is ever
published this phase grows back to about a week, but do not pay for it now.

---

## Phase 6 — SSH servers  ·  steps 1 and 2 done

A list of servers, each with a user and how to sign in: private key, password
or agent.
Choose one and it opens as a tab. See [ssh.md](ssh.md). The
list, connecting and remembering passwords are built. Showing the hosts
in `~/.ssh/config` is skipped for now.

- The system's `ssh` on a PTY, so no crypto dependency and `~/.ssh/config` works.
- A password is typed once, then remembered on that device only, encrypted by the
  system's keyring. A private key is set up on each device, and only its path is
  remembered.
- Host keys are always checked.

**Done when:** a server can be added, chosen and used with each of the three
ways to sign in, and the negative cases in [ssh.md](ssh.md#6-build-order) hold.

---

## Phase 7 — Master PIN  ·  done

An optional PIN to open OwlShell, off by default. Designed in
[app-lock.md](app-lock.md). Digits only, or any characters.

- Asked on start, on Lock now, and after a time without use if chosen.
- Programs keep running while it is locked.
- Also encrypts saved SSH passwords. Forgetting the PIN loses those, and ends
  what is running, and nothing else.

**Done when:** it can be turned on, changed and off again, and a locked app
refuses requests in the main process, not only on screen.

Still to check: Windows, and a real keyring.

---

## Phase 8 — Notifications  ·  done

A desktop notification, "Task complete", when Claude Code or Codex finishes in a
tab you are not looking at. See [notifications.md](notifications.md).

- Listens for OSC 7501, which both agents already send. No hooks, no settings
  in either agent.
- The same reports colour a circle on the tab: working, waiting on you, done.
- Silent for the tab you are looking at. A click opens the tab.

Still to check: the click on GNOME under Wayland, and a remote reattach.

---

## Phase 9 — Commands in the scrollback  ·  done

Jumping between commands with Ctrl+Up and Ctrl+Down, and taking what one
printed without selecting it by hand. See [commands.md](commands.md).

- Built on the OSC 133 marks the shell hooks were already printing for the
  `failed` tab state, so no hook changed and nothing new is installed.
- Copy command, Copy output and Run again on the right-click menu, for the
  command any line belongs to. Ctrl+Shift+O for the last one's output.
- The keys are only taken while the shell is at its prompt: a program that is
  running keeps every key it had.

**Done when:** the command, the output and the exit code are right for a
failure, for output that ends without a newline, and for a command too long for
one row. Checked against a real bash on a real PTY, not only a fake buffer.

Still to check: Windows, and remote tabs, which carry output through the relay
but not marks. zsh and PowerShell print no prompt mark, so there a command
knows its output but not its own text.

---

## Phase 10 — Finding text in a tab  ·  done

Ctrl+Shift+F, a bar under the tab strip, every match highlighted. See
[find.md](find.md).

- `@xterm/addon-search`, version-matched to the terminal, bundled into the
  renderer: nothing is added to the main process or to the package.
- Works in every tab, a server's and a sandbox's included, because it reads the
  buffer and needs no shell hook.
- Not Ctrl+F, which is forward-char at a prompt.

**Done when:** a term is found in a scrolled-back buffer, the count is right
with and without Match case, and a match split across two rows by wrapping is
found once. Checked by driving the real built renderer, not only the addon.

Still to check: Windows, and a very long single line.

---

## Phase 11 — Reopening your workspace  ·  done

The tabs you left, in their groups, in their order, each in its folder. See
[workspace.md](workspace.md).

- A shell and an explorer come back open; an agent, a project command and a
  server come back asleep, with a button, since starting one is the user's to
  ask for.
- Settings → Terminal → Reopen tabs when OwlShell starts, on by default.
- Still no output on disk: a reopened tab is an empty shell in the right place.
- A reopened bash tab offers its last command with a Rerun button, and types
  nothing until it is pressed.

**Done when:** two groups of mixed tabs come back in order, on the tab that was
on screen, with nothing started that should not be; closing a tab keeps it
closed; and the setting off still opens one shell. Checked by driving the real
built renderer.

Still to check: Windows, and whether a dozen shells opening in a row is slow
enough to notice.

---

## Phase 12 — Databases  ·  done

A group can hold a database in place of terminals: PostgreSQL, MariaDB, MySQL or
MongoDB. See [group-types.md](group-types.md) and [mongodb.md](mongodb.md).

- Look at rows and documents, change them, and write SQL. A `SELECT` works on
  MongoDB too.
- Indexes, rules, new tables, users and roles. What will run is always shown first.
- Copy, compare, export, import, and backups with the database's own programs.
- An agent beside the SQL that only reads, and only when the group allows it.
- Connects only when asked, and through an SSH server when there is one.

**Done when:** every part works on the oldest and the newest version of each
server. Checked with real servers in Docker, and with the packaged app.

Still to check: Windows, MongoDB Atlas, and databases of many gigabytes.

---

## Phase 13 — Resuming an agent  ·  steps 1 to 4 of 5 done

A reopened agent tab goes on with the conversation it had. See
[resume.md](resume.md).

- Resume and Start new on the tab, and Resume on the card of a closed one.
- The conversation's ID comes from the agent's own files. Only that and its
  folders are kept, never what was said.
- Built for Claude Code, Codex and OpenCode 2. Agents typed in a shell tab are on hold.
- When it is not clear which conversation it was, the agent's own list opens.

**Done when:** two agents in one folder and one on another account each come back
to their own conversation, also after `/clear` and after OwlShell was killed.

---

## Phase 14 — An agent in its own worktree  ·  done

Open an agent in a copy of the project on its own branch, so that several can work
at once. See [worktrees.md](worktrees.md).

- Off until it is turned on for a repository, or chosen for one agent, as a copy takes
  space. The size is said first.
- Folders the agent does not need, such as large art, can be left out.
- Merge and delete from the tab. Nothing that is not merged or not committed is
  deleted without being shown.

**Done when:** two agents change the same file at once and both changes are kept.

---

## Phase 15 — A server's files beside this computer's  ·  done

A server's explorer may show this computer's files in the same tab, local on the
left, the server on the right. Off until asked for. See
[ssh.md section 7a](ssh.md#7a-two-panes-and-copying-between-them).

**Why it is small:** nothing new browses. `FilesPane` already reads either
place -- a tab opened from a server browses that server instead of a folder
here -- and `files:*` and `sftp:*` already have the same verbs: list, read,
save, create, rename, remove. The divider is `shared/PanelEdge.vue`, which four
views use already. The second pane is a second place on the tab and a prop.

**Not the group split.** `Ctrl+Shift+D` puts another *group* in the other half
of the window and keeps its own state, sidebar marks and workspace entry. None
of that applies here, and `state.split` never learns this exists.

1. The pane takes a place rather than a tab, the tab gains a second one, and the
   two are laid out with a `PanelEdge`. A toggle on the tab, not a setting:
   you want this on a server's tab and not on every explorer.
2. Drag one file, either way. Up needs no new IPC -- `files:whereIn` already
   gives the real path and `sftp:upload` already takes paths, so that a drop can
   skip the picker. Down needs one handler that writes into the group's folder
   through its root, since the window names no path of its own.
3. A folder, up, from the right-click menu: counted and said first, then one
   job that cancels. What it carries and what it refuses is section 7a.

**Deferred:** a folder down, and anything from one server to another. Neither is
a smaller version of step 3: down has this computer's policy to satisfy for
every file it writes, and server to server has no machine in the middle that
holds both connections.

**Done when:** a project folder is uploaded, the count said beforehand matches
what arrives, cancelling halfway says where it stopped, and a second attempt
onto the same name is refused rather than merged.

**Since done:** all three steps. The count and the copy come from one walk, so
they cannot disagree, and `sftphost.test.ts` runs every transfer test through a
process of its own as it does the rest. Not tried against a real server yet:
the tests use the one in `test/helpers/sftpserver.ts`.

---

## Deliberately not in scope

| | Why |
|---|---|
| Accounts, sign-in, multi-user | Settled: personal tool, devices are the only principals. |
| Screen or desktop control | Different product. This is a terminal. |
| Scrollback persisted across restarts | Terminal output holds secrets. Needs its own design. Tabs themselves do come back: [workspace.md](workspace.md). |
| P2P upgrade past the relay | Additive by construction. Revisit if typing latency is bad. |
| Mobile client | Do not design it out; do not build it yet. |
| Sandboxed sessions | **Done** (Phase 1, Linux + Docker): see [sandbox.md](sandbox.md). |
| Plugins or theming API | Premature. |

---

## Risks

| Risk | Mitigation |
|---|---|
| Electron footprint makes the app feel heavy | Measure in Phase 1 with 20 tabs open. If it is bad, the Tauri door is still open and only the PTY bridge changes. |
| `node-pty` prebuild pain on Windows | Reduced: node-pty 1.1 is N-API (`node-addon-api`) and ships `win32-x64` prebuilds, so no compile and no `electron-rebuild` is expected. VS Build Tools only if a prebuild is missing. Confirm in Phase 0. |
| Cross-OS session bugs (paths, interrupts, encodings) | Both directions are the normal case here. Test Linux→Windows *and* Windows→Linux in Phase 3, not just one. |
| Relay latency makes remote typing feel laggy | Measure in Phase 3. VPS region matters more than code. P2P upgrade is the fix. |
| Hand-written transport has a crypto bug | The real cost of refusing a vendor client. Use audited primitives, never hand-roll (see [dependency policy](remote-control.md#dependency-policy)); test the negative cases in Phase 2. |
| Fingerprint mistyped during enrolment | Handshake fails closed. Show fingerprints as copyable text with a checksum, never as something to retype by eye. |
| Scope creep from the sync panel | Phases 3 and 4 are separable. Remote control is useful with no sync at all. |
