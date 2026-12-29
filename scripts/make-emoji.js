#!/usr/bin/env node
// Writes app/renderer/src/features/groups/emoji-data.js: every emoji and the
// words that find it. Only needed again to take in a newer Unicode. The two packages it reads
// are not dependencies, so put them in a folder of their own and name it:
//
//   npm i --prefix /some/folder --ignore-scripts unicode-emoji-json emojilib
//   node scripts/make-emoji.js /some/folder
"use strict";
const fs = require("node:fs");
const path = require("node:path");

// Newer ones are left out: system fonts take a year or more to draw them, and
// until then they are an empty box.
const NEWEST = 16;

const from = process.argv[2];
if (!from) { console.error("usage: make-emoji.js <folder with the packages>"); process.exit(1); }
const read = f => JSON.parse(fs.readFileSync(path.join(from, "node_modules", f), "utf8"));
const groups = read("unicode-emoji-json/data-by-group.json");
const words = read("emojilib/dist/emoji-en-US.json");
const plain = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9+]+/g, " ").trim();

const out = groups.map(g => [g.name, g.emojis.filter(e => +e.emoji_version <= NEWEST).map(e => {
  const name = plain(e.name) || e.slug.replace(/_/g, " ");
  const has = new Set(name.split(" "));
  const more = new Set((words[e.emoji] || []).flatMap(w => plain(w).split(" ")).filter(w => w && !has.has(w)));
  return `${e.emoji}|${name}|${[...more].join(" ")}`;
})]);

const body = out.map(([label, lines]) => `  [${JSON.stringify(label)}, \`\n${lines.join("\n")}\n\`],\n`).join("");
fs.writeFileSync(path.join(__dirname, "../app/renderer/src/features/groups/emoji-data.js"),
`// Written by scripts/make-emoji.js; do not edit. One a line: emoji|name|other words.
// From unicode-emoji-json and emojilib, both MIT, (c) Mu-An Chiou.
export default [
${body}];
`);
console.log(out.reduce((n, [, l]) => n + l.length, 0), "emoji");
