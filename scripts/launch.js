#!/usr/bin/env node
// Launches Electron, and is honest about Chromium's sandbox.
//
// Electron refuses to start when chrome-sandbox is not root-owned and 4755.
// Passing --no-sandbox unconditionally would hide that for good, so this
// checks, says plainly what is off and how to fix it, and only then falls back.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
require("./askpass").ensure();
const helper = path.join(ROOT, "node_modules", "electron", "dist", "chrome-sandbox");
const binary = path.join(ROOT, "node_modules", "electron", "dist", "electron");
const PROFILE = "/etc/apparmor.d/owlshell-dev";
const RESTRICT = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";

const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };

// The SUID helper is one way in. It is not the way setup-apparmor.sh takes.
function suidHelper() {
  try {
    const s = fs.statSync(helper);
    return s.uid === 0 && (s.mode & 0o4000) !== 0;
  } catch {
    return false;
  }
}

// The other way: Chromium's namespace sandbox, which needs an unprivileged
// user namespace. Ubuntu 24.04 blocks those unless something grants it, and
// setup-apparmor.sh grants it to this binary by name.
function namespaceSandbox() {
  const restricted = (read(RESTRICT) || "0").trim() !== "0";
  if (!restricted) return true;
  const profile = read(PROFILE);
  return !!profile && profile.includes(binary) && profile.includes("userns");
}

function sandboxUsable() {
  if (process.platform !== "linux") return true;
  if (!fs.existsSync(helper)) return true;   // no helper at all: let Electron decide
  return suidHelper() || namespaceSandbox();
}

const args = [".", ...process.argv.slice(2)];
const ok = sandboxUsable();
if (!ok) {
  console.warn(
    "\n  Chromium's renderer sandbox is OFF for this run.\n" +
    "  Neither way in is available: chrome-sandbox is not root-owned with mode\n" +
    "  4755, and unprivileged user namespaces are blocked for this binary.\n" +
    "  Fix it once with:  sudo ./scripts/setup-apparmor.sh\n" +
    "  (Shell sandboxing of tabs is a separate feature and is unaffected.)\n");
  args.push("--no-sandbox");
}

const electron = spawn(require("electron"), args, { cwd: ROOT, stdio: "inherit" });
electron.on("exit", code => process.exit(code ?? 0));
