import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// The type check holds both sides to types/ipc.ts, but it cannot see that a
// message there has nobody to answer it, or is answered twice.
const read = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "../app", f), "utf8");
const types = read("types/ipc.ts"), main = fs.readdirSync(path.join(import.meta.dirname, "../app/ipc")).map(f => read(`ipc/${f}`)).join("\n");

const every = (text: string, re: RegExp) => [...text.matchAll(re)].map(m => m[1]).sort();
const all = (text: string, re: RegExp) => [...new Set(every(text, re))];
const listed = (name: string) => {
  const body = types.match(new RegExp(`^export interface ${name} \\{\\n(.*?)^\\}`, "ms"))![1];
  return all(body, /^ {2}"([\w:]+)":/gm);
};

test("main answers every message the window can ask, and no other", () => {
  assert.deepEqual(every(main, /\.handle\("([\w:]+)"/g), listed("Asks"));
});

test("main listens for everything the window says, and nothing else", () => {
  assert.deepEqual(every(main, /ipcMain\.on\("([\w:]+)"/g), listed("Tells"));
});

test("main says what the window is told to expect", () => {
  assert.deepEqual(all(main, /\bsend\("([\w:]+)"/g), listed("Events"));
});

test("what is answered while locked is what the types say", () => {
  const open = all(main.match(/WHILE_LOCKED = new Set<.*?>\(\[(.*?)\]\)/s)![1], /"([\w:]+)"/g);
  const typed = all(types.match(/^export type WhileLocked = (.*);$/m)![1], /"([\w:]+)"/g);
  assert.deepEqual(open.filter(m => listed("Asks").includes(m)), typed);
});
