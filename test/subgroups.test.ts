import { test } from "node:test";
import assert from "node:assert/strict";
import { group as g, laptop } from "./helpers/window.ts";
import type { Group, LocalGroup } from "../app/types/state.ts";

const lib = () => import("../app/renderer/src/features/groups/groups.ts");
const ids = (list: Group[]) => list.map(x => x.id).join(" ");
const shop = () => {
  const s = g("shop"), web = g("web", { parent: "shop" }), api = g("api", { parent: "shop" }), blog = g("blog");
  return { s, web, api, blog, all: [s, web, api, blog] as LocalGroup[] };
};

test("folded, only the hidden group on screen has a row", async () => {
  const { sidebarRows } = await lib();
  const a = g("a"), b = g("b", { hidden: true }), c = g("c", { hidden: true });
  const hidden = (cur: LocalGroup, open: boolean) => ids(sidebarRows([a, b, c], cur, open).hidden.map(r => r.g));
  assert.equal(hidden(a, false), "");
  assert.equal(hidden(c, false), "c");
  assert.equal(hidden(a, true), "b c");
});

test("hiding goes to the nearest visible group, and never leaves none", async () => {
  const { nearestVisible } = await lib();
  const a = g("a"), b = g("b"), h = g("h", { hidden: true }), c = g("c"), far = laptop();
  assert.equal(nearestVisible([a, b, c], b), c);
  assert.equal(nearestVisible([a, b, h], b), a);
  assert.equal(nearestVisible([a, h, b], a), b);
  assert.equal(nearestVisible([h, a, far], a), null);
});

test("a group hides with everything in it", async () => {
  const { nearestVisible, isHidden, sidebarRows } = await lib();
  const { s, web, api, blog, all } = shop();
  assert.equal(nearestVisible(all, s), blog);
  assert.equal(nearestVisible([s, web, api], s), null);      // its own do not count
  assert.equal(nearestVisible([s, web, api], web), api);
  s.hidden = true;
  assert.ok(isHidden(all, web) && !isHidden(all, blog));
  assert.equal(ids(sidebarRows(all, blog, false).main.map(r => r.g)), "blog");
  assert.equal(sidebarRows(all, blog, false).all.length, 3);
});

test("a row under its parent says its name, and one apart says both", async () => {
  const { sidebarRows } = await lib();
  const { web, blog, all } = shop();
  assert.deepEqual(sidebarRows(all, blog, false).main.map(r => [r.label, r.deep]),
    [["shop", false], ["web", true], ["api", true], ["blog", false]]);
  web.hidden = true;
  const { main, hidden } = sidebarRows(all, blog, true);
  assert.equal(ids(main[0].kids), "api");
  assert.deepEqual(hidden.map(r => [r.label, r.deep]), [["shop / web", false]]);
});

test("a folded group keeps the row you are in", async () => {
  const { sidebarRows } = await lib();
  const { s, api, blog, all } = shop();
  s.folded = true;
  assert.equal(ids(sidebarRows(all, blog, false).main.map(r => r.g)), "shop blog");
  assert.equal(ids(sidebarRows(all, api, false).main.map(r => r.g)), "shop api blog");
});

test("a list from a file is put in order, one level deep", async () => {
  const { arrange } = await lib();
  const out = arrange([g("web", { parent: "shop" }), g("blog"), g("shop"), g("lost", { parent: "gone" }),
                       g("deep", { parent: "web" }), g("self", { parent: "self" })]);
  assert.equal(ids(out), "blog shop web lost deep self");
  assert.deepEqual(out.map(x => x.parent || null), [null, null, "shop", null, null, null]);
});

test("one name may be used once in each group", async () => {
  const { clash } = await lib();
  const { s, web, blog, all } = shop();
  assert.equal(clash(all, null, "Web", s), "shop / Web");
  assert.equal(clash(all, null, "web", blog), null);
  assert.equal(clash(all, null, "web"), null);
  assert.equal(clash(all, web, "WEB", s), null);             // its own name
  assert.equal(clash(all, web, "api", s), "shop / api");
  // Renaming a group renames what is in it.
  const odd = g("odd", { name: "blog / web" });
  assert.equal(clash([...all.filter(x => x !== blog), odd], s, "blog"), "blog / web");
});

test("a group moves with what it holds, and into another", async () => {
  const { place } = await lib();
  const { s, web, api, blog, all } = shop();
  assert.equal(ids(place(all, s, { by: blog, after: true })), "blog shop web api");
  assert.equal(ids(place(all, blog, { by: s })), "blog shop web api");
  assert.equal(ids(place(all, web, { by: s, after: true })), "shop api web blog");
  assert.equal(ids(place(all, api, { parent: s, by: web })), "shop api web blog");
  assert.equal(ids(place([...all, g("new")], g("x"), { parent: s })), "shop web api x blog new");
  const far = laptop();
  assert.deepEqual(place([s, far], blog, {}), [s, blog, far]);
});

test("the edges of a row reorder and its middle puts inside", async () => {
  const { dropAt } = await lib();
  const { s, web, api, blog, all } = shop();
  const land = (x: Group, t: Group, y: number) => { const d = dropAt<Group>(all, x, t, y); return d && [d.mark, d.row.id, d.parent?.id || null]; };
  assert.deepEqual(land(blog, s, 0.1), ["above", "shop", null]);
  assert.deepEqual(land(blog, s, 0.5), ["into", "shop", "shop"]);
  assert.deepEqual(land(blog, s, 0.9), ["below", "shop", "shop"]);
  assert.deepEqual(land(blog, web, 0.5), ["below", "web", "shop"]);
  // One that holds others only ever goes between top-level groups.
  assert.deepEqual(land(s, blog, 0.5), ["below", "blog", null]);
  assert.equal(land(s, web, 0.5), null);
  assert.equal(land(s, s, 0.5), null);
  assert.deepEqual(land(api, blog, 0.1), ["above", "blog", null]);
  assert.equal(land(blog, laptop(), 0.5), null);
  s.folded = true;
  assert.deepEqual(land(blog, s, 0.9), ["below", "shop", null]);
});

test("whatever is dropped where, nothing is lost and one level holds", async () => {
  const { dropAt, place, arrange } = await lib();
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const { all } = shop();
  let list: Group[] = [...all, g("x"), g("y"), g("z", { parent: "y" }), laptop()];
  for (let i = 0; i < 3000; i++) {
    const x = list[rnd(list.length - 1)], t = list[rnd(list.length)];
    if (rnd(9) === 0 && t.device === undefined) t.folded = !t.folded;
    const d = dropAt(list, x, t, rnd(100) / 100);
    if (!d) continue;
    list = place(list, x, d);
    assert.ok(x.device === undefined);
    if (d.parent) x.parent = d.parent.id; else delete x.parent;
    const mine = list.filter(q => !q.device);
    assert.equal(new Set(list).size, 8);
    assert.equal(list[7].device, "pin");
    assert.deepEqual(arrange(mine), mine);
  }
});

test("deleting a group keeps what was in it", async () => {
  const { without } = await lib();
  const { s, blog, all } = shop();
  blog.name = "web"; s.hidden = true;
  const { groups, lifted } = without(all, s);
  assert.equal(ids(groups), "web api blog");
  assert.deepEqual(lifted.map(l => [l.name, l.hidden]), [["shop / web", true], ["api", true]]);
});

test("a folded group still shows both of the groups that are on screen", async () => {
  const { sidebarRows } = await lib();
  const { s, blog, all } = shop();
  s.folded = true;
  const inside = all.filter(g => g.parent === s.id);
  assert.deepEqual(sidebarRows(all, [blog, ...inside, undefined], false).main.map(r => r.g.id), all.map(g => g.id));
  assert.equal(ids(sidebarRows(all, [blog, null], false).main.map(r => r.g)), "shop blog");
});

test("a new group is named after its folder, not the path", async () => {
  const { nameFrom } = await lib();
  assert.equal(nameFrom("/srv/Projects/thing"), "thing");
  assert.equal(nameFrom("/srv/My Project/"), "My Project");
  assert.equal(nameFrom("C:\\Projects\\thing"), "thing");
  assert.equal(nameFrom("/"), "");
});
