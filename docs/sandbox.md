# Sandboxed sessions

Run a tab's shell inside a container, so what you execute cannot read the rest
of your machine.

**Decision: Docker only, Linux only.** Implemented in `app/sessions.ts`.

First, a distinction. Electron's renderer is already sandboxed by Chromium, and
`contextIsolation`/`nodeIntegration:false` keep terminal output away from Node.
That protects OwlShell *from* the terminal. This is the opposite direction:
protecting the machine from **what you run inside a tab**.

---

## 1. Why Docker, and why only Docker

Bubblewrap would be the better primitive — lighter, no daemon, and it keeps your
own userland. It is rejected because it does not work here and cannot be made to
work without shipping a package:

```
$ unshare -U --map-root-user true
unshare: write failed /proc/self/uid_map: Operation not permitted
```

Ubuntu 24.04 sets `kernel.apparmor_restrict_unprivileged_userns = 1`, and
`bwrap` is not setuid, so it has no fallback. Fixing it means shipping an
AppArmor profile granting `userns` to OwlShell's binary — the sanctioned
pattern, used by 95 profiles already on this machine — which ties the feature to
packaging. Docker needs none of that and works today.

**Windows gets nothing.** Windows Sandbox is a per-tab VM, AppContainer is
impractical for wrapping a shell, and WSL2 would give a Linux shell rather than
an isolated PowerShell. A half-isolating backend is worse than none, because it
would be trusted. The sandbox controls simply do not appear on Windows
(`SANDBOX_OK` is false, and the renderer hides the UI).

---

## 2. How it works

Sandboxing is a property of **how a session's process is launched**, not of the
terminal. The PTY, xterm.js, tabs, groups and the remote protocol are untouched:

```js
const file = useSandbox ? "docker" : shell;
const args = useSandbox ? dockerArgs(sandbox, container) : [];
const proc = pty.spawn(file, args, { ... });
```

A sandboxed session is still a process on a PTY, so everything above that line
behaves identically.

### The launch

```
docker run -i -t --rm --name owlshell-<pid>-<id>
  --user <uid>:<gid>          # or every created file is root-owned on the host
  -v <folder>:/work -w /work  # the only path that crosses the boundary
  -e HOME=/work               # --user leaves no passwd entry; HOME would be /
  -e TERM=xterm-256color
  [--network none]            # unless the profile allows network
  <image> <shell>
```

### Two gotchas, both found by testing

**`--user` is mandatory.** Without it the container runs as root and every file
it creates in your project is root-owned on the host. Measured:

| | Owner on host |
|---|---|
| without `--user` | `root:root` |
| with `--user <uid>:<gid>` | `quantm:quantm` |

**`--rm` does not clean up when the client is killed.** Killing the PTY leaves
the container *running*:

```
LEAKED: owlshell-leak-test (Up 4 seconds)
```

So every sandboxed session carries a deterministic container name and is killed
explicitly on close, on exit, and on quit. Relying on `--rm` alone would leak a
container per closed tab.

Orphans from a crash are not auto-reaped on startup, deliberately: a second
OwlShell instance must not kill the first one's containers. `docker ps` and
`docker kill` clean up by hand on the rare occasion it matters.

---

## 3. Verified behaviour

All measured through `node-pty`, the real integration point:

```
PASS  interactive PTY inside the sandbox
PASS  project directory is visible
PASS  host $HOME is NOT reachable
PASS  host ssh key is NOT readable
PASS  network is blocked                   (--network none)
PASS  initial size reaches the container
PASS  resize propagates into the container
PASS  Ctrl+C interrupts a running command
```

The last three matter as much as the isolation: a sandbox that breaks resize or
Ctrl+C is not a terminal anyone keeps using.

---

## 4. The UI

A profile belongs to a **group**, not a tab. Groups already mean "a project" in
practice, so every tab opened in a sandboxed group inherits it with no per-tab
ceremony.

- A green box badge on the group row and on each sandboxed tab.
- A sliders button on the group row opens image / folder / shell / network.
- Changing a profile affects **new** tabs only. Re-isolating a running shell
  underneath the user would be a lie about what that shell can reach.
- A bad image or a missing folder returns an error and refuses to open the tab,
  rather than silently falling back to an unsandboxed shell. Silent downgrade is
  the worst possible failure here.

### What a sandboxed tab can tell

Start, Reload, Stop and "Failed (exit code 1)" work as in any other tab. It
takes two sources, because Alpine's `sh` cannot say when a command starts:

- **From outside**, `docker inspect` gives the container's process, and `/proc`
  says whether its shell or something else has the terminal. The process must be
  in that container's cgroup: with Docker in a virtual machine or on another
  computer, the number is some other process here.
- **From inside**, a hook makes the prompt say how the last command ended:
  `app/shell/shrc` for `sh`, `ash` and `dash`, `app/shell/bashrc` for bash. It is
  passed in the environment and the shell writes it to the container's `/tmp`.
  It is not mounted: Docker Desktop may not see our folder.

Without the first, an `sh` cannot tell what was typed by hand. Both buttons then
stay enabled, Reload starts a new container, and closing says that it is not
known. Without the second, there are no exit codes. Code in the container can
fake a mark, which gets it a wrong label and nothing else.

`OWL_DOCKER=1 node --test test/sandbox.live.test.ts` runs this against real
containers.

---

## 5. What it does and does not protect against

**Protects against:** malicious or careless code *you chose to run* — an `npm
install` postinstall script, a `make` in a freshly cloned repo, a build tool
reading `~/.ssh/id_rsa` or `~/.aws/credentials`. This is the common, real threat.

**Does not protect against you.** Anything you can do, you can do in an
unsandboxed tab. A tab is not a boundary between you and yourself.

**Does not survive a bad profile.** Mounting `$HOME` as the folder provides
approximately nothing. The profile is the feature; the plumbing is easy.

**The `docker` group is root-equivalent on the host.** Anyone who can run
`docker` can mount `/` into a container and become root. That is a pre-existing
property of your machine, not something OwlShell introduces, and it does not
weaken the sandbox — the container has no Docker socket, no network by default,
and only `/work`. But it does mean sandboxed tabs are not a containment boundary
for OwlShell *itself*. Rootless Docker or Podman would close that gap at the
cost of setup.

---

## 6. The real cost: it is not your environment

A container has its own userland. `alpine` has no `git`, no `node`, none of your
tools, and none of your dotfiles. "Sandboxed shell" therefore means *a different
environment*, not your environment minus the secrets.

This is the friction that decides whether the feature gets used:

- Pick an image that matches the work — `node:22`, `python:3.12`, or your own.
- `HOME=/work` means shell history and config persist in the project folder
  between sessions, which recovers some comfort.
- Expect to maintain a personal image if you want this daily.

No amount of design settles whether that trade is worth it. Only use does.

---

## 7. Possible later

1. **Default sandboxing for remote sessions.** This serves the
   [blast radius](remote-control.md#blast-radius) goal directly: a compromised
   controlling device would reach a container, not the machine. Worth adopting
   as a rule when remote control lands.
2. **A suggested image** built from a small Dockerfile with common tools, so the
   first run is not `alpine` with nothing in it.
3. **Rootless Docker or Podman**, to drop the root daemon.
4. **Per-group persistent volumes**, so installed packages survive restarts.
