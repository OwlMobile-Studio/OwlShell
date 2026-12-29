import { test } from "node:test";
import assert from "node:assert/strict";
import { dartDetector } from "../../app/run/detect/dart.ts";
import { toRunJsonEntry } from "../entry.ts";
import { fsContext } from "../fsContext.ts";

const entries = async (f: string) => (await dartDetector.detect(fsContext(f))).map(toRunJsonEntry);
const dart = (command: string, cwd?: string) => ({ name: cwd ? `${command} (example)` : command, type: 'dart', command, ...(cwd ? { cwd } : {}) });

test('Flutter app: devices, flavor entry points, tests, build_runner, example app; build/ skipped', async () => {
  const names: Partial<Record<NodeJS.Platform, string>> = { linux: 'linux', darwin: 'macos', win32: 'windows' };
  const desktop = names[process.platform];
  assert.deepEqual(await entries('flutter-app'), [
    dart('flutter run'),
    ...(desktop === 'linux' ? [dart('flutter run -d linux')] : []), // the fixture has only linux/
    dart('flutter run -d chrome'),
    dart('flutter run -t lib/main_dev.dart'),
    dart('flutter test'),
    dart('flutter test integration_test'),
    { name: 'build_runner watch', command: 'dart run build_runner watch --delete-conflicting-outputs' },
    dart('flutter run', '${workspaceFolder}/example'),
]);
});

test('Dart package: dart run per bin/ file, dart test', async () => {
  assert.deepEqual(await entries('dart-cli'), [
    dart('dart run bin/convert.dart'),
    dart('dart run bin/palm_tools.dart'),
    dart('dart test'),
]);
});

test('no pubspec.yaml: nothing', async () => {
  assert.deepEqual(await entries('npm-yarn'), []);
});
