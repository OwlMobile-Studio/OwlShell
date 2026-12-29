// SSH against a real server, the one in .env.ssh:  npm run test:ssh
// Only then, so that npm test stays off the network, and skipped when there is
// no .env.ssh. See .env.ssh.example.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { Askpass } from "../../app/askpass/index.ts";
import { Secrets } from "../../app/secrets.ts";
import { Sessions } from "../../app/sessions.ts";
import type { Exit } from "../../app/types/ipc.ts";
import type { Server } from "../../app/types/settings.ts";
import { keyring } from "../helpers/fakes.ts";
import { sshServer } from "../helpers/sshserver.ts";
import { tmp } from "../helpers/tmp.ts";

const asked = process.env.npm_lifecycle_event === "test:ssh";
const server = asked ? sshServer() : null;
// On Windows what ssh starts to ask is built first. See scripts/askpass.js.
const require = createRequire(import.meta.url);
if (asked) require("../../scripts/askpass.js").ensure();
// The helper runs in the app's own Node, Electron: it has no console of its own
// on Windows, which node would hide.
const ELECTRON: string = require("electron");

describe("a real SSH server", { skip: !asked ? "only with npm run test:ssh" : !server && "no .env.ssh" }, () => {
  const s = server!;

  test("it is there, and speaks SSH", async () => {
    const banner = await new Promise<string>((ok, no) => {
      const c = net.connect(s.port, s.host);
      c.setTimeout(10000, () => { c.destroy(); no(new Error(`${s.host}:${s.port} did not answer`)); });
      c.once("data", d => { c.destroy(); ok(String(d)); }).once("error", no);
    });
    assert.match(banner, /^SSH-2\.0-/);
  });

  // As OwlShell does it: the tab's own ssh, its askpass, and what is saved.
  test("a password typed in the tab is kept once it worked, and not asked for again", { skip: !s.password && "no OWL_SSH_PASSWORD" }, async () => {
    const { user, password } = s.password!;
    const dir = tmp("ssh");
    const secrets = new Secrets({ file: path.join(dir, "secrets.json"), safeStorage: keyring() });
    const ask = new Askpass(secrets), sessions = new Sessions();
    if (!ask.status().ok) throw new Error(ask.status().why!);
    const target: Server = { id: "live", name: "live", user, host: s.host, port: s.port, auth: "password", keyFile: null, folder: null, jump: null, used: 0 };
    const PROMPT = `${user}@${s.host.toLowerCase()}'s password:`;
    // What the tab shows, as text: ConPTY draws with escapes, even inside a word.
    const plain = (o: string) => o.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, "");
    // Its own known hosts, so yours are left as they are, and one try a connection.
    const args = ["-o", `UserKnownHostsFile=${path.join(dir, "known_hosts")}`, "-o", "StrictHostKeyChecking=accept-new",
                  "-o", "NumberOfPasswordPrompts=1", "-o", "ConnectTimeout=10", "-p", String(s.port), `${user}@${s.host}`, "echo WELCOME"];
    const go = (type: string | null) => new Promise<Exit & { out: string }>((resolve, reject) => {
      let out = "", sent = false;
      const job = ask.begin(target)!;
      job.env.OWL_ASKPASS_NODE = ELECTRON;
      const { id } = sessions.connect({ args, server: { id: "live", name: "live", where: s.host }, ask: job });
      const timer = setTimeout(() => { sessions.killAll(); reject(new Error(`no end: ${JSON.stringify(out)}`)); }, 30000);
      const onData = (_i: string, d: string) => {
        out += d;
        // Without its last space, which ConPTY may draw as a move of the cursor.
        if (type !== null && !sent && plain(out).includes(PROMPT)) { sent = true; setTimeout(() => sessions.write(id, `${type}\r`), 200); }
      };
      sessions.on("data", onData);
      sessions.once("exit", (_i, e) => { clearTimeout(timer); sessions.off("data", onData); resolve({ out, ...e }); });
    });
    try {
      const wrong = await go(`${password}-not`);
      assert.notEqual(wrong.exitCode, 0);
      assert.equal(secrets.has("live"), false, "a wrong one is not kept");

      const first = await go(password);
      assert.match(first.out, /WELCOME/);
      assert.ok(!first.out.includes(password), "not shown while typing");
      assert.equal(secrets.has("live", "password"), true);

      const second = await go(null);
      assert.match(second.out, /WELCOME/);
      assert.ok(!plain(second.out).includes(PROMPT), "not asked again");
      assert.equal(ask.jobs.size, 0);
    } finally {
      sessions.killAll();
      ask.stop();
    }
  });
});
