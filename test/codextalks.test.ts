import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { codexKept, justWritten, madeAt, pick } from "../app/codextalks.ts";
import { readTalk, resumeLine, resuming } from "../app/talks.ts";
import { tmp } from "./helpers/tmp.ts";

const T = 1_798_370_000_000;
// An ID as Codex makes them, at a moment.
const idAt = (ms: number, n = 1) => `${Math.floor(ms).toString(16).padStart(12, "0").replace(/^(.{8})/, "$1-")}-7000-8000-${String(n).padStart(12, "0")}`;
const A = idAt(T + 600), B = idAt(T + 60_000), C = idAt(T + 90_000);

function add(home: string, id: string, meta: object = {}, ago = 0) {
  const dir = path.join(home, "sessions/2026/12/27"), file = path.join(dir, `rollout-2026-12-27T10-00-00-${id}.jsonl`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload: { id, session_id: id, cwd: "/p", thread_source: "user", ...meta } })}\n{"said":"secret"}\n`);
  fs.utimesSync(file, T / 1000, (T - ago) / 1000);
}

test("an ID says when it was made", () => assert.equal(madeAt(A), T + 600));

test("only a conversation of that folder that was just written to counts", () => {
  const h = tmp("codex");
  assert.deepEqual(justWritten(h, "/p", T), []);
  add(h, A); add(h, B, { cwd: "/other" }); add(h, C, {}, 60_000);
  add(h, idAt(T, 7), { thread_source: "guardian_review" }); add(h, idAt(T, 8), { session_id: A });
  fs.writeFileSync(path.join(h, "sessions/2026/12/27/notes.txt"), "");
  assert.deepEqual(justWritten(h, "/p", T), [A]);
  assert.ok(codexKept(h, C) && codexKept(h, null));
  assert.ok(!codexKept(h, idAt(T, 99)) && !codexKept(tmp("codex"), null));
});

test("which one a tab has is told, or said to be unclear, and never guessed", () => {
  const c = { was: null, others: [], start: T, rest: [] as number[] };
  assert.equal(pick({ ...c, just: [] }), null);
  assert.equal(pick({ ...c, just: [A] }), A);
  // After /new, with one Codex.
  assert.equal(pick({ ...c, just: [B], was: A }), B);
  const two = { ...c, rest: [T + 59_000] };
  assert.equal(pick({ ...two, just: [A, B] }), A, "made as this one started");
  assert.equal(pick({ ...two, just: [B, C], was: C }), C, "the one it had goes on");
  assert.equal(pick({ ...two, just: [A, B], others: [A] }), B, "the other is in a tab");
  assert.equal(pick({ ...two, just: [B, C] }), "unclear");
  // Two seconds apart: each has the one made after it, and before the next.
  const D = idAt(T + 2600);
  assert.equal(pick({ ...c, rest: [T + 2000], just: [A, D] }), A);
  assert.equal(pick({ ...c, start: T + 2000, rest: [T], just: [A, D] }), D);
  // Both began at once, so the start tells nothing.
  assert.equal(pick({ ...c, rest: [T + 100], just: [A, idAt(T + 700)] }), "unclear");
  // The first was slow, and its ID came after the second had started.
  assert.equal(pick({ ...c, start: T + 500, rest: [T], just: [A, idAt(T + 1100)] }), "unclear");
});

test("Codex is resumed by its ID, or asked for its list", () => {
  const home = tmp("codex"), talk = { id: A, dir: home, home, agent: "codex" as const };
  add(home, A);
  assert.equal(resumeLine("codex --search", talk), `codex --search resume ${A}`);
  assert.deepEqual(resuming("codex", talk), { line: `codex resume ${A}`, dir: home });
  assert.deepEqual(resuming("codex", { ...talk, id: null }), { line: "codex resume", dir: home });
  assert.equal(resuming("codex", { ...talk, id: B }), null);
  for (const c of ["codex resume", "codex resume --last", "codex exec hi", "codex; ls"]) assert.equal(resumeLine(c, talk), null, c);
  // Only Codex is asked for a list, and only an ID is typed.
  assert.equal(readTalk({ id: null, dir: home, home }), null);
  assert.equal(readTalk({ ...talk, id: `${A}; reboot` }), null);
  assert.equal(readTalk({ ...talk, agent: "gemini" }), null);
});
