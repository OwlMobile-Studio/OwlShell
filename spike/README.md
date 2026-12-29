# Phase 0 — PTY spike

One window, one shell, one xterm.js pane. It exists to answer four questions
before any real code is written, and then to be deleted.

    npm install
    npm start

## What it must prove

1. `node-pty` loads under Electron on **Linux and Windows**.
2. Keystrokes reach the shell and output renders.
3. The **WebGL** renderer is active — the status bar says which one you got.
   `canvas (fallback)` on the Windows box is a finding, not a detail.
4. Resize propagates: drag the window, confirm the size readout tracks and that
   a full-screen program reflows.

## Test on both machines

| | Linux | Windows |
|---|---|---|
| Interactive program | `vim`, `htop` | `notepad` won't do — try a full-screen console program |
| Heavy output | `yes \| head -100000`, `git log` | `dir /s`, a long `Get-ChildItem -Recurse` |
| **Interrupt** | start `yes`, press Ctrl+C | same — this path differs by OS |

The interrupt is the one to watch. On Linux it is `SIGINT` to the process; on
Windows there are no POSIX signals and it is `0x03` written into the PTY. The
translation is in `main.js`; if Ctrl+C fails on one platform it will fail the
same way in the real app.

## Not in scope

No tabs, no groups, no sidebar, no persistence, no remote anything. Those start
in Phase 1 against `mockup/index.html`.
