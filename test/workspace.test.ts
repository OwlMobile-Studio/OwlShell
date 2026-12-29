import { test } from "node:test";
import assert from "node:assert/strict";
import { agent, asleep, files, group, remote, runTab, server, shell } from "./helpers/window.ts";
import type { ClosedTab, SavedGroup, SavedTab, Startable, TabSandbox } from "../app/types/settings.ts";
import type { Tab } from "../app/types/state.ts";

const lib = () => import("../app/renderer/src/features/groups/workspace.ts");

// What a group kept, as the tabs they are.
const tabsOf = (g: SavedGroup) => (g.tabs ?? []) as SavedTab[];

// ---------------------------------------------------------------- one tab

test("a shell keeps where it was, and its name only if you gave it one", async () => {
  const { saveTab } = await lib();
  assert.deepEqual(saveTab(shell("1")),
    { kind: "shell", name: null, cwd: "~/src", sandbox: null });
  assert.deepEqual(saveTab(shell("1", { name: "build", renamed: true })),
    { kind: "shell", name: "build", cwd: "~/src", sandbox: null });
});

test("a sandboxed shell comes back sandboxed the same way", async () => {
  const { saveTab } = await lib();
  const box: TabSandbox = { image: "node:22", folder: "~/p" };
  assert.deepEqual(saveTab(shell("1", { sandbox: box })),
    { kind: "shell", name: null, cwd: "~/src", sandbox: box });
});

test("an explorer keeps the folder it was showing", async () => {
  const { saveTab } = await lib();
  assert.deepEqual(saveTab(files("F1")), { kind: "files", name: "Files", rel: "app" });
});

test("an agent, a command and a server each keep what would start them", async () => {
  const { saveTab } = await lib();
  assert.deepEqual(saveTab(agent("3")),
    { kind: "agent", name: "Rabbit",
      run: { key: "agent\nclaude\n1", agent: "claude", name: "Rabbit", command: "claude", cwd: null, sandbox: null } });
  assert.deepEqual(saveTab(runTab("4")),
    { kind: "run", name: "dev", run: { key: "k", name: "dev", command: "npm run dev", cwd: "/p", sandbox: null } });
  assert.deepEqual(saveTab(server("5")), { kind: "server", name: "web", server: "s7" });
});

test("what cannot be opened again is not kept", async () => {
  const { saveTab } = await lib();
  // A server's explorer would have to connect to show a single name.
  assert.equal(saveTab(files("F2", { server: { id: "s7", name: "web" } })), null);
  // A tab on another machine belongs to that machine's own arrangement.
  assert.equal(saveTab(remote("R1")), null);
  assert.equal(saveTab(null), null);
});

test("a tab that was reopened and never started is kept as it was", async () => {
  const { saveTab } = await lib();
  const sleep: Startable = { kind: "agent", name: "Rabbit",
    run: { key: "k", name: "Rabbit", agent: "claude", command: "claude", cwd: null, sandbox: null } };
  // Not a description of the sleeping tab: the thing it is still waiting to be.
  assert.deepEqual(saveTab(asleep("Z1", sleep)), sleep);
});

// ---------------------------------------------------------------- a group

test("a group keeps its own settings and its tabs, in order", async () => {
  const { saveGroup } = await lib();
  const g = group("o", { name: "OwlShell", cwd: "~/p", color: "#93ba76", active: "3",
                           tabs: [shell("1"), files("F1"), agent("3")] });
  const out = saveGroup(g);
  assert.equal(out.name, "OwlShell");
  assert.equal(out.cwd, "~/p");
  assert.equal(out.color, "#93ba76");
  assert.deepEqual(tabsOf(out).map(t => t.kind), ["shell", "files", "agent"]);
});

test("which tab was on screen is counted after the dropped ones are gone", async () => {
  const { saveGroup } = await lib();
  // The server's explorer in the middle is not kept, so the agent after it
  // moves up one. Counting before dropping would reopen on the wrong tab.
  const g = group("g", { tabs: [shell("1"), files("F2", { server: { id: "s7", name: "web" } }), agent("3")],
                         active: "3" });
  const out = saveGroup(g);
  assert.deepEqual(tabsOf(out).map(t => t.kind), ["shell", "agent"]);
  assert.equal(out.active, 1);
  assert.equal(tabsOf(out)[1].name, "Rabbit");
});

test("a group with nothing on screen says so rather than pointing at the first", async () => {
  const { saveGroup } = await lib();
  assert.equal(saveGroup(group("g", { tabs: [shell("1")] })).active, -1);
  assert.equal(saveGroup(group("g")).active, -1);
  assert.deepEqual(saveGroup(group("g")).tabs, []);
});

test("reactive values are stripped on the way out", async () => {
  const { saveGroup } = await lib();
  const seen: unknown[] = [];
  const plain = <T>(v: T): T => { seen.push(v); return v; };
  saveGroup(group("g", { sandbox: { image: "node", folder: "~/p" }, tabs: [agent("3")] }), plain);
  // The group's sandbox and the tab's run both come from the store.
  assert.equal(seen.length, 2);
});

// ---------------------------------------------------------------- reading back

test("only a shell and an explorer open by themselves", async () => {
  const { needsStart, saveTab } = await lib();
  const saved = (t: Tab) => saveTab(t)!;
  assert.equal(needsStart(saved(shell("1"))), false);
  assert.equal(needsStart(saved(files("F1"))), false);
  // Starting an agent or connecting to a server is the user's to ask for.
  for (const t of [agent("1"), runTab("2"), server("3")]) assert.equal(needsStart(saved(t)), true);
});

test("a saved tab from somewhere else is left alone, not guessed at", async () => {
  const { isSavedTab } = await lib();
  for (const s of [{ kind: "whatever" }, {}, null, undefined]) assert.equal(isSavedTab(s), false);
});

test("only a tab with all it takes is one to open", async () => {
  const { isSavedTab, saveTab } = await lib();
  for (const t of [shell("1"), shell("1", { sandbox: { image: "node", folder: "~/p" } }), files("F1"), agent("2"), runTab("3"), server("4")])
    assert.ok(isSavedTab(saveTab(t)), t.name);
  const bad = [null, "x", {}, { kind: "later" }, { kind: "server", name: "web" }, { kind: "agent", name: "a" },
    { kind: "run", name: "a", run: { command: 1 } }, { kind: "shell", cwd: 7 },
    // Half a sandbox is not none: this must not open outside of one.
    { kind: "shell", cwd: "/p", sandbox: { folder: "/p" } }];
  for (const s of bad) assert.ok(!isSavedTab(s), JSON.stringify(s));
});

// ---------------------------------------------------------------- round trip

test("a workspace saved and read back describes the same tabs", async () => {
  const { saveGroup, isSavedTab, needsStart } = await lib();
  const g = group("work", { active: "5",
              tabs: [shell("1", { name: "build", renamed: true }), agent("3"),
                     runTab("4"), server("5"), files("F1")] });
  const out = JSON.parse(JSON.stringify(saveGroup(g)));
  assert.ok(out.tabs.every(isSavedTab));
  assert.deepEqual(out.tabs.map(needsStart), [false, true, true, true, false]);
  assert.equal(out.tabs[out.active].kind, "server");
  // Nothing of what any of them printed is in there.
  assert.ok(!JSON.stringify(out).includes("output"));
});

// ---------------------------------------------------------- closed tabs

test("closed tabs are kept newest first, once each, and only a few", async () => {
  const { saveTab, remember } = await lib();
  let list: ClosedTab[] = [];
  for (let i = 0; i < 9; i++) list = remember(list, saveTab(shell("1", { cwd: `~/p${i}` })), i);
  assert.equal(list.length, 6);
  const top = () => (list[0].kind === "shell" ? list[0].cwd : null);
  assert.equal(top(), "~/p8");
  list = remember(list, saveTab(shell("1", { cwd: "~/p5" })), 99);
  assert.equal(list.length, 6);
  assert.deepEqual([top(), list[0].closed], ["~/p5", 99]);
  assert.equal(remember(list, null, 100), list);
});

test("two runs of one agent are one card, whatever they were called", async () => {
  const { saveTab, remember } = await lib();
  const list = remember(remember([], saveTab(agent("1")), 1), saveTab(agent("2", { name: "Otter" })), 2);
  // Unless there is a conversation to go back to: each of those is a card.
  const having = (id: string) => { const t = agent(id); t.run!.talk = { id, dir: "/p", home: "/h" }; return saveTab(t); };
  let talks = list;
  for (const [i, id] of ["a", "b", "a"].entries()) talks = remember(talks, having(id), 3 + i);
  assert.deepEqual(talks.map(s => (s.kind === "agent" ? s.run.talk?.id : "?")), ["a", "b", undefined]);
  assert.deepEqual(list.map(s => s.name), ["Otter"]);
});

test("a closed tab is not a way around the group's sandbox", async () => {
  const { saveTab, fitsGroup } = await lib();
  const box: TabSandbox = { image: "node:22", folder: "~/p" };
  const open = {}, boxed = { sandbox: { ...box, network: false } };
  for (const t of [shell("1"), agent("2"), server("3"), runTab("4")]) {
    assert.ok(fitsGroup(saveTab(t), open));
    assert.ok(!fitsGroup(saveTab(t), boxed));
  }
  const inside = saveTab(shell("1", { sandbox: box }));
  assert.ok(fitsGroup(inside, boxed));
  assert.ok(!fitsGroup(inside, open));
  assert.ok(!fitsGroup({ kind: "later" } as unknown as SavedTab, open));
});

test("a closed tab is not offered in a group of another type", async () => {
  const { saveTab, fitsGroup } = await lib();
  for (const t of [shell("1"), agent("2"), server("3"), runTab("4"), files("F1")]) {
    assert.ok(fitsGroup(saveTab(t), {}));
    assert.ok(!fitsGroup(saveTab(t), { type: "database" }));
  }
});

test("a group keeps its closed tabs", async () => {
  const { saveGroup } = await lib();
  const recent: ClosedTab[] = [{ kind: "files", name: "Files", rel: "", closed: 1 }];
  assert.deepEqual(saveGroup(group("g", { recent })).recent, recent);
  assert.deepEqual(saveGroup(group("g")).recent, []);
});

test("a sleeping tab and the closed ones are stripped of reactivity too", async () => {
  const { saveGroup } = await lib();
  // Unstripped, the settings call throws and nothing at all is saved.
  const sleep: Startable = { kind: "server", name: "web", server: "s7" };
  const recent: ClosedTab[] = [{ kind: "files", name: "Files", rel: "", closed: 1 }];
  const seen: unknown[] = [];
  saveGroup(group("g", { recent, tabs: [asleep("Z1", sleep)] }), v => { seen.push(v); return v; });
  assert.ok(seen.includes(sleep) && seen.includes(recent));
});

// ---------------------------------------------------------------- hidden groups

test("a hidden group is saved as one, and a visible one says nothing", async () => {
  const { saveGroup } = await lib();
  assert.equal(saveGroup(group("g", { hidden: true })).hidden, true);
  assert.equal("hidden" in saveGroup(group("g")), false);
});

test("tabs that were never opened are saved again as they were", async () => {
  const { saveGroup, tabCount } = await lib();
  let out = JSON.parse(JSON.stringify(saveGroup(group("g", { hidden: true, active: "3",
    tabs: [shell("1", { last: { command: "ls", dir: "/p" } }), files("F1"), agent("3")] }))));
  const first = out;
  for (let i = 0; i < 3; i++) {
    const g = group("g", { hidden: true, waiting: { tabs: out.tabs, active: out.active } });
    assert.equal(tabCount(g), 3);
    out = JSON.parse(JSON.stringify(saveGroup(g)));
  }
  assert.deepEqual(out, first);
});

test("a group keeps its id, its place in another and whether it is folded", async () => {
  const { saveGroup } = await lib();
  const out = saveGroup(group("2", { name: "web", parent: "1", folded: true, noList: true }));
  assert.deepEqual([out.id, out.parent, out.folded, out.noList], ["2", "1", true, true]);
  const plainOne = saveGroup(group("1", { name: "shop" }));
  assert.ok(!("parent" in plainOne) && !("folded" in plainOne) && !("noList" in plainOne));
});

// ---------------------------------------------------------------- last command

test("a shell's last command is kept with an open tab and not on a card", async () => {
  const { saveGroup, saveTab } = await lib();
  const last = { command: "npm run dev", dir: "/home/me/src" };
  const t = shell("1", { last });
  const kept = (tab: Tab) => tabsOf(saveGroup(group("g", { tabs: [tab] })))[0];
  assert.deepEqual(kept(t), { ...saveTab(t), last });
  assert.equal("last" in saveTab(t)!, false);
  assert.equal("last" in kept(shell("1", { last: null })), false);
});

test("only a command that can be offered again is kept", async () => {
  const { lastOf, readLast } = await lib();
  assert.deepEqual(lastOf("cd web && npm start", false, "/p"), { command: "cd web && npm start", dir: "/p" });
  assert.equal(lastOf("TOKEN=x ./deploy", true, "/p"), null);
  assert.equal(lastOf("a\nb", false, "/p"), null);
  for (const c of ["cd", "cd ..", "popd", null]) assert.equal(lastOf(c, false, "/p"), null);
  assert.equal(lastOf("ls", false, undefined), null);
  assert.equal(readLast({ command: "a\rb", dir: "/p" }), null);
  assert.equal(readLast({ command: 1, dir: "/p" }), null);
  assert.equal(readLast(undefined), null);
});

test("a table and a query come back in their database, and one saved before that is kept", async () => {
  const { isSavedTab, saveTab } = await lib();
  const table = { id: "T1", kind: "table", name: "orders", database: "crm", schema: "public", table: "orders", cwd: "", state: "idle", filters: [{ column: "a", op: "=", value: "secret" }], any: false, sort: null, page: 2, size: 100 };
  const query = { id: "Q1", kind: "query", name: "query 1", database: "crm", key: "k", sql: "SELECT 'secret'", version: 1, cwd: "SQL", state: "idle", size: 100 };
  assert.deepEqual(saveTab(table as never), { kind: "table", name: "orders", database: "crm", schema: "public", table: "orders" });
  assert.deepEqual(saveTab(query as never), { kind: "query", name: "query 1", database: "crm", key: "k" });
  assert.ok(isSavedTab({ kind: "table", name: "orders", schema: "public", table: "orders" }));
  assert.ok(isSavedTab({ kind: "query", name: "q", key: "k" }));
  assert.ok(!isSavedTab({ kind: "query", name: "q", key: "k", database: 7 }));
});
