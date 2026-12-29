import test from "node:test";
import assert from "node:assert";

const icon = async (name: string) => (await import("../app/renderer/src/features/files/fileicons.ts")).fileIcon(name);

test("a language is told by its extension, whatever the case", async () => {
  assert.equal((await icon("main.go")).letters, "GO");
  assert.equal((await icon("storage_node_sync.test.ts")).letters, "TS");
  assert.equal((await icon("README.MD")).letters, "M");
});

test("a name that says more than its ending wins", async () => {
  assert.equal((await icon("package.json")).drawing, "braces");
  assert.equal((await icon("package-lock.json")).drawing, "lock");
  assert.equal((await icon("CMakeLists.txt")).letters, "CM");
  assert.equal((await icon("Dockerfile.dev")).letters, "DK");
  assert.equal((await icon(".env.local")).drawing, "sliders");
});

test("anything unknown is a plain file, and a folder is a folder", async () => {
  assert.equal((await icon("go")).drawing, "file");
  assert.equal((await icon("constructor")).drawing, "file");
  assert.equal((await icon("a.constructor")).drawing, "file");
  assert.equal((await icon("docs/")).drawing, "folder");
});
