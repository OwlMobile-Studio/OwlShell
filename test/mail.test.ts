import test from "node:test";
import assert from "node:assert/strict";
import { reactive } from "vue";
import { MAX_HELPERS, MAX_QUEUE, MAX_ROUNDS, Mail, plainText, typedAfter } from "../app/renderer/src/features/links/mail.ts";
import { readSpaces } from "../app/renderer/src/features/groups/spaces.ts";
import { saveGroup } from "../app/renderer/src/features/groups/workspace.ts";
import type { World } from "../app/renderer/src/features/links/mail.ts";

// Reactive, as the window has it: what is read from it is then another object
// than what was put in.
function desk() {
  const busy = new Set<string>(), gone = new Set<string>(), said: [tab: string, text: string][] = [], told: string[] = [];
  const now = { takes: true, reply: "made art/a.png" as string | null | { failed: string } };
  let n = 0;
  const w: World = {
    free: t => !busy.has(t), name: t => (gone.has(t) ? null : t),
    say: async (t, text) => { if (!now.takes) return false; busy.add(t); said.push([t, text]); mail.began(t); return true; },
    reply: async () => now.reply, tell: (t, what) => { told.push(`${t} ${what}`); }, tag: () => `owl-${++n}`, now: () => 1,
  };
  const mail = reactive(new Mail(w)) as Mail;
  const end = async (t: string, bad = false) => { busy.delete(t); await mail.ended(t, bad); await mail.pump(); };
  const to = (t: string) => said.filter(s => s[0] === t).map(s => s[1]);
  return { mail, busy, gone, said, told, now, end, to };
}

test("one Claude gives several tabs work at once, and hears from each by its name", async () => {
  const d = desk();
  d.busy.add("Claude");                                  // it is in its turn while it sends
  for (const t of ["Fox", "Owl"]) assert.equal(d.mail.join(t, "Claude"), null);
  assert.deepEqual(d.mail.send("Claude", "Fox", "brief 1"), { n: 1, ahead: 0 });
  assert.deepEqual(d.mail.send("Claude", "Owl", "brief 2"), { n: 1, ahead: 0 });
  assert.deepEqual(d.mail.send("Claude", "Fox", "brief 3"), { n: 2, ahead: 1 });
  await d.mail.pump();
  assert.equal(d.said.length, 2);                        // both are at work, and the third waits
  assert.match(d.to("Fox")[0], /^\[owl-1\] Message 1 from Claude.*\n\nbrief 1/);
  assert.match(d.to("Owl")[0], /brief 2/);

  await d.end("Owl");
  assert.equal(d.to("Claude").length, 0);                // not in the middle of its turn
  await d.end("Claude");
  assert.match(d.to("Claude")[0], /not from the person\.\n\nOwl finished message 1\. Its reply:\n\nmade art\/a\.png/);
  assert.match(d.to("Claude")[0], /Still to come\. Fox: working on message 1, 1 waiting\./);

  await d.end("Fox");
  assert.match(d.to("Fox")[1], /brief 3/);
  await d.end("Fox");
  assert.equal(d.mail.waitsFor("Claude"), true);
  await d.end("Claude");                                 // two came in the meantime, and go together
  assert.equal(d.to("Claude").length, 2);
  assert.match(d.to("Claude")[1], /Fox finished message 1[^]*Fox finished message 2[^]*Nothing else is being worked on/);
  assert.equal(d.mail.waitsFor("Claude"), false);        // so this turn's end is worth telling
});

test("what you ask a helper yourself is not passed on, and a message waits for it", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude");
  d.busy.add("Fox");
  d.mail.send("Claude", "Fox", "x");
  await d.mail.pump();
  assert.equal(d.said.length, 0);
  await d.end("Fox");                                    // your turn ended, and only now is it given
  assert.equal(d.to("Claude").length, 0);
  assert.equal(d.to("Fox").length, 1);
});

test("a tab works for one at most, and not in circles or without end", () => {
  const d = desk();
  assert.equal(d.mail.join("Fox", "Claude"), null);
  assert.match(d.mail.join("Fox", "Other")!, /works for Claude already/);
  assert.match(d.mail.join("Owl", "Fox")!, /works for Claude itself/);
  assert.match(d.mail.join("Claude", "Other")!, /Others work for Claude/);
  assert.match(d.mail.join("Claude", "Claude")!, /itself/);
  for (let i = 1; i < MAX_HELPERS; i++) assert.equal(d.mail.join(`h${i}`, "Claude"), null);
  assert.match(d.mail.join("more", "Claude")!, /as many as it can/);
  for (let i = 0; i < MAX_QUEUE; i++) d.mail.send("Claude", "Fox", "x");
  assert.ok("error" in d.mail.send("Claude", "Fox", "x"));
  assert.ok("error" in d.mail.send("Other", "Fox", "x"));
});

test("stopping drops everything, until you say something", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude"); d.mail.join("Owl", "Claude");
  d.mail.send("Claude", "Fox", "1"); d.mail.send("Claude", "Fox", "2");
  await d.mail.pump();
  assert.deepEqual(d.mail.stop("Claude"), ["Fox"]);
  await d.end("Fox");
  assert.equal(d.said.length, 1);
  assert.ok("error" in d.mail.send("Claude", "Fox", "3"));
  d.mail.spoke("Claude");
  assert.ok("n" in d.mail.send("Claude", "Fox", "3"));
});

test("it stops by itself after so many rounds without you", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude");
  for (let i = 0; i < MAX_ROUNDS + 3; i++) { d.mail.send("Claude", "Fox", "x"); await d.mail.pump(); await d.end("Fox"); d.busy.delete("Claude"); }
  assert.equal(d.to("Claude").length, MAX_ROUNDS);
  assert.equal(d.told.length, 1);
  d.mail.spoke("Claude");
  await d.mail.pump();
  assert.equal(d.to("Claude").length, MAX_ROUNDS + 1);
});

test("an agent that fails is paused, and Claude and you are told", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude");
  d.mail.send("Claude", "Fox", "1"); d.mail.send("Claude", "Fox", "2");
  await d.mail.pump();
  await d.end("Fox", true);
  assert.equal(d.to("Fox").length, 1);
  assert.match(d.to("Claude")[0], /Message 1 to Fox was not finished: it stopped with an error/);
  assert.match(d.told[0], /^Fox is paused/);
  assert.equal(d.mail.waitsFor("Claude"), false);        // it will not go on without you
  d.mail.pause("Fox", false);
  await d.mail.pump();
  assert.match(d.to("Fox")[1], /\n\n2\n\n/);

  d.now.takes = false;
  await d.end("Fox"); d.mail.send("Claude", "Fox", "3");
  await d.mail.pump();
  assert.match(d.mail.link("Fox")!.why, /did not take/);
});

test("an agent that ended before it took a message does not keep Claude waiting", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude");
  d.mail.quit("Fox");
  assert.equal(d.told.length, 0);                        // nothing waits for it, so nobody cares
  d.busy.add("Fox");
  d.mail.send("Claude", "Fox", "1");
  d.mail.quit("Fox"); d.mail.quit("Fox");
  await d.mail.pump();
  assert.equal(d.told.length, 1);
  assert.match(d.to("Claude")[0], /Message 1 to Fox was not finished: the agent in it has ended/);
});

test("a tab that is closed says so by its name", async () => {
  const d = desk();
  d.busy.add("Claude");
  d.mail.join("Fox", "Claude");
  d.mail.send("Claude", "Fox", "1");
  await d.mail.pump();
  d.gone.add("Fox");
  d.mail.forget("Fox");
  await d.end("Claude");
  assert.match(d.to("Claude")[0], /Fox no longer works for you: its tab was closed\. One message was not finished/);
  d.mail.forget("Claude");
  assert.equal(d.mail.bosses.length, 0);
});

test("half typed text is noticed, and keys that are no text are not", () => {
  const type = (...keys: string[]) => keys.reduce(typedAfter, 0);
  assert.equal(type("h", "i"), 2);
  assert.equal(type("h", "i", "\r"), 0);
  assert.equal(type("h", "\x7f", "\x7f"), 0);
  assert.equal(type("h", "\x03"), 0);
  assert.ok(type("h", "\r".padStart(2, "\x1b")) > 1);    // Alt+Enter is a new line
  assert.ok(type("\x1b[200~pasted\x1b[201~") > 0);
  assert.ok(type("\x1b[A") > 0);
  assert.equal(type("\x1b[B", "\x1b[I", "\x1b[<0;3;4M", "\x1b]11;rgb:0/0/0\x1b\\", "\x1b"), 0);
});

test("nothing in a message is a key", () => {
  assert.equal(plainText("a\x1b[201~\r\nb\x03\tc\x9bd"), "a[201~\nb\tcd");
});

test("that Claude may use other agents is kept with its group, and nothing but true counts", () => {
  const back = (agentTabs: unknown) => readSpaces({ workspaces: [], activeWorkspace: null, activeGroup: 0, groups: [{ ...saveGroup({ id: "g", name: "Art", space: "s", tabs: [], agentTabs: true }), agentTabs }] }, () => "s").groups[0].agentTabs;
  assert.equal(saveGroup({ id: "g", name: "Art", space: "s", tabs: [], agentTabs: true }).agentTabs, true);
  assert.equal(back(true), true);
  assert.equal(back("yes"), undefined);
});

test("one that says it is done and has failed is paused, and Claude is told why", async () => {
  const d = desk();
  d.mail.join("Fox", "Claude");
  d.mail.send("Claude", "Fox", "1"); d.mail.send("Claude", "Fox", "2");
  await d.mail.pump();
  d.now.reply = { failed: "Your credit is used up." };
  await d.end("Fox");
  assert.match(d.to("Claude")[0], /Message 1 to Fox was not finished: it stopped with an error: Your credit is used up\. It is paused/);
  assert.deepEqual(d.told, ["Fox is paused: it stopped with an error: Your credit is used up"]);
  assert.equal(d.to("Fox").length, 1);                   // the second waits
});
