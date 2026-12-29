#!/usr/bin/env node
// Builds OwlShell for Windows, as a folder to unzip anywhere:  npm run release:windows
//
// As with the .deb, only what is already here is used -- the Electron in
// node_modules and the tar.exe that comes with Windows -- so a release needs no
// network and no packaging framework. There is no installer: OwlShell.exe runs
// from wherever the folder is.
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { ROOT, pkg, packApp, electronFilter, stamp } = require("./app");

if (process.platform !== "win32") { console.error("The Windows build can only be made on Windows."); process.exit(1); }
const arch = process.arch;                 // node-pty has prebuilt parts for x64 and arm64
const OUT = path.join(ROOT, "dist");
const NAME = `OwlShell-win32-${arch}`;
const TREE = path.join(OUT, NAME);
const prebuilt = `prebuilds/win32-${arch}`;
if (!fs.existsSync(path.join(ROOT, "node_modules/node-pty", prebuilt))) throw new Error(`node-pty has nothing built for win32-${arch}`);

fs.rmSync(TREE, { recursive: true, force: true });

// ---- the program
// Electron runs whatever is in resources/app. Named OwlShell.exe, it is what
// Task Manager and the taskbar say.
fs.cpSync(path.join(ROOT, "node_modules/electron/dist"), TREE, { recursive: true, filter: electronFilter });
fs.renameSync(path.join(TREE, "electron.exe"), path.join(TREE, "OwlShell.exe"));
// What ssh starts to ask a question, built when askpass.c changed: see
// app/askpass/askpass.c. npm run build:askpass builds it in any case.
require("../scripts/askpass").current();
const app = path.join(TREE, "resources/app");
// ConPTY: conpty.node, and the conpty.dll and OpenConsole.exe beside it.
packApp(app, [prebuilt]);
// The window's icon. Windows has no .desktop file to name one.
fs.cpSync(path.join(__dirname, "icons/256x256.png"), path.join(app, "packaging/icons/256x256.png"));

// ---- the zip
// Windows' own tar is bsdtar, which writes a zip; the tar of Git Bash does not.
const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const file = path.join(OUT, `OwlShell-${pkg.version}+${stamp()}-win32-${arch}.zip`);
execFileSync(tar, ["-a", "-c", "-f", file, NAME], { cwd: OUT, stdio: "inherit" });
const rel = path.relative(ROOT, file);
console.log(`\n${rel}  ${(fs.statSync(file).size / 1048576).toFixed(0)} MB
Unzip it anywhere and start OwlShell.exe. To try it without unzipping:  ${path.relative(ROOT, path.join(TREE, "OwlShell.exe"))}`);
