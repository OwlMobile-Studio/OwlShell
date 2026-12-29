import path from 'node:path';

import { byDepth, displayName, folderOf, isObject, locationOf, readJson, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

/** npm lifecycle scripts: they run automatically, nobody runs them by hand. */
const LIFECYCLE = new Set([
  'preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly',
  'prepack', 'postpack', 'preversion', 'version', 'postversion',
]);

const MANAGERS = new Set(['npm', 'yarn', 'pnpm', 'bun']);

const LOCKFILES: [file: string, manager: string][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
];

export function npmScriptId(packageJson: string, script: string): string {
  return `npm#${packageJson}#${script}`;
}

/** pre/post hooks of another script, and npm lifecycle scripts. */
export function isHook(name: string, scripts: object): boolean {
  if (LIFECYCLE.has(name)) return true;
  const m = /^(pre|post)(.+)$/.exec(name);
  return !!m && m[2] in scripts;
}

export const npmDetector: Detector = {
  id: 'npm',
  label: 'npm scripts',
  icon: 'package',
  markers: ['**/package.json', '**/{pnpm-lock.yaml,yarn.lock,bun.lock,bun.lockb,package-lock.json}'],

  async detect(ctx) {
    const files = (await ctx.findFiles('**/package.json')).sort(byDepth);
    const pmCache = new Map<string, string>();
    const result: Target[] = [];

    for (const file of files) {
      const folder = folderOf(ctx, file);
      if (!folder) continue;
      const json = await readJson(ctx, file);
      const scripts = isObject(json) ? json.scripts : undefined;
      if (!isObject(scripts)) continue;

      const dir = path.dirname(file);
      const pm = await detectPackageManager(ctx, dir, folder.path, pmCache);
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);

      for (const [script, body] of Object.entries(scripts)) {
        if (typeof body !== 'string' || isHook(script, scripts)) continue;
        result.push({
          id: npmScriptId(file, script),
          name: displayName(script, location),
          label: script,
          command: `${pm} run ${shellArg(script)}`,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'package.json'} · ${pm}`,
          type: 'npm',
          detail: body,
        });
      }
    }
    return result;
  },
};

/** From the packageManager field or the lockfile, looking up to the workspace folder root. */
async function detectPackageManager(
  ctx: DetectContext,
  startDir: string,
  root: string,
  cache: Map<string, string>,
): Promise<string> {
  const visited: string[] = [];
  let found = 'npm';

  for (let dir = startDir;; dir = path.dirname(dir)) {
    const cached = cache.get(dir);
    if (cached) {
      found = cached;
      break;
    }
    visited.push(dir);

    const json = await readJson(ctx, path.join(dir, 'package.json'));
    const declared = isObject(json) ? json.packageManager : undefined;
    const name = typeof declared === 'string' ? declared.split('@')[0] : '';
    if (MANAGERS.has(name)) {
      found = name;
      break;
    }
    const lock = await firstExisting(ctx, dir);
    if (lock) {
      found = lock;
      break;
    }
    // Stop at the workspace folder root (monorepos keep the lockfile there).
    if (dir === root || path.dirname(dir) === dir || !dir.startsWith(root)) break;
  }

  visited.forEach(d => cache.set(d, found));
  return found;
}

async function firstExisting(ctx: DetectContext, dir: string) {
  for (const [file, pm] of LOCKFILES) {
    if (await ctx.exists(path.join(dir, file))) return pm;
  }
  return undefined;
}
