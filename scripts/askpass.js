#!/usr/bin/env node
// Builds app/askpass/askpass.exe from askpass.c, with the C++ tools of Visual
// Studio:  npm run build:askpass
//
// Windows only. Without it nothing is saved for SSH there, and ssh asks in the
// tab by itself. The .exe is built, never kept in git. Everything else builds
// it only when it is not there or askpass.c is newer: see needed().
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DIR = path.join(__dirname, "..", "app", "askpass");
const SRC = path.join(DIR, "askpass.c"), OUT = path.join(DIR, "askpass.exe");

function build() {
  if (process.platform !== "win32") throw new Error("askpass.exe is only for Windows.");
  const vswhere = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!fs.existsSync(vswhere)) throw new Error("Visual Studio was not found. Install its C++ tools (Desktop development with C++).");
  const vs = execFileSync(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"],
    { encoding: "utf8" }).trim().split(/\r?\n/)[0];
  if (!vs) throw new Error("Visual Studio has no C++ tools. Add Desktop development with C++ in its installer.");
  const vcvars = path.join(vs, "VC", "Auxiliary", "Build", process.arch === "arm64" ? "vcvarsarm64.bat" : "vcvars64.bat");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "owl-askpass-"));
  try {
    // No C runtime: only kernel32, and our own entry point. See askpass.c.
    const cl = `cl /nologo /O1 /GS- /W4 /WX /Fo"${tmp}\\\\" "${SRC}" /link /NODEFAULTLIB /ENTRY:start /SUBSYSTEM:CONSOLE kernel32.lib /OUT:"${OUT}"`;
    execFileSync("cmd.exe", ["/d", "/s", "/c", `"call "${vcvars}" >nul && ${cl}"`], { stdio: ["ignore", "inherit", "inherit"], windowsVerbatimArguments: true,
        // vcvars asks vswhere too, by name.
        env: { ...process.env, PATH: `${path.dirname(vswhere)};${process.env.PATH}` } });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return OUT;
}

// Not there, or older than what it is built from.
function needed() {
  try { return fs.statSync(OUT).mtimeMs < fs.statSync(SRC).mtimeMs; } catch { return true; }
}

// For a release: built when needed, and a release without it is no release.
function current() {
  if (needed()) build();
  return OUT;
}

// For a run from a checkout: built when needed. Without Visual Studio OwlShell
// still starts, and says in the server dialog why nothing is saved.
function ensure() {
  if (process.platform !== "win32" || !needed()) return;
  try { build(); }
  catch (e) { console.warn(`OwlShell: SSH passwords will not be saved. ${e.message}`); }
}

module.exports = { build, current, ensure, OUT };
if (require.main === module) {
  const out = build();
  console.log(`${path.relative(process.cwd(), out)}  ${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
}
