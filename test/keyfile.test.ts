import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fixKey, keyAccess, modeAccess, windowsAccess } from "../app/keyfile.ts";
import { tmp } from "./helpers/tmp.ts";

const WIN = process.platform === "win32";
const ME = "S-1-5-21-1-2-3-1001";

test("on Windows only you, SYSTEM and Administrators may have a key", () => {
  const mine = [{ sid: ME, name: "PC\\me" }, { sid: "S-1-5-18", name: "NT AUTHORITY\\SYSTEM" }, { sid: "S-1-5-32-544", name: "BUILTIN\\Administrators" }];
  assert.deepEqual(windowsAccess({ me: ME, owner: ME, who: mine }), { state: "ok" });
  // One entry comes back as itself, not in a list.
  assert.deepEqual(windowsAccess({ me: ME, owner: ME, who: mine[0] }), { state: "ok" });
  assert.deepEqual(windowsAccess({ me: ME, owner: ME, who: [...mine, { sid: "S-1-5-32-545", name: "BUILTIN\\Users" }, { sid: "S-1-5-11", name: "NT AUTHORITY\\Authenticated Users" }] }),
    { state: "open", who: ["BUILTIN\\Users", "NT AUTHORITY\\Authenticated Users"] });
  // By SID, whatever language the names are in; one with no name is shown by its SID.
  assert.deepEqual(windowsAccess({ me: ME, owner: ME, who: [{ sid: "S-1-5-21-9-9-9-500" }] }), { state: "open", who: ["S-1-5-21-9-9-9-500"] });
  assert.deepEqual(windowsAccess({ me: ME, owner: "S-1-5-21-9-9-9-500", who: mine }), { state: "open", who: ["its owner, S-1-5-21-9-9-9-500"] });
  for (const said of [null, "x", {}, { me: ME }]) assert.equal(windowsAccess(said).state, "unknown");
});

test("on Linux nothing for the group or for others, when the key is yours", () => {
  assert.deepEqual(modeAccess(0o100600, 1000, 1000), { state: "ok" });
  assert.deepEqual(modeAccess(0o100400, 1000, 1000), { state: "ok" });
  assert.deepEqual(modeAccess(0o100644, 1000, 1000), { state: "open", who: ["its group", "everyone"] });
  assert.deepEqual(modeAccess(0o100640, 1000, 1000), { state: "open", who: ["its group"] });
  // ssh does not look at the mode of a key that someone else owns.
  assert.deepEqual(modeAccess(0o100640, 0, 1000), { state: "ok" });
  assert.deepEqual(modeAccess(0o100644, 0, 1000), { state: "ok" });
});

test("what is not there, or not a whole path, is said so", async () => {
  const dir = tmp("key");
  assert.deepEqual(await keyAccess(path.join(dir, "none")), { state: "missing" });
  assert.deepEqual(await keyAccess(dir), { state: "missing" });
  assert.equal((await keyAccess("id_ed25519")).state, "unknown");
});

// The real thing: a key that others can read is found, and made yours alone.
test("a key that others can use is made yours alone", async () => {
  const dir = tmp("key"), key = path.join(dir, "id_test");
  fs.writeFileSync(key, "not a real key\n");
  if (WIN) execFileSync("icacls", [key, "/grant", "*S-1-5-32-545:(R)"], { stdio: "ignore" });     // BUILTIN\Users
  else fs.chmodSync(key, 0o644);
  const before = await keyAccess(key);
  assert.equal(before.state, "open");
  assert.deepEqual(await fixKey(key), { state: "ok" });
  if (!WIN) assert.equal(fs.statSync(key).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(key, "utf8"), "not a real key\n", "what is in it stays");
});
