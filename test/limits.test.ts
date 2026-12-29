import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LIMITS, Limits, properties, readLimits } from "../app/limits.ts";
import { Sessions } from "../app/sessions.ts";
import { tmp } from "./helpers/tmp.ts";

const MB = 1024 * 1024;
const off = { on: false, at: 0 };

test("limits from the settings file are looked at first", () => {
  for (const bad of [undefined, null, 5, "x", [], { cpu: null, memory: 7 }, { cpu: { on: "yes", at: "90" } }, { cpu: { at: NaN } }]) {
    assert.deepEqual(readLimits(bad), DEFAULT_LIMITS);
  }
  const l = readLimits({ cpu: { on: true, at: 1 }, memory: { on: true, at: 500 }, processes: { on: true, at: 1.5 } });
  assert.deepEqual([l.cpu.at, l.memory.at, l.processes.at], [20, 95, 200]);
});

test("only the CPU is limited unless you ask for more", () => {
  assert.deepEqual(properties(DEFAULT_LIMITS, { cpus: 22, memory: 1000 * MB }),
    ["CPUQuota=1980%", "MemoryMax=infinity", "MemorySwapMax=infinity", "TasksMax=infinity"]);
});

test("a limit that is off is lifted, and one that is on is a number", () => {
  assert.deepEqual(properties({ cpu: off, memory: { on: true, at: 50 }, processes: { on: true, at: 300 } }, { cpus: 4, memory: 1000 }),
    ["CPUQuota=", "MemoryMax=500", "MemorySwapMax=0", "TasksMax=300"]);
});

test("with every limit off a shell is started as before", () => {
  const l = new Limits({ slice: "owlshelltestoff", limits: { cpu: off } });
  assert.deepEqual(l.wrap("/bin/bash", ["-i"]), { file: "/bin/bash", args: ["-i"] });
});

// ---- the real thing, in a group of its own with little memory
const slice = `owlshelltest${process.pid}`;
const make = () => new Limits({ slice, room: { cpus: 1, memory: 1000 * MB },
  limits: { cpu: { on: true, at: 90 }, memory: { on: true, at: 20 }, processes: { on: true, at: 300 } } });
const real = make().available();
const ctl = (...args: string[]) => { try { execFileSync("systemctl", ["--user", ...args], { stdio: "ignore" }); } catch { /* gone already */ } };

test("a program over the memory limit is ended, its shell and the other tab are not", { skip: !real }, async () => {
  const home = tmp("limits");
  fs.writeFileSync(path.join(home, ".bashrc"), "");
  const was = { HOME: process.env.HOME, SHELL: process.env.SHELL };
  Object.assign(process.env, { HOME: home, SHELL: "/bin/bash" });
  const ss = new Sessions();
  const limits = ss.limits = make();
  try {
    const starved: string[] = [], ended: string[] = [];
    let out = "";
    ss.on("starved", id => starved.push(id));
    ss.on("exit", id => ended.push(id));
    const a = ss.create({ cwd: home }), b = ss.create({ cwd: home });
    ss.on("data", (id, d) => { if (id === a.id) out += d; });
    const until = async (ok: () => boolean, what: string) => {
      for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 50)); }
      assert.fail(`${what}; output ${JSON.stringify(out.slice(-400))}`);
    };
    await until(() => !!limits.placeOf(a.pid) && !!limits.placeOf(b.pid), "not in the group");
    const place = limits.placeOf(a.pid)!, group = path.dirname(place);
    const read = (f: string) => fs.readFileSync(path.join(group, f), "utf8").trim();
    assert.equal(read("cpu.max"), "90000 100000");
    assert.equal(read("memory.max"), String(200 * MB));
    assert.equal(read("pids.max"), "300");
    assert.equal(ss.cwdOf(a.id), home);

    await ss.run(a.id, `"${process.execPath}" -e 'const k=[];for(;;)k.push(Buffer.alloc(1e7,1))'; echo still-$((40+2))`);
    await until(() => out.includes("still-42"), "the shell did not go on");
    await until(() => starved.length > 0, "nobody was told");
    assert.deepEqual([...new Set(starved)], [a.id]);
    assert.deepEqual(ended, []);

    await limits.set({ cpu: off, memory: off, processes: off });      // for the tabs that are open too
    assert.equal(read("cpu.max"), "max 100000");
    assert.equal(read("memory.max"), "max");
  } finally {
    ss.killAll();
    Object.assign(process.env, was);
    ctl("stop", `${slice}.slice`);
    ctl("revert", `${slice}.slice`);
  }
});

test("a shell that was killed is told from one that ended, or that you closed", { skip: process.platform === "win32" }, async () => {
  const ss = new Sessions();
  const left = (how: (id: string, pid: number) => void) => new Promise<{ id: string; killed?: boolean }>(done => {
    const s = ss.create({});
    ss.on("exit", function on(id, info) { if (id === s.id) { ss.off("exit", on); done({ id, killed: info.killed }); } });
    how(s.id, s.pid);
  });
  try {
    const killed = await left((_id, pid) => { process.kill(pid, "SIGKILL"); });
    assert.equal(killed.killed, true);
    assert.equal((await left(id => ss.write(id, "exit\r"))).killed, false);
    assert.equal((await left(id => ss.close(id))).killed, false);
    assert.equal((await left((id, pid) => { ss.close(id); process.kill(pid, "SIGKILL"); })).killed, false);

    // Its tab is still there, until that is closed.
    let gone = 0;
    ss.on("exit", id => { if (id === killed.id) gone++; });
    ss.close(killed.id);
    ss.close(killed.id);
    assert.equal(gone, 1);
  } finally { ss.killAll(); }
});
