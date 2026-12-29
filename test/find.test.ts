import { test } from "node:test";
import assert from "node:assert/strict";

const lib = () => import("../app/renderer/src/features/terminal/find.ts");

test("the bar says which match you are on, and how many there are", async () => {
  const { label } = await lib();
  assert.equal(label("err", { index: 0, count: 48 }), "1 of 48");
  assert.equal(label("err", { index: 47, count: 48 }), "48 of 48");
  assert.equal(label("err", { index: 0, count: 1 }), "1 of 1");
});

test("nothing is said about an empty field", async () => {
  const { label } = await lib();
  assert.equal(label("", { index: 0, count: 5 }), "");
  assert.equal(label("", null), "");
});

test("a query with nothing behind it says so", async () => {
  const { label } = await lib();
  assert.equal(label("err", { index: -1, count: 0 }), "no matches");
  assert.equal(label("err", null), "no matches");       // before the first answer
  assert.equal(label("err", undefined), "no matches");
});

test("past the highlight limit the count stands on its own", async () => {
  const { label } = await lib();
  // The addon reports -1 for the active match once it stops highlighting them.
  assert.equal(label("e", { index: -1, count: 4210 }), "4210 matches");
  assert.equal(label("e", { index: -1, count: 1 }), "1 match");
});

test("a match is drawn behind text whose colour is not ours to choose", async () => {
  const { decorations, COLOURS } = await lib();
  for (const mode of ["dark", "light"] as const) {
    const d = decorations(mode, "#f2a93b");
    assert.equal(d.matchBackground, COLOURS[mode].match);
    assert.equal(d.activeMatchBackground, COLOURS[mode].active);
    // Both ruler colours are required by the addon, or nothing is marked there.
    assert.ok(d.matchOverviewRuler && d.activeMatchColorOverviewRuler);
    assert.equal(d.activeMatchBorder, "#f2a93b");
    // #RRGGBB is the only form the addon accepts for the backgrounds.
    assert.match(d.matchBackground, /^#[0-9a-f]{6}$/);
    assert.match(d.activeMatchBackground, /^#[0-9a-f]{6}$/);
  }
});

test("an unknown theme still gets usable colours", async () => {
  const { decorations, COLOURS } = await lib();
  assert.equal(decorations("sepia" as "dark", "#000000").matchBackground, COLOURS.dark.match);
});
