import { test } from "node:test";
import assert from "node:assert/strict";

const load = () => import("../app/renderer/src/features/terminal/status.ts");

test("reports from Claude Code and Codex, as they send them", async () => {
  const { parse } = await load();
  assert.deepEqual(parse("state=idle:app=claude-code"), { state: "idle", id: "", app: "claude-code", kind: null });
  assert.deepEqual(parse("state=blocked:app=codex:kind=permission:id=startup/trust"),
                   { state: "blocked", id: "startup/trust", app: "codex", kind: "permission" });
  assert.deepEqual(parse("?"), { probe: true });
  assert.deepEqual(parse("?:states=idle,working"), { probe: true });
});

test("anything outside the rules is dropped or ignored", async () => {
  const { parse } = await load();
  const report = (s: string) => {
    const r = parse(s);
    assert.ok(r && !("probe" in r), s);
    return r;
  };
  assert.equal(parse("state=dancing"), null);
  assert.equal(parse("app=codex"), null);
  assert.equal(parse("x".repeat(5000)), null);
  // A bad value is skipped, not the report.
  assert.equal(report("state=working:app=<b>hi</b>").app, null);
  assert.equal(report("state=working:id=../../x y").id, "");
  assert.equal(report("state=working:kind=permission").kind, null);   // only when blocked
  // The message is never kept, whatever it holds.
  assert.equal("msg" in report("state=blocked:msg=SGVsbG8="), false);
});

test("the tab shows whatever most needs you", async () => {
  const { Records } = await load();
  const r = new Records();
  r.apply({ state: "working", id: "", app: "claude-code", kind: null });
  r.apply({ state: "blocked", id: "sub/1", app: null, kind: "question" });
  assert.deepEqual(r.summary(), { state: "blocked", kind: "question", app: "claude-code", task: "sub/1" });
  r.apply({ state: "clear", id: "sub", app: null, kind: null });
  assert.equal(r.summary()?.state, "working");
  r.apply({ state: "clear", id: "", app: null, kind: null });
  assert.equal(r.summary(), null);
});

test("back at the prompt, only a result stays, and a key press clears it", async () => {
  const { Records } = await load();
  const r = new Records();
  r.apply({ state: "working", id: "", app: "codex", kind: null });
  r.exited();
  assert.equal(r.summary(), null);

  r.apply({ state: "done", id: "", app: "codex", kind: null });
  r.touched(true);                       // still running: it is idle now
  assert.equal(r.summary()?.state, "idle");
  r.apply({ state: "done", id: "", app: "codex", kind: null });
  r.exited();
  assert.equal(r.summary()?.state, "done");
  r.touched(false);                      // gone: so is the record
  assert.equal(r.summary(), null);
});

test("a flood of task ids cannot grow without end", async () => {
  const { Records } = await load();
  const r = new Records(64);
  for (let i = 0; i < 1000; i++) r.apply({ state: "working", id: `t${i}`, app: null, kind: null });
  assert.equal(r.map.size, 64);
});

// As OpenCode 2.6.7 sent it, in one turn.
test("a turn of OpenCode is working, then idle", async () => {
  const { parse, agentOf, Records } = await load();
  const r = new Records(), id = "id=ses_d4864449effekwFBITAgNU1x9D", said: (string | undefined)[] = [];
  for (const data of ["state=idle:app=opencode", "state=working:app=opencode:title=TmV3IA==", `state=working:${id}:app=opencode:title=TmV3IA==`,
                      `state=clear:${id}`, "state=idle:app=opencode"]) {
    const rep = parse(data);
    assert.ok(rep && !rep.probe);
    r.apply(rep);
    said.push(r.summary()?.state);
  }
  assert.deepEqual(said, ["idle", "working", "working", "working", "idle"]);
  assert.equal(agentOf(r.summary()?.app), "opencode");
  assert.equal(r.summary()?.task, "ses_d4864449effekwFBITAgNU1x9D");
});

test("the task that began last is remembered, and not one that only goes on", async () => {
  const { parse, Records } = await load();
  const r = new Records(), say = (data: string) => { const rep = parse(data); assert.ok(rep && !rep.probe); r.apply(rep); return r.summary()?.task; };
  assert.equal(say("state=working:id=a"), "a");
  assert.equal(say("state=blocked:id=b"), "b");
  assert.equal(say("state=blocked:id=a"), "b");
  assert.equal(say("state=clear:id=a"), "b");
  assert.equal(say("state=done:id=c"), "b");
  assert.equal(say("state=working:id=a"), "a");
});
