import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

const MAX_GO_FILES_READ = 300;

export const goDetector: Detector = {
  id: 'go',
  label: 'Go',
  icon: 'symbol-event',
  markers: ['**/{go.mod,go.work,.air.toml,air.toml}', '**/*.go'],

  async detect(ctx) {
    const modules = (await ctx.findFiles('**/go.mod')).map(f => path.dirname(f)).sort(byDepth);
    if (!modules.length) return [];
    const moduleOf = (file: string) =>
      modules.filter(m => file.startsWith(m + path.sep)).sort((a, b) => b.length - a.length)[0];

    // Folders whose package is `main` with a func main(), per module.
    const mains = new Map<string, Set<string>>();
    const isMainPkg = new Map<string, boolean>();
    const hasMainFunc = new Set<string>();
    let read = 0;
    for (const file of (await ctx.findFiles('**/*.go')).sort(byDepth)) {
      if (file.endsWith('_test.go') || /[\\/](testdata|vendor)[\\/]/.test(file) || read >= MAX_GO_FILES_READ) continue;
      const module = moduleOf(file);
      if (!module) continue;
      const text = await ctx.readText(file);
      read++;
      if (!text || /^\/\/go:build\s+ignore\b/m.test(text)) continue; // generators run with `go run gen.go`
      const dir = path.dirname(file);
      const pkg = /^package\s+(\w+)/m.exec(text)?.[1];
      if (pkg) isMainPkg.set(dir, pkg === 'main');
      if (pkg === 'main' && /^func\s+main\s*\(\s*\)/m.test(text)) hasMainFunc.add(dir);
    }
    for (const dir of hasMainFunc) {
      if (!isMainPkg.get(dir)) continue;
      const module = moduleOf(path.join(dir, 'x'));
      mains.set(module, (mains.get(module) ?? new Set<string>()).add(dir));
    }

    const result: Target[] = [];
    for (const module of modules) {
      const folder = folderOf(ctx, module);
      if (!folder) continue;
      const relDir = relDirOf(folder, module);
      const location = locationOf(ctx, folder, relDir);
      const name = /^module\s+(\S+)/m.exec((await ctx.readText(path.join(module, 'go.mod'))) ?? '')?.[1] ?? '';
      const add = (key: string, label: string, command: string, detail: string, type?: string) =>
        result.push({
          id: `go#${module}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: module,
          folder,
          relDir,
          group: `${location || 'root'} · ${name || 'go.mod'}`,
          type,
          detail,
        });

      for (const dir of [...(mains.get(module) ?? [])].sort(byDepth)) {
        const rel = path.relative(module, dir).split(path.sep).join('/');
        const pkg = rel ? `./${rel}` : '.';
        add(`run:${pkg}`, `go run ${pkg}`, `go run ${shellArg(pkg)}`, rel ? path.basename(dir) : name, 'go');
      }
      if ((await ctx.exists(path.join(module, '.air.toml'))) || (await ctx.exists(path.join(module, 'air.toml')))) {
        add('air', 'air', 'air', 'live reload');
      }
      add('test', 'go test ./...', 'go test ./...', 'run all tests', 'go');
    }
    return result;
  },
};
