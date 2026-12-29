import { test } from "node:test";
import assert from "node:assert/strict";
import { files } from "./helpers/window.ts";
import type { FileSource } from "../app/types/state.ts";
import type {} from "../app/renderer/src/owl.ts";   // that a window has `owl`
import { onDisk, previewFrom } from "../app/renderer/src/features/files/ondisk.ts";

// What the window asked for, by name and by what it named.
const asked: string[] = [];
const says = (what: string) => async (where: string, path: string) => { asked.push(`${what} ${where} ${path}`); return { text: "" }; };
Object.assign(globalThis, { window: { owl: {
  sftp: { preview: says("sftp.preview"), read: says("sftp.read"), save: says("sftp.save") },
  files: { previewIn: says("previewIn"), readIn: says("readIn"), saveIn: says("saveIn") },
} } });

async function all(source: FileSource): Promise<string[]> {
  asked.length = 0;
  await previewFrom(source, source.path);
  await onDisk(source).read();
  await onDisk(source).save("x", null);
  return [...asked];
}

test("a file is read and saved on the machine of its pane, not of its tab", async () => {
  const web = { id: "srv-a", name: "web" };
  const tab = files("F1", { server: web, beside: { rel: "" } });
  const explorer = { group: "work" };

  // Both panes are in a tab on a server, and only one of them is that server.
  assert.deepEqual(await all({ tab, explorer, side: {}, path: "package.json" }),
    ["previewIn work package.json", "readIn work package.json", "saveIn work package.json"]);
  assert.deepEqual(await all({ tab, explorer, side: { server: web }, path: "/etc/hosts" }),
    ["sftp.preview srv-a /etc/hosts", "sftp.read srv-a /etc/hosts", "sftp.save srv-a /etc/hosts"]);
  // Opened from no pane, the tab is what says.
  assert.deepEqual((await all({ tab, path: "/etc/hosts" }))[0], "sftp.preview srv-a /etc/hosts");
});
