// Phase 0 spike: one window, one PTY, one xterm.js pane.
// Proves the stack on Linux and Windows. Not the app; throw it away.
const { app, BrowserWindow, ipcMain } = require("electron");
const pty = require("node-pty");
const path = require("node:path");
const fs = require("node:fs");

// --- shell selection, per docs/architecture.md "Platform notes"
function onPath(cmd) {
  const dirs = (process.env.PATH || "").split(path.delimiter);
  return dirs.some(d => { try { return fs.statSync(path.join(d, cmd)).isFile(); } catch { return false; } });
}
function defaultShell() {
  if (process.platform !== "win32") return process.env.SHELL || "/bin/bash";
  for (const c of ["pwsh.exe", "powershell.exe"]) if (onPath(c)) return c;
  return process.env.COMSPEC || "cmd.exe";
}

let shell = null; // the single PTY for this spike

function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 680,
    backgroundColor: "#171613",
    title: "OwlShell spike",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,   // renderer never touches Node
      nodeIntegration: false,   // terminal output is hostile input
    },
  });
  win.loadFile("index.html");

  ipcMain.handle("pty:spawn", (_e, { cols, rows }) => {
    if (shell) return shell.info;
    const file = defaultShell();
    const proc = pty.spawn(file, [], {
      name: "xterm-256color",
      cols, rows,
      cwd: app.getPath("home"),
      env: process.env,
      // useConpty is deliberately unset: deprecated, and ConPTY is the only
      // Windows backend worth having.
    });
    proc.onData(d => { if (!win.isDestroyed()) win.webContents.send("pty:data", d); });
    proc.onExit(({ exitCode, signal }) => {
      if (!win.isDestroyed()) win.webContents.send("pty:exit", { exitCode, signal });
      shell = null;
    });
    shell = { proc, info: { file, pid: proc.pid, platform: process.platform } };
    return shell.info;
  });

  ipcMain.on("pty:write", (_e, data) => shell?.proc.write(data));
  ipcMain.on("pty:resize", (_e, { cols, rows }) => {
    try { shell?.proc.resize(cols, rows); } catch { /* raced with exit */ }
  });

  // Interrupt. On Linux this is a signal; on Windows there are no POSIX
  // signals and it must be written into the PTY as a byte. The translation
  // lives on the host side so the API above stays uniform.
  ipcMain.on("pty:interrupt", () => {
    if (!shell) return;
    if (process.platform === "win32") shell.proc.write("\x03");
    else { try { process.kill(shell.proc.pid, "SIGINT"); } catch { shell.proc.write("\x03"); } }
  });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => { shell?.proc.kill(); app.quit(); });
