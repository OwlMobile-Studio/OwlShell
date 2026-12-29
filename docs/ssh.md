# SSH servers

Keep a list of your servers, choose one, and get a tab with a shell on it.

**Status: steps 1 and 2 of the [build order](#6-build-order) are built**, and
checked on Linux: the list, connecting, Reconnect, and remembering passwords and
passphrases. On Windows both are remembered too: a password checked with its own
OpenSSH 9.5 against a real server (`npm run test:ssh`, see `.env.ssh.example`),
and a key's passphrase by hand in the app (2026-12-27). The code is in `app/servers.ts`,
`app/secrets.ts`, `app/askpass/`, and `connect()` in `app/sessions.ts`.

This is separate from [remote control](remote-control.md). That reaches your
own PCs, which run OwlShell, through your relay. This reaches any machine that
runs `sshd`, directly, and needs nothing installed there.

---

## 1. What it does

- **Manage servers:** add, edit, duplicate and remove. Search by name.
- **Choose one to connect to:** it opens as a tab in the current group.
- **Three ways to sign in**, chosen per server:

| Method | What is kept | Notes |
|---|---|---|
| **Private key** | The path to the key file, never its contents | The default. If the key has a passphrase, it is treated like a password |
| **SSH agent** | Nothing | Uses keys the agent already holds |
| **Password** | The password, encrypted, on this device only | Typed the first time, then remembered |

### A server

| Field | Required | Default |
|---|---|---|
| Name | yes | |
| Host | yes | |
| User | yes | your user name here |
| Port | | 22 |
| Sign in with | yes | private key |
| Key file | for a key | set on each device, never synced |
| Folder to start in | | the server's own |
| Jump host | | none |

The logins belong to your servers. OwlShell itself still has no accounts.

---

## 2. How it connects

**Decision: run the system's own `ssh` on a PTY.** It is the approach
[sandboxed tabs](sandbox.md#2-how-it-works) take with `docker`: only the
program that is launched differs, and tabs, groups and xterm.js do not change.

```
ssh -p <port> -l <user> -i <key> -o IdentitiesOnly=yes -- <host>
```

| Rejected | Why |
|---|---|
| A JavaScript SSH library (`ssh2`) for the **terminal** | A crypto dependency, which the [principles](README.md#principles) rule out, and it would ignore `~/.ssh/config`. Still rejected here; `ssh2` was later taken on for files only, see [section 7](#7-files-on-a-server-sftp) |
| `sshpass` for passwords | One more program to install, and there is a supported way without it |

What this gives for free: `~/.ssh/config`, `known_hosts`, agents, hardware keys
and jump hosts all behave as they do in any terminal. Windows 10 and later ship
an OpenSSH client; if `ssh` is missing, say so instead of failing oddly.

---

## 3. Passwords and keys stay on this device

**Decision: type a password once, and this device remembers it.** It is never
synced, so each device asks once for itself. A private key is put on each machine
by you, and OwlShell only remembers where it is.

- The first connection asks for the password. It is kept once it has worked, so
  a mistyped one is not.
- Later connections do not ask. If the server refuses the saved password, it is
  tried once, then asked for again and replaced.
- **Forget password** on each server. Removing a server forgets it as well.
- A key's contents are never read, copied or shown. Only its path is kept,
  typed or chosen with **Browse…**, which opens in `~/.ssh`.
- ssh refuses a key that others can use, so the form says who can, and offers
  **Fix permissions…**. main asks before it changes anything: on Linux the mode
  becomes `600`; on Windows only your account keeps it, and it stops taking its
  permissions from the folder. Windows is asked by SID, the same in every
  language, with the path in the environment of PowerShell and never in its
  command. Only who may use the key is looked at. `app/keyfile.ts`.
- Losing OwlShell's settings costs typing passwords again, and never a key.

### Keeping it safe

1. **Encrypted with Electron's `safeStorage`**, which uses the system's keyring,
   in a file of its own with mode `0600`. Never in `settings.json`.
2. **No keyring, no saving.** On Linux without one, `safeStorage` falls back to
   `basic_text`, whose key is the same for everyone. Check
   `getSelectedStorageBackend()`, say why, and ask each time instead.
3. **Never in arguments, the environment or a log.** Other programs can read
   those.
4. **Never sent back to the renderer.** It can set or forget a password and
   learn that one is saved, not read it.
5. **Behind the master PIN as well**, when that is on. See
   [app-lock.md](app-lock.md).

`ssh` does not take a password as an option. It asks a helper program, named in
`SSH_ASKPASS` with `SSH_ASKPASS_REQUIRE=force` (OpenSSH 8.4 and later). The
helper gets the password from the main process over a private socket, with a
token that works once.

**The trap:** with `force`, *every* question goes to that helper, including
"is this host key right?" and a jump host's own password prompt. The helper must
recognise the question and pass anything else on to the person. It must never
answer one it does not know, and never give one server's password to another.

**How it is built:**

- The helper asks in the tab, through `/dev/tty`, whatever OwlShell does not
  answer. So a host key or a one-time code looks as it always did.
- Only a question that matches this server's `user@host` or key path word for
  word is answered, and only when it comes from the tab's own `ssh`. A jump host
  is a second `ssh` process, so it gets nothing even under the same name. Its
  password is typed each time.
- The token lasts until `ssh` has signed in or ended, and each secret is handed
  out once in that time. Asked again, the saved one was wrong: it is deleted, so
  that repeated tries do not get you locked out.
- What you typed is saved only when `ssh` says it has signed in, through
  `LocalCommand`. **A `LocalCommand` of your own in `~/.ssh/config` does not run
  in these tabs**, unless the server signs in with the agent.
- A secret is stored with the address or key it was for. Edit those, and it is
  dropped.
- Chromium can fall back to its fixed key even when there is a keyring, if that
  will not open. What it encrypts then starts with `v10`, and is not saved.

**On Windows** the same, with three differences, each checked with Windows' own
OpenSSH:

- `SSH_ASKPASS` is `askpass.exe`, built from `askpass.c` by `npm run build:askpass`
  with the C++ tools of Visual Studio. `npm run release:windows`, `npm start` and
  `npm run dev` build it only when it is missing or `askpass.c` is newer. A `.cmd`
  would not do: cmd.exe cuts the question at its first line break, and could run
  what a hostile server put in it. The program uses only Windows itself and
  hands its command line on unchanged, so the question is never parsed by a
  shell. Without it, the server dialog says why nothing is saved.
- The helper asks in the tab through the console, `CONIN$` and `CONOUT$`, read
  raw so that a secret is not shown.
- `ssh` runs `LocalCommand` through cmd.exe, so it is `"%%SSH_ASKPASS%%"`.
  There is no `/proc`: `askpass.exe` says its parent and the one above, and
  "signed in" counts only when the one above the shell is the tab's own `ssh`.
  As everywhere, the token is what lets a question in at all.

### Across devices

If [settings sync](roadmap.md) is built, the list can go with it: name, host,
port, user, jump host, folder and how to sign in. **Passwords, keys and key paths
do not.** On another device, a server with a password asks for it once, and one
with a key says "Choose a key on this device".

---

## 4. Rules for connecting

- **Host keys are always checked.** The first connection shows the fingerprint
  and asks. A changed key stops the connection. There is no setting to turn this
  off, and `StrictHostKeyChecking=no` is never passed.
- **Fields are not options.** Arguments are an array, never a shell string. A
  host or user starting with `-` is refused, since `-oProxyCommand=…` would run
  a program here.
- **Agent forwarding is off.** With it on, whoever controls the server can use
  your keys while you are connected.
- **Main builds the command.** The renderer names a saved server, not a command
  line, as it already names a group and not a folder.
- **Not from a sandboxed group.** The connection would run outside the sandbox
  the group promises.
- **Not for a paired device.** Another PC controlling this one must not be able
  to list the servers or open one.

---

## 5. In the interface

- A **Servers** dialog: the list, a search box, and add, edit, remove. Enter
  connects, as Enter runs a command in the Run dialog.
- Servers are in the **menu next to `+`**, with the agents: the five used last,
  then **All servers…**, which opens the dialog. So does `Ctrl+Shift+S`, and
  `Ctrl+K` finds servers after open tabs. Not a button of its own, since the
  strip has four already, and not in the sidebar, since a server is a tab in a
  group and holds none itself.
- The tab has a server icon, and a bar above the terminal says `user@host`, which can be
  selected and copied. Typing a command into the
  wrong machine is the mistake to design against.
- **When the connection drops** (`ssh` exits with 255), **the tab stays**, with what it printed and a
  **Reconnect** button. Nothing reconnects by itself.
  Logging out closes the tab, as in any shell.
- Closing the app counts an SSH tab among what is running.

**Not available in these tabs:** Files, git, Run, typing suggestions and the
failed mark. They all read this computer, or need OwlShell's hook in the shell.
The buttons should be absent, not broken.

---

## 6. Build order

1. **Done. The list and connecting**, with all three ways to sign in: the dialog, the
   tab badge, Reconnect. A password was typed in the tab each time.
2. **Done, on Linux. Remembering passwords and passphrases**, with everything in section 3.
3. **Hosts from `~/.ssh/config`**, listed beside saved ones and read only.
4. **Syncing the list**, only if settings sync is built.

**Done when** a server can be added, chosen and used with each of the three
methods, on Linux and on Windows, and these all hold:

- A changed host key stops the connection.
- After the first time, a password is not asked for again on that device.
- A wrong saved password is tried once, then asked for.
- A saved password appears in no argument, environment, log or settings file.
- Without a keyring nothing is saved, and the app says so.
- A host of `-oProxyCommand=touch /tmp/x` is refused, and runs nothing.
- What is sent to another device holds no password, key or key path.

---

## 7. Files on a server (SFTP)

**Decision: `ssh2` for files, and the system's `ssh` for the terminal.**
Reversing half of [section 2](#2-how-it-connects), knowingly.

Multiplexing was the obvious way to avoid a second SSH implementation: let the
file side ride the connection the tab already made. Windows OpenSSH does not
implement it -- connection sharing was only ever built on Unix sockets -- and
OwlShell runs on Windows. That left a persistent `sftp` subprocess, whose
listings mean parsing `ls -l` output across GNU and BSD servers, or `ssh2`,
whose listings arrive structured. `ssh2` won on the strength of that one
difference.

What the reversal costs, stated plainly:

- A crypto dependency, against the principle. Narrowed, not excused: it is
  reached only for files, never for a shell, and the terminal still runs the
  system's `ssh`.
- `~/.ssh/config` is not read. `ProxyCommand`, `Match`, `IdentityAgent` and
  per-host overrides apply to the tab and not to its files.

Two rules keep the file side from being a weaker way in than the tab:

- **The host key is checked against `known_hosts`, and an unknown host is
  refused.** There is no trust on first use here. The tab already does that,
  through `ssh` with `StrictHostKeyChecking=ask`, and writes the answer down;
  a second home-made path to that decision is a second chance to get it wrong.
  A key that does not match what is on file is refused as interference, and a
  revoked one as revoked. See `app/knownhosts.ts`.
- **Nothing is ever asked for.** A password or passphrase is used only if it is
  already saved. Otherwise there are no files until you open a tab, which asks
  in the place a person is actually looking.

Both mean file access can only ever be narrower than the tab's, never wider.

| Not supported | Why |
|---|---|
| Jump hosts | The jump's own key and sign-in are a second thing to get right; refused outright rather than half-built |
| Anything but text and pictures | Reading brings the file itself. No hex. A picture comes as it is, up to 20 MB, and the window draws it: nothing over there makes it smaller |
| Servers where nothing is saved | Including Windows without `askpass.exe`, see [section 3](#3-passwords-and-keys-stay-on-this-device), so only an agent or a key with no passphrase works |
| Git status in the explorer | Reading a repository over there is a command run over there, which is a different thing |

Saving is the same bargain as a local file: the version you opened is named,
and a save onto someone else's change comes back refused. Two differences.
SFTP counts in whole seconds, so two writes inside one second cannot be told
apart. And plain SFTP rename refuses to replace a file that is there, so
OpenSSH's own one-step rename is used where the server has it, falling back to
unlink-then-rename where it does not -- but never after a server that *has* it
has refused, which would destroy the file being saved.

One connection per server, opened when first wanted and dropped after five
idle minutes. It runs in a process of its own, which goes with it.

### 7a. Two panes, and copying between them

**Decision: a server's explorer may show this computer's files beside it, in
the same tab.** Local on the left, the server on the right, a drag handle
between them, off until asked for.

Not the group split. That one, `Ctrl+Shift+D`, puts a whole *group* in the
other half of the window, and a group is a group: a server's files and this
computer's are two places in one piece of work, not two pieces of work. The
pane is `shared/PanelEdge.vue`, which four views already use, and both sides
are the same `FilesPane`: it already reads either place, since a tab opened
from a server browses that server instead of a folder here.

What may be copied, and how it is asked for:

| | How | Replaces anything there |
|---|---|---|
| One file, up | The upload button, or dragged from either pane or from the desktop | No |
| One file, down | The download button on its row, which asks where. Right-click, "Download to Downloads", which asks nothing and takes a free name, `a (1).txt`. Dragged onto the left pane | No |
| A folder, up | **Right-click it in the left pane: "Upload this folder into &lt;where the other pane is&gt;".** Only from the two-pane view | No |
| A folder, down | Not built | — |
| Anything, server to server | Not built | — |

Four rules behind that table.

**A drag carries one file and no more.** A folder dropped on a pane says to use
the menu instead. Dragging is for the thing in front of you; a folder is a
quantity, and a quantity should be counted and named before it is sent, not
started by a gesture that can slip.

**A drop lands in the folder under the pointer.** That is the folder row it is
over, or the folder that the file under it sits in, and only off the rows is it
the folder the pane is showing. The one it would land in is lit up while the
file is over it. Dragged from the desktop it is the same.

**A folder upload is asked for in the place it lands.** The menu item names the
folder shown on the right at that moment, so the question is "this folder, into
that one" and not "upload, and hope". It is not on the upload button, which
asks the system for files and has no second pane to mean anything by.

**Nothing is ever replaced.** A single file is opened with `wx` and the server,
not a check here, is what refuses it. A folder upload keeps that bargain by
refusing before it starts if something of that name is already there, so there
is no merging to reason about and no half-replaced tree to undo.

What a folder upload carries:

- Everything in it, including names beginning with a dot. Whether hidden files
  are *shown* is a view preference and must not change what a copy contains.
- Not `.git`. Both listings already leave it out, for the reason given in
  `files.ts`: git's own storage is not content. A copy that disagrees with the
  pane it was started from would be the surprise, not the omission.
- Not symbolic links, which are counted and reported rather than followed.
  Following one leads out of the folder, or around in a circle.

How it behaves: the files and the bytes are counted first and said, as a
worktree says its size before it is made. Then one job, one progress bar, which
cancels. A cancelled or failed upload leaves what had already been written --
there is no undo over SFTP -- and says where it stopped.

---

## 8. Still open

- On Windows, a password through PAM, `(user@host) Password:`, is built as on
  Linux but not yet tried against a server.

**Left out for now:** folders or tags for servers, since search is enough; a
default server for a group, since `+` would then type into another machine;
pasting images; port forwarding, and running one command on several servers.
Reading and editing files over SFTP is section 7, and copying them between
this computer and a server is section 7a; copying them from one server to
another is not built.
