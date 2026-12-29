import path from 'node:path';

import { byDepth, displayName, folderOf, isObject, locationOf, readJson, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

const LARAVEL_COMMANDS = [
  ['serve', 'development server'],
  ['queue:work', 'process queued jobs'],
  ['schedule:work', 'run the scheduler'],
  ['migrate', 'run database migrations'],
  ['test', 'run tests'],
  ['tinker', 'interactive shell'],
];

export const phpDetector: Detector = {
  id: 'php',
  label: 'PHP',
  icon: 'symbol-variable',
  markers: ['**/{composer.json,artisan,phpunit.xml,phpunit.xml.dist,index.php}', '**/bin/console'],

  async detect(ctx) {
    const dirs = new Set<string>();
    for (const f of await ctx.findFiles('**/composer.json')) dirs.add(path.dirname(f));
    for (const f of await ctx.findFiles('**/artisan')) dirs.add(path.dirname(f));
    for (const folder of ctx.folders) {
      // A plain PHP site without composer: index.php at the root or in public/.
      if (!dirs.has(folder.path) && ((await ctx.exists(path.join(folder.path, 'index.php'))) || (await ctx.exists(path.join(folder.path, 'public', 'index.php'))))) {
        dirs.add(folder.path);
      }
    }

    const result: Target[] = [];
    for (const dir of [...dirs].sort(byDepth)) {
      const folder = folderOf(ctx, dir);
      if (!folder) continue;
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const json = await readJson(ctx, path.join(dir, 'composer.json'));
      const composer = isObject(json) ? json : undefined;
      const exists = (rel: string) => ctx.exists(path.join(dir, rel));
      const isLaravel = await exists('artisan');
      const isSymfony = !isLaravel && (await exists('bin/console'));
      const kind = isLaravel ? 'Laravel' : isSymfony ? 'Symfony' : json ? 'Composer' : 'PHP';

      const add = (key: string, label: string, command: string, detail: string) =>
        result.push({
          id: `php#${dir}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'root'} · ${kind}`,
          detail,
        });

      // Frameworks first: they are what people run most.
      if (isLaravel) {
        for (const [cmd, detail] of LARAVEL_COMMANDS) add(`artisan:${cmd}`, `artisan ${cmd}`, `php artisan ${cmd}`, detail);
      } else if (isSymfony) {
        add('symfony:serve', 'symfony serve', 'symfony serve', 'needs the Symfony CLI');
        add('php -S', 'php -S (public)', 'php -S localhost:8000 -t public', 'built-in web server');
      } else if (await exists('public/index.php')) {
        add('php -S', 'php -S (public)', 'php -S localhost:8000 -t public', 'built-in web server');
      } else if (await exists('index.php')) {
        add('php -S', 'php -S', 'php -S localhost:8000', 'built-in web server');
      }

      // composer.json scripts (pre-/post- names are composer event hooks, not commands).
      const scripts = composer?.scripts;
      if (isObject(scripts)) {
        for (const [name, body] of Object.entries(scripts)) {
          // pre-/post- are event hooks; Symfony Flex's auto-scripts runs on install.
          if (/^(pre|post)-/.test(name) || name === 'auto-scripts') continue;
          add(`composer:${name}`, name, `composer run-script ${shellArg(name)}`, describe(body));
        }
      }

      // Tests (Laravel has `artisan test` already).
      if (!isLaravel && ((await exists('phpunit.xml')) || (await exists('phpunit.xml.dist')))) {
        const devDeps = { ...listed(composer?.['require-dev']), ...listed(composer?.require) };
        const pest = 'pestphp/pest' in devDeps || (await exists('vendor/bin/pest'));
        add('test', pest ? 'pest' : 'phpunit', pest ? 'php vendor/bin/pest' : 'php vendor/bin/phpunit', 'run tests');
      }
    }
    return result;
  },
};

const listed = (v: unknown) => (isObject(v) ? v : {});

function describe(body: unknown): string {
  if (typeof body === 'string') return body;
  // Leave out PHP callbacks such as Composer\Config::disableProcessTimeout.
  if (Array.isArray(body)) return body.filter(b => typeof b === 'string' && !/^[\w\\]+::\w+$/.test(b)).join(' && ');
  return '';
}
