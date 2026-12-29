import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { npmDetector, isHook } from "../../app/run/detect/npm.ts";
import { toRunJsonEntry } from "../entry.ts";
import { FIXTURES, fsContext } from "../fsContext.ts";

const entries = async (...folders: string[]) => (await npmDetector.detect(fsContext(...folders))).map(toRunJsonEntry);

test('monorepo: package manager from root lockfile, packageManager field wins, hooks and excluded folders skipped', async () => {
  assert.deepEqual(await entries('npm-monorepo'), [
    { name: 'build', type: 'npm', command: 'pnpm run build' },
    { name: 'lint', type: 'npm', command: 'pnpm run lint' },
    { name: 'start (packages/api)', type: 'npm', command: 'bun run start', cwd: '${workspaceFolder}/packages/api' },
    { name: 'my script (packages/api)', type: 'npm', command: "bun run 'my script'", cwd: '${workspaceFolder}/packages/api' },
    { name: 'dev (packages/web)', type: 'npm', command: 'pnpm run dev', cwd: '${workspaceFolder}/packages/web' },
    { name: 'build (packages/web)', type: 'npm', command: 'pnpm run build', cwd: '${workspaceFolder}/packages/web' },
]);
});

test('packageManager field without a lockfile', async () => {
  assert.deepEqual(await entries('npm-yarn'), [
    { name: 'start', type: 'npm', command: 'yarn run start' },
    { name: 'test', type: 'npm', command: 'yarn run test' },
    { name: 'cache:clear', type: 'npm', command: 'yarn run cache:clear' },
]);
});

test('package.json without scripts gives nothing', async () => {
  assert.deepEqual(await entries('npm-none'), []);
});

test('multi-root: root packages are named after their workspace folder', async () => {
  const names = (await entries('npm-yarn', 'npm-none')).map(e => e.name);
  assert.deepEqual(names, ['start (npm-yarn)', 'test (npm-yarn)', 'cache:clear (npm-yarn)']);
});

test('detected items carry absolute cwd, group and script body', async () => {
  const [dev] = (await npmDetector.detect(fsContext('npm-monorepo'))).filter(d => d.label === 'dev');
  assert.equal(dev.cwd, path.join(FIXTURES, 'npm-monorepo/packages/web'));
  assert.equal(dev.group, 'packages/web · pnpm');
  assert.equal(dev.detail, 'vite');
  assert.match(dev.id, /^npm#.*packages[\\/]web[\\/]package\.json#dev$/);
});

test('isHook', () => {
  const scripts = { build: '', prebuild: '', postbuild: '', prefix: '', install: '' };
  assert.equal(isHook('prebuild', scripts), true);
  assert.equal(isHook('postbuild', scripts), true);
  assert.equal(isHook('install', scripts), true);
  assert.equal(isHook('prefix', scripts), false); // "fix" is not a script
  assert.equal(isHook('build', scripts), false);
});
