import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// A watcher with `immediate: true` runs while <script setup> is still being
// evaluated. Anything it reaches, however many calls down, must already have
// been declared by that point -- a `const` further down the file is still in
// its temporal dead zone, and touching it throws before the component has
// rendered once.
//
// The build cannot see this: Vite compiles the file without running it. It
// cost an evening once, so it is a test.

const DIR = path.join(import.meta.dirname, "..", "app", "renderer", "src");
const CALLED = /(^|[^.\w$])([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\(/g;

function scriptOf(file: string) {
  const m = fs.readFileSync(file, "utf8").match(/<script setup\b[^>]*>([\s\S]*?)<\/script>/);
  return m ? m[1].split("\n") : null;
}

interface Body { from: number; to: number }
interface Call { name: string; via: string[] }

// Every name declared at the top level of the script, and where.
function declarations(lines: string[]) {
  const fns = new Map<string, Body>();        // name -> { from, to }
  const vars = new Map<string, Body & { at: number }>();       // name -> line it becomes usable
  lines.forEach((line, i) => {
    const fn = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
    if (fn) {
      let to = i + 1;
      while (to < lines.length && lines[to] !== "}") to++;
      fns.set(fn[1], { from: i, to });
      return;
    }
    const v = line.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*(?:=>[^=]*)*)?=(?!>)/);
    if (!v) return;
    let to = i;
    // An arrow function spanning lines is a body we may have to follow into.
    if (/=>\s*{?\s*$/.test(line) || /\($/.test(line)) {
      while (to < lines.length && !/^(\}|\)|\};|\)\);|\}\);)/.test(lines[to + 1] || "")) to++;
    }
    vars.set(v[1], { at: i, from: i, to: Math.min(to + 1, lines.length - 1) });
  });
  return { fns, vars };
}

const namesIn = (text: string) => [...text.matchAll(CALLED)].map(m => m[2]);

// Everything reachable from a piece of code, following calls into whatever is
// declared at the top level of the same script.
function reach(start: string, { fns, vars }: ReturnType<typeof declarations>, lines: string[]) {
  const seen = new Set<string>(), out: Call[] = [];
  const queue: Call[] = namesIn(start).map(n => ({ name: n, via: [] }));
  for (const { name, via } of queue) {
    if (seen.has(name)) continue;
    seen.add(name);
    const where = fns.get(name) || vars.get(name);
    out.push({ name, via });
    if (!where) continue;
    const body = lines.slice(where.from, where.to + 1).join("\n");
    for (const next of namesIn(body)) queue.push({ name: next, via: [...via, name] });
  }
  return out;
}

test("nothing an immediate watcher reaches is declared further down the file", () => {
  const faults: string[] = [];
  let checked = 0;
  for (const file of fs.readdirSync(DIR, { recursive: true, encoding: "utf8" }).filter(n => n.endsWith(".vue"))) {
    const lines = scriptOf(path.join(DIR, file));
    if (!lines) continue;
    const decls = declarations(lines);

    lines.forEach((line, i) => {
      if (!/\bimmediate:\s*true\b/.test(line)) return;
      checked++;
      // The watcher runs as its own call completes, which is this line.
      let from = i;
      while (from > 0 && !/^watch(Effect)?\(/.test(lines[from])) from--;
      const body = lines.slice(from, i + 1).join("\n");

      for (const { name, via } of reach(body, decls, lines)) {
        const v = decls.vars.get(name);
        if (!v || v.at <= i) continue;        // not ours, or already declared
        const trail = via.length ? ` (through ${via.join(" -> ")})` : "";
        faults.push(`${file}: the immediate watcher at line ${from + 1} reaches ` +
                    `"${name}"${trail}, which is not declared until line ${v.at + 1}`);
      }
    });
  }
  assert.ok(checked > 3, `only ${checked} immediate watchers found: are the scripts still read?`);
  assert.deepEqual(faults, [], `\n${faults.join("\n")}\n`);
});
