# Resource limits

An agent can start more builds and tests than the computer has room for. This
keeps some of the CPU, and of the memory if you like, for everything else.

**Status: built, for Linux.**

## What it does

**Settings → Limits**, for all local tabs together:

| Limit | At first | When it is reached |
|---|---|---|
| CPU | on, 90% | the tabs are slowed down, and nothing is stopped |
| Memory | off, 75% | the kernel ends a program in one of them, usually the biggest. The tab stays, and says so with a notification |
| Processes | off, 4000 | no more can be started. Threads count too |

The last two can end or stop work, so they are yours to turn on.

A changed number applies at once, to open tabs too. A tab that was opened while
every limit was off is not in the group, and has none until it is reopened.

## How it works

Each shell is started by `systemd-run --user --scope`, in one group of the
kernel's (a cgroup) that has the limits: `owlshell.slice`, or `owlshelldev.slice`
from a checkout. What the shell starts is in it too. No root is needed. OwlShell
itself is outside it.

- **systemd-run becomes the shell**, so the process id, the folder and the
  terminal are what they would have been.
- **It is tried once at the start.** Where it does not work, tabs open as they
  always did and Settings does not show the section. It needs cgroup v2, and a
  systemd that lets a user limit the CPU, memory and processes.
- **Each tab is a group within that one**, so the kernel says in which tab a
  program was ended.
- **`OOMPolicy=continue`**, or systemd would end the whole tab with it.
- **No swap while memory is limited.** The group would fill the swap first, and
  a computer that is swapping is slow for everybody.

## When a tab itself is killed

Not only a program can be ended: when the whole computer is short of memory,
systemd-oomd may end everything in a tab, its shell too. Such a tab stays, with
what it printed, and says that its shell was killed. **Open again** starts a new
shell in its folder, or goes on with an agent's conversation. This does not need
a limit to be on. A shell that you end yourself closes its tab, as always.

OwlShell knows it by the signal, SIGKILL, and not why it was sent. So it says
that memory may be the reason, and not that it was.

## What is not limited

- **Sandboxed tabs.** Docker starts those, outside our group.
- **SSH tabs and paired devices.** What runs there uses that computer. A shell a
  device opens here is limited like any other.
- **Windows.** Job Objects could do it. Not built.
- **The GPU.** A display that freezes while programs go on is not helped by this.

A group in a window of its own shares the limits, and they are changed in the
main window.
