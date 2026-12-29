// What every release puts in Electron's resources/app: the app, and of
// node_modules only what the main process asks for. See deb.js and windows.js.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { builtinModules } = require("node:module");
const { importsOf } = require("./imports");

const ROOT = path.join(__dirname, "..");
const pkg = require("../package.json");
// Paths are matched with / in them, on every system.
const posix = p => p.split(path.sep).join("/");

// `to` is the folder resources/app, and `pty` the files of node-pty that this
// system loads.
function packApp(to, pty) {
  const copy = (from, rel, filter) =>
    fs.cpSync(path.join(ROOT, from), path.join(to, rel), { recursive: true, verbatimSymlinks: true, filter });

  const src = path.join(ROOT, "app/renderer");
  if (!fs.existsSync(path.join(src, "dist/index.html"))) throw new Error("run vite build first");
  copy("app", "app", f => path.dirname(f) !== src || path.basename(f) === "dist");
  // The rest of the dependencies are already inside the built page.
  for (const f of ["package.json", "LICENSE", "lib", ...pty]) {
    copy(`node_modules/node-pty/${f}`, `node_modules/node-pty/${f}`, p => !/\.(test\.js|map|pdb)$/.test(p));
  }
  // ssh2, the database drivers and what they need. Not ssh2's compiled parts:
  // they are optional, only make it faster, and are built for Node rather than for
  // Electron. Nor types, which are gone when the app runs.
  const packed = new Set();
  function pack(dep) {
    if (packed.has(dep) || dep.startsWith("@types/")) return;
    packed.add(dep);
    const from = path.join(ROOT, "node_modules", dep);
    copy(`node_modules/${dep}`, `node_modules/${dep}`, p =>
      !/^(test|examples|node_modules)$|(^|\/)build$/.test(posix(path.relative(from, p))));
    Object.keys(JSON.parse(fs.readFileSync(path.join(from, "package.json"), "utf8")).dependencies || {}).forEach(pack);
  }
  ["ssh2", "pg", "pg-cursor", "mariadb", "mongodb"].forEach(pack);
  // Of the SQL parser only the dialect that is used: with all of them it is 89 MB.
  for (const f of ["package.json", "LICENSE", "build/noql.js"]) copy(`node_modules/node-sql-parser/${f}`, `node_modules/node-sql-parser/${f}`);
  pack("big-integer");

  // Everything the main process asks for has to be in the package. Looked for by
  // path, since asking for it from in here would find the checkout's own copy.
  for (const f of fs.readdirSync(path.join(to, "app"), { recursive: true }).map(posix)) {
    if (!/\.[jt]s$/.test(f) || f.startsWith("renderer")) continue;
    for (const dep of importsOf(f, fs.readFileSync(path.join(to, "app", f), "utf8"))) {
      if (dep.startsWith(".")) continue;
      const top = dep.split("/").slice(0, dep.startsWith("@") ? 2 : 1).join("/");
      if (dep.startsWith("node:") || dep === "electron" || builtinModules.includes(top)) continue;
      if (!fs.existsSync(path.join(to, "node_modules", top))) throw new Error(`app/${f} needs ${top}, which is not packed`);
    }
  }
  const { name, version, description, main, desktopName } = pkg;
  fs.writeFileSync(path.join(to, "package.json"), JSON.stringify({ name, version, description, main, desktopName }, null, 2));
}

// Electron as it is in node_modules, without its default app, and with one
// language: Chromium falls back to it.
function electronFilter(f) {
  const rel = posix(path.relative(path.join(ROOT, "node_modules/electron/dist"), f));
  return rel !== "resources/default_app.asar" && (!/^locales\/./.test(rel) || rel === "locales/en-US.pak");
}

// The build time makes every build newer than the last.
const stamp = () => new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);

module.exports = { ROOT, pkg, packApp, electronFilter, stamp };
