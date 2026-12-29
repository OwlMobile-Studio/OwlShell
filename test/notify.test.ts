import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Notifier, clean } from "../app/notify.ts";
import type { Notification } from "./helpers/fakes.ts";
import type { Toast } from "../app/types/ipc.ts";


function fake() {
  const made: N[] = [];
  class N extends EventEmitter {
    static isSupported() { return true; }
    title: string;
    closed = false;
    constructor(o: { title: string }) { super(); this.title = o.title; made.push(this); }
    show() {}
    close() { this.closed = true; this.emit("close"); }
  }
  return { N: N as unknown as Notification, made };
}

test("one per tab every five seconds, and the newest replaces the last", () => {
  const { N, made } = fake();
  let now = 1000;
  const n = new Notifier({ Notification: N, onClick() {}, now: () => now });
  assert.equal(n.show({ key: "L1", title: "Task complete", body: "a" }), true);
  for (let i = 0; i < 1000; i++) n.show({ key: "L1", title: "Task complete", body: "flood" });
  assert.equal(made.length, 1);
  assert.equal(n.show({ key: "L2", title: "Task complete", body: "other tab" }), true);
  now += 5000;
  assert.equal(n.show({ key: "L1", title: "Task complete", body: "b" }), true);
  assert.equal(made[0].closed, true);
  assert.equal(made.length, 3);
});

test("a click says which tab, and nothing else", () => {
  const { N, made } = fake();
  const clicked: string[] = [];
  const n = new Notifier({ Notification: N, onClick: k => clicked.push(k) });
  n.show({ key: "Rpin:3", title: "Task complete", body: "x" });
  made[0].emit("click");
  assert.deepEqual(clicked, ["Rpin:3"]);
});

test("text from a tab is one short plain line", () => {
  assert.equal(clean("a\x1b]0;evil\x07b\n<b>c</b>"), "a ]0;evil b b c /b");
  assert.equal(clean("x".repeat(500)).length, 100);
  assert.equal(clean(undefined), "");
});

test("the toast says the same, is limited the same, and needs no desktop", () => {
  const toasts: Toast[] = [];
  const { N, made } = fake();
  const n = new Notifier({ Notification: N, onClick() {}, onToast: t => toasts.push(t) });
  for (let i = 0; i < 3; i++) n.show({ key: "L1", title: "<b>G.Claude</b>\n: Task complete!", body: "" });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, made[0].title);
  const none = new Notifier({ Notification: { isSupported: () => false } as unknown as Notification, onClick() {}, onToast: t => toasts.push(t) });
  assert.equal(none.show({ key: "L2", title: "x" }), false);
  assert.equal(toasts.length, 2);
});

test("with the window in front there is only the toast", () => {
  const toasts: string[] = [];
  const { N, made } = fake();
  const n = new Notifier({ Notification: N, onClick() {}, onToast: t => toasts.push(t.key) });
  assert.equal(n.show({ key: "L1", title: "x" }, true), false);
  assert.equal(n.show({ key: "L2", title: "x" }, false), true);
  assert.deepEqual(toasts, ["L1", "L2"]);
  assert.equal(made.length, 1);
});
