import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A new folder of a test's own, gone when its file has run. The real path: on
// some systems the temporary folder is itself a link.
const made: string[] = [];
process.on("exit", () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

export function tmp(name: string) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `owl-${name}-`)));
  made.push(dir);
  return dir;
}
