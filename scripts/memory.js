#!/usr/bin/env node
// How much memory a running OwlShell takes, the installed one and the one run
// from this checkout each on their own. What runs in the tabs is left out: it
// is not OwlShell's, and is usually far bigger. Linux only.
//
// The figure is PSS, which splits memory shared between processes among them.
// Adding up the more familiar RSS would count Chromium several times over.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const APPS = {
  "/usr/lib/owlshell/owlshell": "OwlShell",
  [path.join(__dirname, "..", "node_modules", "electron", "dist", "electron")]: "OwlShell (dev)",
};
const PARTS = [
  ["Windows and terminals", /--type=renderer/],
  ["Graphics", /--type=gpu-process/],
  ["Networking", /--utility-sub-type=network\./],
  ["Chromium helpers", /--type=/],
  ["Main process", /^/],
];

function processes() {
  const all = new Map();
  for (const d of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
      const parent = +stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1];
      const args = fs.readFileSync(`/proc/${d}/cmdline`, "utf8").replaceAll("\0", " ").trim();
      all.set(+d, { pid: +d, parent, args, file: args.split(" ")[0] });
    } catch { /* gone already */ }
  }
  return all;
}

// In MB, or null if it may not be read.
function pss(pid) {
  try { return +/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))[1] / 1024; }
  catch { return null; }
}

function report(root, all) {
  const kids = p => [...all.values()].filter(x => x.parent === p.pid);
  const sizes = new Map(PARTS.map(([name]) => [name, 0]));
  let total = 0, missed = 0;
  // Only through OwlShell's own processes, so a shell and all below it is
  // skipped, another OwlShell started from a tab included.
  (function add(p) {
    const mb = pss(p.pid);
    if (mb === null) missed++;
    else {
      const [name] = PARTS.find(([, re]) => re.test(p.args));
      sizes.set(name, sizes.get(name) + mb);
      total += mb;
    }
    kids(p).filter(k => k.file === root.file).forEach(add);
  })(root);

  const tabs = kids(root).filter(k => k.file !== root.file).length;
  const line = (name, mb) => console.log(`  ${name.padEnd(24)}${mb.toFixed(0).padStart(5)} MB`);
  console.log(`\n${APPS[root.file]}, ${tabs} shell${tabs === 1 ? "" : "s"} open`);
  for (const [name, mb] of [...sizes].sort((a, b) => b[1] - a[1])) line(name, mb);
  line("Total", total);
  if (missed) console.log(`  ${missed} of its processes could not be read, so the total is too low.`);
}

if (process.platform !== "linux") {
  console.error("This reads /proc, so it only works on Linux.");
  process.exit(1);
}
const all = processes();
const roots = [...all.values()].filter(p => APPS[p.file] && !p.args.includes("--type=")
  && all.get(p.parent)?.file !== p.file);
if (!roots.length) console.log("OwlShell is not running.");
for (const r of roots) report(r, all);
