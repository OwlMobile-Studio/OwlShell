import { test } from "node:test";
import assert from "node:assert/strict";
import { files, server, shell } from "./helpers/window.ts";
import type { FileSource } from "../app/types/state.ts";

const lib = () => import("../app/renderer/src/features/files/filetabs.ts");

const tabs = (...names: string[]) => names.map(name => ({ name, path: name }));

test("two tabs are the same file only when the same thing resolves the path", async () => {
  const { fileKey } = await lib();
  const inOwl = { tab: files("F1"), explorer: { group: "OwlShell" }, path: "app/store.js" };
  const inOther = { tab: files("F2"), explorer: { group: "Notes" }, path: "app/store.js" };
  assert.notEqual(fileKey(inOwl), fileKey(inOther));
  assert.equal(fileKey(inOwl), fileKey({ tab: files("F1"), explorer: { group: "OwlShell" }, path: "app/store.js" }));

  // A name typed in one shell is not the same file as the same name in another.
  const here = { tab: shell("1", { sessionId: "s1" }), path: "notes.txt" };
  const there = { tab: shell("2", { sessionId: "s2" }), path: "notes.txt" };
  assert.notEqual(fileKey(here), fileKey(there));
});

test("a file on this computer is one file, from a shell or from any group", async () => {
  const { fileKey } = await lib();
  const real = "/p/notes.txt";
  const typed = { tab: shell("1"), path: "/p/notes.txt", real }, picked = { tab: files("F1"), explorer: { group: "g" }, path: "notes.txt", real };
  assert.equal(fileKey(typed), fileKey(picked));
  assert.notEqual(fileKey(typed), fileKey({ ...typed, real: "/q/notes.txt" }));
  // The same path on a server is not it.
  assert.notEqual(fileKey(typed), fileKey({ tab: server("5"), path: real }));
});

test("a rename reaches the file however it was opened, and no other", async () => {
  const { moved } = await lib();
  const from = { group: "g" };
  const typed = { tab: shell("1"), path: "/p/src/a.ts", real: "/p/src/a.ts" };
  assert.deepEqual(moved(typed, from, "src/a.ts", "src/b.ts", "/p/src/a.ts"), { path: "/p/src/b.ts", real: "/p/src/b.ts" });
  assert.deepEqual(moved(typed, from, "src", "lib", "/p/src"), { path: "/p/lib/a.ts", real: "/p/lib/a.ts" });
  const boxed = { tab: shell("2"), path: "/work/src/a.ts", real: "/p/src/a.ts" };
  assert.equal(moved(boxed, from, "src", "lib", "/p/src")?.path, "/work/lib/a.ts");
  const picked = { tab: files("F1"), explorer: { group: "g" }, path: "src/a.ts", real: "/p/src/a.ts" };
  assert.deepEqual(moved(picked, from, "src", "lib", "/p/src"), { path: "lib/a.ts", real: "/p/lib/a.ts" });
  // Through a link its own name was not the one that changed.
  assert.deepEqual(moved({ ...typed, path: "/p/xa.ts" }, from, "src/a.ts", "src/b.ts", "/p/src/a.ts"), { path: "/p/xa.ts", real: "/p/src/b.ts" });
  assert.equal(moved(typed, from, "sr", "lib", "/p/sr"), null);
  assert.equal(moved({ tab: server("5"), path: "/p/src/a.ts" }, from, "src", "lib", "/p/src"), null);
});

test("closing a tab you are not looking at leaves you where you were", async () => {
  const { afterClose } = await lib();
  const [a, b, c] = tabs("a", "b", "c");
  assert.equal(afterClose([a, b, c], [a], c), c);
  assert.equal(afterClose([a, b, c], [a, b], c), c);
});

test("closing the tab you are looking at moves right, or left at the end", async () => {
  const { afterClose } = await lib();
  const [a, b, c, d, e] = tabs("a", "b", "c", "d", "e");
  const all = [a, b, c, d, e];
  assert.equal(afterClose(all, [a], a), b);          // first: the one that slid into place
  assert.equal(afterClose(all, [d], d), e);          // middle: the one to the right
  assert.equal(afterClose(all, [e], e), d);          // last: nothing right, so left
});

test("closing several, including the one on screen", async () => {
  const { afterClose } = await lib();
  const [a, b, c, d] = tabs("a", "b", "c", "d");
  const all = [a, b, c, d];
  assert.equal(afterClose(all, [b, c], c), d);       // next one still standing
  assert.equal(afterClose(all, [c, d], d), b);       // the tail went, so back up
  assert.equal(afterClose(all, all.filter(t => t !== b), a), b);   // all but one
});

test("closing everything leaves nothing", async () => {
  const { afterClose } = await lib();
  const all = tabs("a", "b");
  assert.equal(afterClose(all, all, all[0]), null);
  // And with nothing on screen to begin with, nothing comes of it.
  assert.equal(afterClose(all, [all[0]], null), all[1]);
});

test("a tab dropped in a gap lands in that gap", async () => {
  const { reorder } = await lib();
  const names = (list: { name: string }[]) => list.map(t => t.name).join("");
  const all = tabs("a", "b", "c", "d");

  // `to` counts gaps in the list as it stands: 0 is before "a", 4 is the end.
  assert.equal(names(reorder(all, 0, 2)), "bacd");   // a, into the gap before c
  assert.equal(names(reorder(all, 3, 1)), "adbc");   // d, into the gap before b
  assert.equal(names(reorder(all, 1, 4)), "acdb");   // b, to the end
  assert.equal(names(reorder(all, 3, 0)), "dabc");   // d, to the front
});

test("dropping a tab back where it already is changes nothing", async () => {
  const { reorder } = await lib();
  const names = (list: { name: string }[]) => list.map(t => t.name).join("");
  const all = tabs("a", "b", "c");
  // Both gaps either side of "b" are "b" staying put.
  assert.equal(names(reorder(all, 1, 1)), "abc");
  assert.equal(names(reorder(all, 1, 2)), "abc");
  // The original is never touched, whatever happens.
  assert.equal(names(all), "abc");
});

test("a drop that makes no sense leaves the strip alone", async () => {
  const { reorder } = await lib();
  const all = tabs("a", "b");
  assert.equal(reorder(all, -1, 1), all);
  assert.equal(reorder(all, 5, 0), all);
  assert.equal(reorder(all, NaN, 0), all);          // an unreadable dataTransfer
});

test("two servers browsed from one group are not the same file", async () => {
  const { fileKey } = await lib();
  const onA = { tab: files("F1", { server: { id: "srv-a", name: "web" } }), explorer: { group: "work" }, path: "/etc/hosts" };
  const onB = { tab: files("F2", { server: { id: "srv-b", name: "web" } }), explorer: { group: "work" }, path: "/etc/hosts" };
  assert.notEqual(fileKey(onA), fileKey(onB));

  // But one machine and one path is one file, from whichever tab.
  const alsoA = { tab: server("T9", { server: { id: "srv-a", name: "web", where: "" } }), path: "/etc/hosts" };
  assert.equal(fileKey(onA), fileKey(alsoA));

  // And nothing changes for files that have no server at all.
  assert.equal(fileKey({ tab: files("F1"), explorer: { group: "work" }, path: "a.txt" }), "work|a.txt");
});

test("a rename carries along whatever sat under it", async () => {
  const { movedTo } = await lib();
  assert.equal(movedTo("old.txt", "old.txt", "new.txt"), "new.txt");
  assert.equal(movedTo("dir/a.txt", "dir", "other"), "other/a.txt");
  assert.equal(movedTo("dir/deep/a.txt", "dir", "other"), "other/deep/a.txt");
  assert.equal(movedTo("/srv/app/x.js", "/srv/app", "/srv/web"), "/srv/web/x.js");

  // Not a prefix of the path, only of its text.
  assert.equal(movedTo("dirty.txt", "dir", "other"), null);
  assert.equal(movedTo("other.txt", "old.txt", "new.txt"), null);
});

test("an explorer only renames files from the machine it is showing", async () => {
  const { sameSource } = await lib();
  const localFile = { explorer: { group: "work" }, tab: files("F1"), path: "a.txt" };
  const onServer = { explorer: { group: "work" }, tab: files("F2", { server: { id: "srv-a", name: "web" } }), path: "/a.txt" };
  const onOther = { explorer: { group: "work" }, tab: files("F3", { server: { id: "srv-b", name: "web" } }), path: "/a.txt" };

  // A server explorer reaches its own server's files and nothing else.
  assert.ok(sameSource(onServer, { server: { id: "srv-a" } }));
  assert.ok(!sameSource(onOther, { server: { id: "srv-a" } }));
  assert.ok(!sameSource(localFile, { server: { id: "srv-a" } }));

  // A local explorer reaches its group's files -- and not a server's, even
  // though that explorer was opened from the same group and says so.
  assert.ok(sameSource(localFile, { group: "work" }));
  assert.ok(!sameSource(onServer, { group: "work" }));
  assert.ok(!sameSource(localFile, { group: "home" }));

  // Nothing matches nothing.
  assert.ok(!sameSource(localFile, {}));
  assert.ok(!sameSource({} as FileSource, { group: "work" }));
});

// ---- two panes in one tab -------------------------------------------------
// A tab on a server may show this computer's files beside them. The tab then
// no longer says which machine a file came from; the pane it was opened in
// does, and the tab is only asked when no pane did.

test("the side a file was opened in beats the tab it was opened from", async () => {
  const { serverOf } = await lib();
  const onServer = files("F1", { server: { id: "srv-a", name: "web" } });

  // No side: the tab answers, as it does everywhere a file is opened from
  // somewhere that is not an explorer.
  assert.equal(serverOf({ tab: onServer, path: "/a.txt" })?.id, "srv-a");
  assert.equal(serverOf({ tab: files("F2"), path: "a.txt" }), null);

  // A side: it answers, even when the tab would have said otherwise.
  assert.equal(serverOf({ tab: onServer, path: "a.txt", side: {} }), null);
  assert.equal(serverOf({ tab: files("F2"), path: "/a.txt", side: { server: { id: "srv-a", name: "web" } } })?.id, "srv-a");
});

test("this computer's files beside a server's are this computer's", async () => {
  const { fileKey, sameSource } = await lib();
  const tab = files("F1", { server: { id: "srv-a", name: "web" }, beside: { rel: "" } });
  const here: FileSource = { tab, side: {}, explorer: { group: "work" }, path: "app/store.ts" };
  const there: FileSource = { tab, side: { server: { id: "srv-a", name: "web" } }, explorer: { group: "work" }, path: "/etc/hosts" };

  // The left pane's file is the group's, and is the same file as one opened
  // from an ordinary explorer on that group.
  assert.equal(fileKey(here), "work|app/store.ts");
  assert.equal(fileKey(here), fileKey({ tab: files("F9"), explorer: { group: "work" }, path: "app/store.ts" }));
  // Not the same file as the server's, even at the same path.
  assert.notEqual(fileKey({ ...here, path: "/etc/hosts" }), fileKey(there));

  // A rename on one side never reaches the other.
  assert.ok(sameSource(here, { group: "work" }));
  assert.ok(!sameSource(here, { server: { id: "srv-a" } }));
  assert.ok(sameSource(there, { server: { id: "srv-a" } }));
  assert.ok(!sameSource(there, { group: "work" }));
});
