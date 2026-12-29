import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

/** `flutter run -d <device>` for desktop platforms, only on the matching OS. */
const DESKTOP: Partial<Record<NodeJS.Platform, string>> = { linux: 'linux', darwin: 'macos', win32: 'windows' };

export const dartDetector: Detector = {
  id: 'dart',
  label: 'Dart / Flutter',
  icon: 'symbol-color',
  markers: ['**/pubspec.yaml', '**/lib/main*.dart', '**/bin/*.dart'],

  async detect(ctx) {
    const pubspecs = (await ctx.findFiles('**/pubspec.yaml')).filter(f => !/[\\/](\.dart_tool|build|\.symlinks|ephemeral)[\\/]/.test(f)).sort(byDepth);
    const mainFiles = await ctx.findFiles('**/lib/main*.dart');
    const binFiles = await ctx.findFiles('**/bin/*.dart');
    const result: Target[] = [];

    for (const file of pubspecs) {
      const dir = path.dirname(file);
      const folder = folderOf(ctx, dir);
      const yaml = await ctx.readText(file);
      if (!folder || yaml === undefined) continue;
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const name = /^name:\s*["']?([\w-]+)/m.exec(yaml)?.[1] ?? path.basename(dir);
      const isFlutter = /^flutter:/m.test(yaml) || /sdk:\s*flutter\b/.test(yaml);
      const tool = isFlutter ? 'flutter' : 'dart';
      const exists = (rel: string) => ctx.exists(path.join(dir, rel));
      const add = (key: string, label: string, command: string, detail: string, debuggable = true) =>
        result.push({
          id: `dart#${dir}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'root'} · ${name}`,
          type: debuggable ? 'dart' : undefined,
          detail,
        });

      if (isFlutter) {
        const libDir = path.join(dir, 'lib') + path.sep;
        const entries = mainFiles.filter(f => path.dirname(f) + path.sep === libDir).map(f => path.basename(f)).sort();
        if (entries.includes('main.dart')) {
          add('run', 'flutter run', 'flutter run', 'default device');
          const desktop = DESKTOP[process.platform];
          if (desktop && (await exists(desktop))) add(`run:${desktop}`, `flutter run -d ${desktop}`, `flutter run -d ${desktop}`, `${desktop} desktop app`);
          if (await exists('web')) add('run:chrome', 'flutter run -d chrome', 'flutter run -d chrome', 'web app in Chrome');
        }
        // Other entry points (flavors): lib/main_dev.dart, lib/main_prod.dart.
        for (const entry of entries.filter(e => e !== 'main.dart' && /^main_[\w]+\.dart$/.test(e))) {
          add(`run:${entry}`, `flutter run -t lib/${entry}`, `flutter run -t ${shellArg(`lib/${entry}`)}`, `entry point ${entry}`);
        }
      } else {
        const binDir = path.join(dir, 'bin') + path.sep;
        for (const bin of binFiles.filter(f => path.dirname(f) + path.sep === binDir).map(f => path.basename(f)).sort()) {
          add(`run:${bin}`, `dart run bin/${bin}`, `dart run ${shellArg(`bin/${bin}`)}`, bin === `${name}.dart` ? 'the package executable' : 'executable');
        }
      }

      if (await exists('test')) add('test', `${tool} test`, `${tool} test`, 'run tests');
      if (isFlutter && (await exists('integration_test'))) {
        add('integration_test', 'flutter test integration_test', 'flutter test integration_test', 'integration tests on a device');
      }
      if (/^\s+build_runner\s*:/m.test(yaml)) {
        add('build_runner', 'build_runner watch', 'dart run build_runner watch --delete-conflicting-outputs', 'code generation', false);
      }
    }
    return result;
  },
};
