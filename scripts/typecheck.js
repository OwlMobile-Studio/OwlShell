#!/usr/bin/env node
// Checks the types of the main process, the window and the tests, all at once:
//   npm run typecheck
const { spawn } = require("node:child_process");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const check = (tool, project) => new Promise(done => {
  spawn(process.execPath, [require.resolve(tool), "-p", project, "--pretty", String(!!process.stdout.isTTY)],
        { cwd: ROOT, stdio: "inherit" })
    .on("error", e => { console.error(e.message); done(1); })
    .on("exit", code => done(code ?? 1));
});

Promise.all([
  check("typescript/bin/tsc", "tsconfig.main.json"),
  check("typescript/bin/tsc", "tsconfig.test.json"),
  check("vue-tsc/bin/vue-tsc.js", "tsconfig.window.json"),
]).then(codes => { process.exitCode = codes.some(Boolean) ? 1 : 0; });
