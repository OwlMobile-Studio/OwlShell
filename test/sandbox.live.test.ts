// What a sandboxed tab can tell of what runs in it, against real containers.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Sessions } from "../app/sessions.ts";
import { tmp } from "./helpers/tmp.ts";

const ALPINE = "alpine:3.22", DEBIAN = "debian:13-slim";
type Session = NonNullable<ReturnType<Sessions["get"]>>;
interface Bench { ss: Sessions; id: string; s: Session; states: string[]; folder: string; out(): string; until(ok: () => boolean, what: string): Promise<void> }

async function withBox(image: string, shell: string | undefined, fn: (b: Bench) => Promise<void>, before?: (s: Session) => void) {
  const folder = tmp("box");
  const ss = new Sessions();
  let ended: Promise<unknown> = Promise.resolve();
  try {
    const { id } = ss.create({ sandbox: { image, folder, ...(shell ? { shell } : {}) } });
    const s = ss.get(id)!;
    before?.(s);
    ended = new Promise(done => ss.on("exit", done));
    let out = "";
    const states: string[] = [];
    ss.on("data", (_i, d) => { out += d; });
    ss.on("state", (_i, st, code) => states.push(code === undefined ? st : `${st} ${code}`));
    const until = async (ok: () => boolean, what: string) => {
      for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 50)); }
      assert.fail(`${what}; states ${JSON.stringify(states)}; output ${JSON.stringify(out.slice(-600))}`);
    };
    await until(() => !!s.prompted || !s.hooked, "no prompt");
    await fn({ ss, id, s, states, folder, until, out: () => out });
  } finally { ss.killAll(); await ended; }
}

describe("sandboxed tabs", { skip: !process.env.OWL_DOCKER || process.platform !== "linux", concurrency: true }, () => {
  for (const [image, shell] of [[ALPINE, undefined], [ALPINE, "/bin/ash"], [DEBIAN, "/bin/sh"], [DEBIAN, "bash"]] as const) {
    test(`${image} with ${shell ?? "its sh"} tells what runs, how it ended, and runs it again`, () =>
      withBox(image, shell, async ({ ss, id, s, states, folder, until, out }) => {
        await until(() => !!s.known && !!s.inner, "shell not found");
        assert.equal(states.length, 0);
        assert.deepEqual(ss.running(), { busy: [], boxes: 0, idle: 1 });

        assert.deepEqual(await ss.run(id, "sh -c 'exit 3'", folder), { ok: true });
        await until(() => s.state === "failed" && s.code === 3, "no failure");

        const container = s.container;
        assert.deepEqual(await ss.run(id, "sleep 60", folder), { ok: true });
        await until(() => s.state === "running", "not running");
        assert.deepEqual(ss.busyIn([id]), [id]);
        assert.deepEqual(ss.running().busy, ["sleep 60"]);

        // Reload while it runs: stopped first, in the same container.
        assert.deepEqual(await ss.run(id, "sleep 61", folder), { ok: true });
        await until(() => s.command === "sleep 61" && s.state === "running", "not run again");
        assert.equal(s.container, container);
        ss.write(id, "\x03");
        await until(() => s.state !== "running", "not stopped");
        assert.notEqual(s.state, "failed");        // stopped, not failed
        assert.deepEqual(ss.busyIn([id]), []);

        states.length = 0;
        ss.write(id, "sleep 2.5\r");               // typed by hand
        await until(() => states.includes("running"), "typed command not seen");
        await until(() => s.state !== "running", "typed command not over");

        ss.write(id, 'echo "mark=[$OWL_SHELL_MARK] env=[$ENV]"\r');
        await until(() => out().includes("mark=[] env=[]"), "hook left in the environment");
      }));
  }

  // As with Docker in a virtual machine, whose processes are not to be seen.
  test("without its process, an sh is unsure but still says how a run ended", () =>
    withBox(ALPINE, undefined, async ({ ss, id, s, folder, until }) => {
      assert.deepEqual(await ss.run(id, "sh -c 'exit 4'", folder), { ok: true });
      await until(() => s.state === "failed" && s.code === 4, "no failure");
      assert.ok(!s.known);
      assert.equal(ss.running().boxes, 1);
      assert.deepEqual(await ss.run(id, "true", folder), { replace: true });
    }, s => { s.looks = Infinity; }));

  test("a prompt replaced since does not leave it running for ever", () =>
    withBox(ALPINE, undefined, async ({ ss, id, s, until }) => {
      await until(() => !!s.inner, "shell not found");
      ss.write(id, "PS1='> '\r");
      ss.write(id, "sleep 2\r");
      await until(() => s.state === "running", "not running");
      await until(() => s.state !== "running", "still running");
    }));
});
