import { test } from "node:test";
import assert from "node:assert/strict";
import { rustDetector } from "../../app/run/detect/rust.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await rustDetector.detect(fsContext(f))).map(toRunJsonEntry);
const rust = (command: string) => ({ name: command, type: 'rust', command });

test('workspace: -p per crate, --bin when a crate has several ([[bin]], src/bin/*.rs, src/bin/*/main.rs), examples; target/ skipped', async () => {
  assert.deepEqual(await entries('rust-ws'), [
    rust('cargo run -p app'),
    rust('cargo run -p cli --bin cli'),
    rust('cargo run -p cli --bin migrate'),
    rust('cargo run -p cli --bin admin'),
    rust('cargo run -p cli --bin report'),
    rust('cargo run -p core --example demo'),
    rust('cargo test'),
]);
});

test('single package: cargo run, example folder, bacon', async () => {
  assert.deepEqual(await entries('rust-single'), [
    rust('cargo run'),
    rust('cargo run --example simple'),
    { name: 'bacon', command: 'bacon' },
    rust('cargo test'),
]);
});

test('no Cargo.toml: nothing', async () => {
  assert.deepEqual(await entries('npm-yarn'), []);
});
