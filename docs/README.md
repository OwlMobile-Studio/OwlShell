# OwlShell design docs

A terminal with a vertical **group** sidebar, a per-group **tab strip**, search,
and **remote control** of sessions on your other machines through a relay you host.

`app/` is the terminal, `server/` is the relay you run on your VPS, `docs/`
is this, and `mockup/` is where the interface is designed before it is built.

## Read in this order

| Doc | What it settles |
|---|---|
| [architecture.md](architecture.md) | The stack: Electron + xterm.js + node-pty, and why |
| [remote-control.md](remote-control.md) | Driving a shell on another PC, both behind NAT, via your VPS |
| [sandbox.md](sandbox.md) | Running a tab's shell isolated from the rest of the machine |
| [ssh.md](ssh.md) | A list of SSH servers to choose from and connect to |
| [app-lock.md](app-lock.md) | An optional master PIN for the app |
| [notifications.md](notifications.md) | A notification when an agent finishes, and the circles on its tab |
| [usage.md](usage.md) | How much of each agent account's limits is used |
| [limits.md](limits.md) | How much CPU and memory the tabs may use, together |
| [commands.md](commands.md) | Jumping between commands in the scrollback, and copying what one printed |
| [find.md](find.md) | Searching what a tab has printed |
| [scratchpad.md](scratchpad.md) | A place for text under the terminal, to copy, paste and run |
| [workspace.md](workspace.md) | Reopening the tabs you left, what starts by itself, and groups and workspaces |
| [resume.md](resume.md) | Going on with an agent's conversation after a restart. Built for Claude Code, Codex and OpenCode 2 |
| [worktrees.md](worktrees.md) | An agent in a copy of the project of its own, on its own branch. Built |
| [agent-tabs.md](agent-tabs.md) | Claude in one tab giving work to Codex, OpenCode or Claude in others. Built |
| [group-types.md](group-types.md) | Database groups beside Shell groups, with PostgreSQL, MariaDB, MySQL and MongoDB |
| [mongodb.md](mongodb.md) | Database groups for MongoDB, what was tried first, and in which parts. Connecting, looking at documents and changing them, help with filters, `SELECT`, aggregation, the agent, indexes and rules, files and backups, clusters, copying, comparing, and users and roles are built |
| [redis.md](redis.md) | The plan for Redis and Valkey: what was tried first, a screen of its own for keys, and in which parts. On hold, nothing is built |
| [roadmap.md](roadmap.md) | Phases, in build order, with what each one proves |

## Where the project stands

- `mockup/index.html` — a working, dependency-free UI prototype. Groups in the
  sidebar, tabs across the top right, search, and a sync/devices dialog. The
  shell inside it is fake. This is the UI we are porting, not throwing away.
- `tabsh/tabsh.py` — a GTK4 + VTE terminal, Linux-only, superseded by this plan.
  Keep it as a reference for tab/group behaviour; it is not the path forward.

## Assumptions

These shaped the plan. If one is wrong, say so — several change the design.

1. **Two platforms: Linux and Windows.** A Linux machine and a Windows home PC,
   both used daily, each controlling the other. Windows being in scope is what
   rules out GTK/VTE and keeps `tabsh.py` off the table. macOS is not a target
   and nothing should be built for it.
2. **"Remote control" means terminal sessions**, not screen or desktop control.
   PC A attaches to a shell running on PC B and types into it.
3. **Both machines are yours**, both behind NAT, and the VPS is yours. No port
   forwarding available on either end.
4. **The VPS is a relay, not a host.** Shells run on your PCs. The VPS only
   moves bytes between them.
5. **No accounts, ever.** OwlShell is a personal tool for one person's own
   machines. There is no sign-up, no user table, no multi-tenancy, and no
   server-side identity. Devices are the only principals.

## Principles

- **Self-hosted, no third-party service.** Nothing in the critical path may
  depend on a company's infrastructure or a vendor's client. The VPS is yours
  and the relay is ours. See [dependency policy](remote-control.md#dependency-policy).
- **The relay is untrusted.** It is treated as a hostile network, not as a
  component of the app. See [remote-control.md](remote-control.md#2-trust-boundary).
- **Small blast radius.** Compromising one device must not yield the others.
  Trust is pairwise, never mesh-wide.
- **Sessions outlive connections.** Closing a laptop must not kill a build
  running on the desktop.
- **Local-first.** Everything except remote control works offline, with no
  network and no VPS. Nothing ever requires signing in to anything.
- **Transport is swappable.** The session protocol does not know whether it is
  running over a relay, a direct P2P link, or a LAN socket.
- **No crypto dependencies.** TLS 1.3 from Node's standard library, both
  device-to-device and device-to-relay. OwlShell reads a certificate; it never
  generates one. One exception, taken knowingly and kept narrow: `ssh2` reads
  and writes files on an SSH server, because Windows has no way to share the
  connection the terminal already made, and carries a database connection
  through such a server. It is never used for a shell, and it is
  allowed to reach less than the terminal can, never more. See
  [ssh.md section 7](ssh.md#7-files-on-a-server-sftp).
