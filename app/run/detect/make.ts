import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

const MAX_TARGETS = 50;

export const makeDetector: Detector = {
  id: 'make',
  label: 'Makefile',
  icon: 'tools',
  markers: ['**/{Makefile,makefile,GNUmakefile}'],

  async detect(ctx) {
    const files = (await ctx.findFiles('**/{Makefile,makefile,GNUmakefile}')).sort(byDepth);
    const result: Target[] = [];
    const seenDirs = new Set<string>();

    for (const file of files) {
      const dir = path.dirname(file);
      if (seenDirs.has(dir)) continue; // make reads GNUmakefile, makefile, Makefile: only the first counts
      seenDirs.add(dir);
      const folder = folderOf(ctx, file);
      const text = await ctx.readText(file);
      if (!folder || text === undefined) continue;
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const base = path.basename(file);
      const fileArg = base === 'Makefile' || base === 'makefile' || base === 'GNUmakefile' ? '' : ` -f ${shellArg(base)}`;

      makeTargets(text).forEach(t =>
        result.push({
          id: `make#${file}#${t.name}`,
          name: displayName(`make ${t.name}`, location),
          label: `make ${t.name}`,
          command: `make${fileArg} ${shellArg(t.name)}`,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'root'} · ${base}`,
          detail: [t.description, t.isDefault ? 'default target' : ''].filter(Boolean).join(' · '),
        }),
);
    }
    return result;
  },
};

interface MakeTarget { name: string; description: string; phony: boolean }

/**
 * Targets someone would run by hand: .PHONY targets first, then other plain-word targets, in file order.
 * Skips special targets (.PHONY), pattern rules (%), variables, and targets that look like files (a/b, x.o).
 */
export function makeTargets(text: string): (MakeTarget & { isDefault: boolean })[] {
  const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const phony = new Set<string>();
  for (const line of lines) {
    const m = /^\.PHONY\s*:(.*)$/.exec(line);
    if (m) m[1].split(/\s+/).filter(Boolean).forEach(t => phony.add(t));
  }

  const targets: MakeTarget[] = [];
  let firstTarget: string | undefined;
  let inDefine = false;
  lines.forEach((line, i) => {
    if (/^define\b/.test(line)) inDefine = true;
    if (/^endef\b/.test(line)) inDefine = false;
    if (inDefine || line.startsWith('\t') || /^\s*#/.test(line)) return;
    // "a b: deps ## help", not "X := 1", "X ::= 1", "a:=b"
    const m = /^([^\s:#=][^:#=]*?)\s*::?(?![=])\s*([^=#]*?)(?:##\s*(.*))?$/.exec(line);
    if (!m || /\$[({]/.test(m[1])) return;
    const help = m[3]?.trim() ?? /^#+\s*(.+)$/.exec(lines[i - 1] ?? '')?.[1]?.trim() ?? '';
    for (const name of m[1].split(/\s+/)) {
      if (!name || name.startsWith('.') || name.includes('%')) continue;
      firstTarget ??= name;
      const isPhony = phony.has(name);
      if (!isPhony && /[./]/.test(name)) continue; // a file target
      const existing = targets.find(t => t.name === name);
      if (existing) {
        existing.description ||= help;
        continue;
      }
      targets.push({ name, description: help, phony: isPhony });
    }
  });

  const ordered = [...targets.filter(t => t.phony), ...targets.filter(t => !t.phony)].slice(0, MAX_TARGETS);
  return ordered.map(t => ({ ...t, isDefault: t.name === firstTarget }));
}
