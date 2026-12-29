import { test } from "node:test";
import assert from "node:assert/strict";
import { asleep, files, group, laptop, server, shell } from "./helpers/window.ts";
import type { Startable } from "../app/types/settings.ts";
import type { Space, Tab } from "../app/types/state.ts";

const lib = () => import("../app/renderer/src/features/groups/spaces.ts");
const ids = (list: { id?: string }[]) => list.map(x => x.id).join(" ");
const maker = () => { let n = 0; return () => `new${++n}`; };

// What is in a settings file, with what is not said left as it is by default.
const reader = async () => {
  const { readSpaces } = await lib();
  const none = { groups: [], workspaces: [], activeWorkspace: null, activeGroup: 0 };
  return (s: Partial<Parameters<typeof readSpaces>[0]>, newId: () => string) => readSpaces({ ...none, ...s }, newId);
};
const space = (id: string, over: Partial<Space> = {}): Space => ({ id, name: id, group: null, ...over });

test("settings from before workspaces become one, on the group you were in", async () => {
  const readSpaces = await reader();
  const r = readSpaces({ groups: [{ id: "a" }, { id: "b" }, { id: "k", parent: "a" }], activeGroup: 1 }, maker());
  assert.deepEqual(r.spaces, [{ id: "new1", name: "Main", group: "b" }]);
  assert.equal(r.current, "new1");
  assert.equal(ids(r.groups), "a k b");
  assert.ok(r.groups.every(g => g.space === "new1"));
});

test("a first run has one workspace with one group", async () => {
  const readSpaces = await reader();
  const r = readSpaces({ groups: [] }, maker());
  assert.equal(r.groups[0].name, "General");
  assert.equal(r.spaces[0].group, r.groups[0].id);
  assert.equal(r.groups[0].space, r.current);
});

test("a file somebody edited loses no group", async () => {
  const readSpaces = await reader();
  const r = readSpaces({
    workspaces: [{ id: "w", name: "Work" }, { id: "w", name: "Twice" }, null, { id: "x" }, { id: "h", name: "Home", group: "b" }],
    activeWorkspace: "gone",
    groups: [{ id: "a", workspace: "gone" }, { id: "b", workspace: "h" }, { id: "k", parent: "b", workspace: "w" }, { id: "c" }],
  }, maker());
  assert.deepEqual(r.spaces.map(s => s.name), ["Work", "Home"]);
  assert.equal(r.current, "w");
  // A sub-group is where its parent is, whatever it says itself.
  assert.deepEqual(r.groups.map(g => [g.id, g.space]), [["a", "w"], ["b", "h"], ["k", "h"], ["c", "w"]]);
});

test("what is not a group is passed over, and a broken sandbox is kept", async () => {
  const readSpaces = await reader();
  const later = { kind: "later", x: 1 };
  const { groups } = readSpaces({ groups: [null, 4, { name: "no id" }, { id: "a", name: "A", cwd: 3, sandbox: { image: 5 },
    tabs: [later], recent: [later, { kind: "files", rel: "", closed: 1 }] }] }, maker());
  assert.equal(ids(groups), "a");
  assert.equal(groups[0].cwd, undefined);
  assert.deepEqual(groups[0].sandbox, { image: 5 });     // main refuses it; none would be no sandbox at all
  assert.deepEqual(groups[0].tabs, [later]);             // for the version that wrote it
  assert.equal(groups[0].recent?.length, 1);
});

test("what is saved is read back the same", async () => {
  const readSpaces = await reader();
  const { saveGroup } = await import("../app/renderer/src/features/groups/workspace.ts");
  const first = readSpaces({ workspaces: [{ id: "w", name: "Work", group: "a" }, { id: "h", name: "Home", group: null }],
    activeWorkspace: "h", groups: [{ id: "a", name: "A", workspace: "w" }, { id: "b", name: "B", workspace: "h" }] }, maker());
  const again = readSpaces({ workspaces: first.spaces, activeWorkspace: first.current,
    groups: first.groups.map(g => saveGroup(group(g.id, { name: g.name, space: g.space }))) }, maker());
  assert.deepEqual(again.spaces, first.spaces);
  assert.equal(again.current, "h");
  assert.deepEqual(again.groups.map(g => g.space), ["w", "h"]);
});

test("a group keeps its type, and one without is for shells", async () => {
  const readSpaces = await reader();
  const { saveGroup } = await import("../app/renderer/src/features/groups/workspace.ts");
  const { isShellGroup } = await import("../app/renderer/src/features/groups/groups.ts");
  const read = (groups: unknown) => readSpaces({ groups }, maker()).groups;
  const first = read([{ id: "a", name: "A" }, { id: "b", name: "B", type: "database" }, { id: "c", name: "C", type: "shell" },
    { id: "d", name: "D", type: 4 }, { id: "e", name: "E", type: "later" }]);
  assert.deepEqual(first.map(isShellGroup), [true, false, true, true, false]);
  const again = read(JSON.parse(JSON.stringify(first.map(g => saveGroup(group(g.id, { name: g.name, type: g.type }))))));
  assert.deepEqual(again.map(g => g.type), first.map(g => g.type));
  assert.equal("type" in saveGroup(group("a")), false);
});

test("another machine's group is in no workspace", async () => {
  const { inSpace } = await lib();
  assert.equal(ids(inSpace([group("a", { space: "w" }), group("b", { space: "h" }), laptop()], "w")), "a");
});

test("a name is used once in a workspace, not once in all of them", async () => {
  const { clashIn, spaceTaken } = await lib();
  const a = group("a", { name: "Shop", space: "w" }), k = group("k", { name: "Web", space: "w", parent: "a" });
  const b = group("b", { name: "shop", space: "h" }), all = [a, k, b];
  assert.equal(clashIn(all, a, "h"), "Shop");
  assert.equal(clashIn(all, k, "h"), null);
  b.name = "Shop / Web";                                     // what is inside counts too
  assert.equal(clashIn(all, a, "h"), "Shop / Web");
  const s = space("w", { name: "Work" });
  assert.equal(spaceTaken([s], "work"), "Work");
  assert.equal(spaceTaken([s], "work", s), null);
});

test("with many, the menu has the last used, in the order of the list", async () => {
  const { recentOf } = await lib();
  const all = Array.from({ length: 120 }, (_, i) => space(`s${i}`, { used: i % 40 === 0 ? i + 1 : undefined }));
  assert.equal(ids(recentOf(all, "s7", 3)), "s7 s40 s80");
  assert.equal(recentOf(all, "s7", 9).length, 9);
  assert.equal(ids(recentOf(all.slice(0, 3), "s0", 9)), "s0 s1 s2");
});

test("a workspace is found by any part of its name", async () => {
  const { findSpaces } = await lib();
  const all = [space("a", { name: "Client North" }), space("b", { name: "Client South" })];
  assert.equal(ids(findSpaces(all, " south cli ")), "b");
  assert.equal(ids(findSpaces(all, "")), "a b");
});

test("anything running, connected or not to be known stops a delete", async () => {
  const { inTheWay } = await lib();
  const sleep: Startable = { kind: "server", name: "web", server: "s7" };
  const why = (tab: Tab, busy: string[] = []) => inTheWay([group("G", { tabs: [tab] })], busy, g => g.name);
  assert.deepEqual(why(shell("1", { name: "dev", state: "running" })), ["dev  (G)"]);
  assert.deepEqual(why(shell("1", { name: "dev" }), ["1"]), ["dev  (G)"]);
  assert.deepEqual(why(server("2")), ["web  (G)"]);
  assert.equal(why(shell("3", { sandbox: { image: "node", folder: "~/p" } })).length, 1);
  const known = { sandbox: { image: "node", folder: "~/p" }, known: true };
  assert.deepEqual(why(shell("3", known)), []);
  assert.deepEqual(why(shell("3", { ...known, name: "dev", state: "running" })), ["dev  (G)"]);
  assert.deepEqual(why(shell("1")), []);
  assert.deepEqual(why(server("2", { lost: true })), []);
  assert.deepEqual(why(files("F1"), ["F1"]), []);
  assert.deepEqual(why(asleep("Z1", sleep)), []);
});

test("what is beside a group is read, or left out when it makes no sense", async () => {
  const readSpaces = await reader();
  const read = (beside: unknown) => readSpaces({ groups: [{ id: "a" }], workspaces: [{ id: "w", name: "W", beside }] }, maker()).spaces[0].beside;
  assert.deepEqual(read({ group: "b", left: true, at: 0.3 }), { group: "b", left: true, at: 0.3 });
  assert.deepEqual(read({ group: "b", at: "wide" }), { group: "b", left: false, at: 0.5 });
  assert.equal(read({ group: "b", at: 7 })?.at, 1);
  for (const v of [undefined, null, "b", {}, { group: 3 }]) assert.equal(read(v), undefined);
});

test("two sides come back the way they were, whichever you return to", async () => {
  const { besideIn } = await lib();
  const s = space("w", { group: "a", beside: { group: "b", left: false, at: 0.4 } });
  assert.deepEqual(besideIn(s, "a"), { group: "b", left: false, at: 0.4 });
  assert.deepEqual(besideIn(s, "b"), { group: "a", left: true, at: 0.4 });   // a is still on the left
  assert.equal(besideIn(s, "c")?.group, "b");                                // in place of a
  assert.equal(besideIn(space("w", { group: "a" }), "a"), null);
  assert.equal(besideIn(space("w", { beside: { group: "b", left: false, at: 0.4 } }), "b"), null);
});

test("a side is never too narrow to use", async () => {
  const { clampShare, fitsTwo } = await lib();
  assert.equal(fitsTwo(647), true);
  assert.equal(fitsTwo(646), false);
  assert.equal(clampShare(0.5, 1007), 0.5);
  assert.equal(clampShare(0, 1007), 0.32);
  assert.equal(clampShare(1, 1007), 1 - 0.32);
  assert.equal(clampShare(0.9, 647), 0.5);
  assert.equal(clampShare(NaN, 1007), 0.5);
});
