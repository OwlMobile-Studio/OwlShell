import { test } from "node:test";
import assert from "node:assert/strict";

const lib = () => import("../app/renderer/src/features/terminal/animals.ts");

test("an agent tab is called after an animal, from the first one on", async () => {
  const { animalName, ANIMALS } = await lib();
  assert.equal(animalName("Claude", [], () => 0), "Claude.Rabbit 🐰");
  assert.equal(animalName("Claude", [], () => 0.9999), `Claude.${ANIMALS.at(-1)}`);
});

test("an animal is not used twice, not even by another agent", async () => {
  const { animalName } = await lib();
  assert.equal(animalName("Codex", ["Claude.Rabbit 🐰"], () => 0), "Codex.Tiger 🐯");
});

test("names stay different once every animal is out", async () => {
  const { animalName, ANIMALS } = await lib();
  const open: string[] = [];
  for (let i = 0; i < ANIMALS.length * 3; i++) open.push(animalName("Claude", open));
  assert.equal(new Set(open).size, open.length);
  assert.ok(open.slice(0, ANIMALS.length).every(n => !/\d$/.test(n)));
});
