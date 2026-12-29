#!/usr/bin/env node
// Builds an installable package for Ubuntu and Debian:  npm run release:deb
//
// Only what is already here is used -- the Electron in node_modules and
// dpkg-deb -- so a release needs no network and no packaging framework.
"use strict";
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { ROOT, pkg, packApp, electronFilter, stamp: now } = require("./app");
const OUT = path.join(ROOT, "dist");
const TREE = path.join(OUT, "deb");
const HOME = "usr/lib/owlshell";
const NAME = "owlshell";             // also desktopName in package.json
const { version, description } = pkg;

if (process.platform !== "linux") { console.error("A .deb can only be built on Linux."); process.exit(1); }
const at = (...p) => path.join(TREE, ...p);
const write = (rel, text, mode = 0o644) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
  fs.chmodSync(at(rel), mode);
};
const copy = (from, rel, filter) =>
  fs.cpSync(path.join(ROOT, from), at(rel), { recursive: true, verbatimSymlinks: true, filter });

fs.rmSync(TREE, { recursive: true, force: true });

// ---- the program
// Electron runs whatever is in resources/app, and counts as an installed app
// because its binary is no longer called "electron".
copy("node_modules/electron/dist", HOME, electronFilter);
fs.renameSync(at(HOME, "electron"), at(HOME, NAME));
packApp(at(HOME, "resources/app"), ["build/Release/pty.node"]);

// ---- the desktop
write(`usr/share/applications/${NAME}.desktop`, `[Desktop Entry]
Type=Application
Name=OwlShell
GenericName=Terminal
Comment=A terminal with groups, tabs and a Run button
Exec=/${HOME}/${NAME}
Icon=${NAME}
Terminal=false
Categories=System;TerminalEmulator;
Keywords=terminal;shell;console;command;
StartupNotify=true
StartupWMClass=${NAME}
`);
for (const f of fs.readdirSync(path.join(__dirname, "icons"))) {
  copy(`packaging/icons/${f}`, `usr/share/icons/hicolor/${path.basename(f, ".png")}/apps/${NAME}.png`);
}
fs.mkdirSync(at("usr/bin"), { recursive: true });
fs.symlinkSync(`../lib/${NAME}/${NAME}`, at("usr/bin", NAME));

// ---- Chromium's sandbox
// Ubuntu denies it the user namespace it needs unless a profile grants one.
// See docs/architecture.md; the installed app never runs with --no-sandbox.
write(`etc/apparmor.d/${NAME}`, `abi <abi/4.0>,
include <tunables/global>

profile ${NAME} /${HOME}/${NAME} flags=(unconfined) {
  userns,
  include if exists <local/${NAME}>
}
`);

// ---- the package
// Every build is newer than the last, so installing one always replaces what is there.
const stamp = now();
const full = `${version}+${stamp}`;
const arch = execFileSync("dpkg", ["--print-architecture"], { encoding: "utf8" }).trim();

for (const f of execFileSync("find", [TREE, "-type", "d"], { encoding: "utf8" }).trim().split("\n")) fs.chmodSync(f, 0o755);
execFileSync("chmod", ["-R", "go-w", TREE]);
const kb = execFileSync("du", ["-sk", TREE], { encoding: "utf8" }).split("\t")[0];

write("DEBIAN/control", `Package: ${NAME}
Version: ${full}
Architecture: ${arch}
Maintainer: OwlMobile Studio <quantm@owlmobile.net>
Installed-Size: ${kb}
Section: utils
Priority: optional
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libgbm1, libasound2t64 | libasound2, libatspi2.0-0t64 | libatspi2.0-0, libsecret-1-0, libnotify4, xdg-utils
Homepage: https://github.com/OwlMobile-Studio/OwlShell
Description: ${description}
`);
write("DEBIAN/conffiles", `/etc/apparmor.d/${NAME}\n`);
write("DEBIAN/postinst", `#!/bin/sh
set -e
if [ "$1" = configure ]; then
  if command -v apparmor_parser >/dev/null && [ -d /sys/kernel/security/apparmor ]; then
    apparmor_parser -r -W /etc/apparmor.d/${NAME} || echo "OwlShell: could not load its AppArmor profile, so it may not start." >&2
  fi
fi
`, 0o755);
write("DEBIAN/prerm", `#!/bin/sh
set -e
if [ "$1" = remove ] && command -v apparmor_parser >/dev/null; then
  apparmor_parser -R /etc/apparmor.d/${NAME} 2>/dev/null || true
fi
`, 0o755);

const file = path.join(OUT, `${NAME}_${full}_${arch}.deb`);
execFileSync("dpkg-deb", ["--root-owner-group", "-Zgzip", "-z6", "--build", TREE, file], { stdio: "inherit" });
fs.rmSync(TREE, { recursive: true, force: true });
const rel = path.relative(ROOT, file);
console.log(`\n${rel}  ${(fs.statSync(file).size / 1048576).toFixed(0)} MB\nInstall it with:  sudo apt install ./${rel}`);
