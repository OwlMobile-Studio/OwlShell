#!/usr/bin/env node
// Runs Vite and Electron together, so the renderer hot-reloads while the main
// process keeps the sessions it already started. No extra dependency: this is
// the whole of what `concurrently` would have been used for.
const { spawn } = require("node:child_process");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
require("./askpass").ensure();
const URL = "http://localhost:5173";
const run = (cmd, args, env) =>
  spawn(cmd, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" });

const vite = run("npx", ["vite", "--port", "5173", "--strictPort"]);
let electron = null;
let done = false;

const stop = code => {
  if (done) return;
  done = true;
  vite.kill();
  electron?.kill();
  process.exit(code ?? 0);
};

// Wait for the dev server to answer before starting Electron, so the window
// does not open on a connection error.
(async function waitThenStart() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(URL, { method: "HEAD" });
      if (r.ok || r.status === 404) break;
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 150));
  }
  if (done) return;
  electron = run(process.execPath, [path.join(__dirname, "launch.js")], { OWL_DEV: URL });
  electron.on("exit", stop);
})();

vite.on("exit", stop);
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
