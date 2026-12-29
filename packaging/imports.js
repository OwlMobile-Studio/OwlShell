// What a file of the main process asks for: require(), import and import().
// Types are taken out first, so an `import type`, which is gone when the app
// runs, does not count.
"use strict";
const { stripTypeScriptTypes } = require("node:module");

const FORMS = [
  /\b(?:require|import)\(\s*["']([^"']+)["']\s*\)/g,
  /^\s*(?:import|export)\b(?:[^"';]*\bfrom)?\s*["']([^"']+)["']/gm,
];

function importsOf(file, text) {
  const code = /\.[cm]?ts$/.test(file) ? stripTypeScriptTypes(text) : text;
  return FORMS.flatMap(re => [...code.matchAll(re)].map(m => m[1]));
}

module.exports = { importsOf };
