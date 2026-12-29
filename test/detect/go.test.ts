import { test } from "node:test";
import assert from "node:assert/strict";
import { goDetector } from "../../app/run/detect/go.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await goDetector.detect(fsContext(f))).map(toRunJsonEntry);

test('main packages under cmd/, air, tests; libraries, _test.go, //go:build ignore, vendor and testdata skipped', async () => {
  assert.deepEqual(await entries('go-multi'), [
    { name: 'go run ./cmd/api', type: 'go', command: 'go run ./cmd/api' },
    { name: 'go run ./cmd/worker', type: 'go', command: 'go run ./cmd/worker' },
    { name: 'air', command: 'air' },
    { name: 'go test ./...', type: 'go', command: 'go test ./...' },
]);
});

test('go.work: each module runs from its own folder', async () => {
  assert.deepEqual(await entries('go-work'), [
    { name: 'go run . (svc-a)', type: 'go', command: 'go run .', cwd: '${workspaceFolder}/svc-a' },
    { name: 'go test ./... (svc-a)', type: 'go', command: 'go test ./...', cwd: '${workspaceFolder}/svc-a' },
    { name: 'go run ./cmd/b (svc-b)', type: 'go', command: 'go run ./cmd/b', cwd: '${workspaceFolder}/svc-b' },
    { name: 'go test ./... (svc-b)', type: 'go', command: 'go test ./...', cwd: '${workspaceFolder}/svc-b' },
]);
});

test('main package at the module root', async () => {
  assert.deepEqual(await entries('go-root'), [
    { name: 'go run .', type: 'go', command: 'go run .' },
    { name: 'go test ./...', type: 'go', command: 'go test ./...' },
]);
});

test('no go.mod: nothing', async () => {
  assert.deepEqual(await entries('npm-yarn'), []);
});
