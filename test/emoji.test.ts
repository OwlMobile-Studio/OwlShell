import { test } from "node:test";
import assert from "node:assert/strict";

const lib = () => import("../app/renderer/src/features/groups/emoji.ts");

test("an emoji goes in front, takes the place of another, and comes off", async () => {
  const { withEmoji, leading } = await lib();
  assert.equal(withEmoji("Work", "🚀"), "🚀 Work");
  assert.equal(withEmoji("🚀 Work", "🦉"), "🦉 Work");
  assert.equal(withEmoji("🚀Work", null), "Work");
  assert.equal(withEmoji("👩‍💻 Work", "❄️"), "❄️ Work", "one made of several characters goes whole");
  assert.equal(withEmoji("", "🚀"), "🚀 ");
  assert.equal(withEmoji("Work 🚀", "🦉"), "🦉 Work 🚀", "one elsewhere is yours");
  assert.equal(withEmoji("2 days", "🦉"), "🦉 2 days", "a digit is not an emoji");
  assert.equal(leading(" 🚀 Work"), "🚀");
  assert.equal(leading("2 days"), null);
});

test("every one offered is a single emoji, and offered once", async () => {
  const { TAB_ICONS, allEmoji, suggested, leading } = await lib();
  const all = allEmoji().flatMap(([, list]) => list);
  assert.ok(all.length > 1800);
  for (const e of all) {
    assert.equal(leading(`${e.emoji} x`), e.emoji, e.name);
    assert.ok(e.name, e.emoji);
  }
  assert.equal(new Set(all.map(e => e.emoji)).size, all.length);
  for (const [label] of allEmoji()) assert.ok(TAB_ICONS[label], `${label} has a tab icon`);
  assert.ok(suggested().every(Boolean), "each suggestion is in the list");
});

test("search finds by name, by other words, and by the emoji itself", async () => {
  const { findEmoji } = await lib();
  const first = (q: string) => findEmoji(q)[0]?.emoji;
  const has = (q: string, e: string) => assert.ok(findEmoji(q).some(f => f.emoji === e), `${q} finds ${e}`);
  assert.equal(first("rocket"), "🚀");
  assert.equal(first("Owl"), "🦉");
  assert.equal(first("cat"), "🐈");
  assert.equal(first("🐳"), "🐳");
  has("deploy", "🚀");
  has("vietnam", "🇻🇳");
  has("face cat", "🐱");
  has("rock", "🚀");
  assert.deepEqual(findEmoji("zzzz"), []);
  assert.deepEqual(findEmoji("rocket zzzz"), []);
  assert.deepEqual(findEmoji("!"), []);
});
