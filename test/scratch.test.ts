import { test } from "node:test";
import assert from "node:assert/strict";
import { atEdge, emptiedBy, look, MAX_SENT, remember, runsEach, toSend } from "../app/renderer/src/features/terminal/scratch.ts";

test("the selected text is sent, or everything", () => {
  assert.equal(toSend("ls", "cd /tmp\nls"), "ls");
  assert.equal(toSend("", "cd /tmp\nls"), "cd /tmp\nls");
  assert.equal(toSend(" \n", "ls"), "ls", "a selection of nothing is none");
});

test("the end of the last line is not sent, being Enter to a shell", () => {
  assert.equal(toSend("", "ls\n\n"), "ls");
  assert.equal(toSend("ls\r\n", "x"), "ls");
  assert.equal(toSend("", "  ls "), "  ls ", "a space before it keeps it out of the history");
});

test("you are asked only where each line would run by itself", () => {
  assert.equal(runsEach("a\nb", false), true);
  assert.equal(runsEach("a\nb", true), false);
  assert.equal(runsEach("a", false), false);
});

test("what was sent is kept newest first, once each, and only the last hundred", () => {
  assert.deepEqual(remember(["b", "a"], "a"), ["a", "b"]);
  assert.deepEqual(remember(["a"], " \n"), ["a"]);
  let list: string[] = [];
  for (let i = 0; i < 130; i++) list = remember(list, `c${i}`);
  assert.equal(list.length, MAX_SENT);
  assert.deepEqual([list[0], list.at(-1)], ["c129", "c30"]);
});

test("Up goes back through it, and Down returns to what was typed", () => {
  const list = ["new", "old"];
  const one = look(list, null, "draft", "back")!, two = look(list, one, one.shown, "back")!;
  assert.deepEqual([one.shown, two.shown], ["new", "old"]);
  assert.equal(look(list, two, two.shown, "back"), null, "none before the oldest");
  const back = look(list, two, two.shown, "on")!, typed = look(list, back, back.shown, "on")!;
  assert.deepEqual([back.shown, typed.shown], ["new", "draft"]);
  assert.equal(look(list, typed, typed.shown, "on"), null);
  assert.equal(look([], null, "", "back"), null);
});

test("what is there already is passed over, and an edit starts anew", () => {
  assert.equal(look(["same", "old"], null, "same", "back")?.shown, "old");
  const one = look(["new", "old"], null, "", "back")!;
  assert.deepEqual(look(["new", "old"], one, "new!", "back"), { at: 0, draft: "new!", shown: "new" });
});

test("the arrows move between lines until there is none that way", () => {
  assert.ok(atEdge("a\nb", 1, "back") && !atEdge("a\nb", 2, "back"));
  assert.ok(atEdge("a\nb", 2, "on") && !atEdge("a\nb", 1, "on"));
  assert.ok(atEdge("", 0, "back") && atEdge("", 0, "on"));
});

test("running everything empties the pad, and nothing else does", () => {
  assert.equal(emptiedBy(true, ""), true);
  assert.equal(emptiedBy(true, " \n"), true, "a selection of nothing is none");
  assert.equal(emptiedBy(true, "ls"), false, "only part of it ran: the rest stays");
  assert.equal(emptiedBy(false, ""), false, "Insert leaves it to be finished at the prompt");
});
