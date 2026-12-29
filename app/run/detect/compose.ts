import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

/** Files docker compose reads by default (no -f needed when run from their folder). */
const DEFAULT_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
/** compose.dev.yaml, docker-compose.prod.yml, … (run with -f). Overrides are merged automatically, not offered. */
const VARIANT = /^(?:docker-)?compose\.([\w-]+)\.ya?ml$/;

export const composeDetector: Detector = {
  id: 'compose',
  label: 'Docker Compose',
  icon: 'server-environment',
  markers: ['**/{compose,docker-compose}*.{yml,yaml}'],

  async detect(ctx) {
    // Shallowest folders first; in a folder, the main file before its variants.
    const rank = (f: string) => (DEFAULT_FILES.includes(path.basename(f)) ? 0 : 1);
    const files = (await ctx.findFiles('**/{compose,docker-compose}*.{yml,yaml}')).sort(
      (a, b) => byDepth(path.dirname(a), path.dirname(b)) || rank(a) - rank(b) || a.localeCompare(b),
);
    const result: Target[] = [];
    const seenDefault = new Set<string>();

    for (const file of files) {
      const base = path.basename(file);
      const dir = path.dirname(file);
      const variant = VARIANT.exec(base)?.[1];
      const isDefault = DEFAULT_FILES.includes(base);
      if (!isDefault && (!variant || variant === 'override')) continue;
      // docker compose uses the first default file it finds in a folder; list each folder once.
      if (isDefault) {
        if (seenDefault.has(dir)) continue;
        const first = await firstDefault(ctx, dir);
        if (first !== base) continue;
        seenDefault.add(dir);
      }

      const folder = folderOf(ctx, file);
      const text = await ctx.readText(file);
      if (!folder || text === undefined) continue;
      const services = composeServices(text);
      if (!services.length) continue;

      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const prefix = isDefault ? 'compose' : `compose ${variant}`;
      const compose = isDefault ? 'docker compose' : `docker compose -f ${shellArg(base)}`;
      const add = (key: string, label: string, command: string, detail: string) =>
        result.push({
          id: `compose#${file}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: dir,
          folder,
          relDir,
          group: `${location || 'root'} · ${base}`,
          detail,
        });

      add('up', `${prefix} up`, `${compose} up`, `all services: ${services.map(s => s.name).join(', ')}`);
      for (const s of services) {
        add(`up:${s.name}`, `${prefix} up ${s.name}`, `${compose} up ${shellArg(s.name)}`, s.detail);
      }
      add('up --build', `${prefix} up --build`, `${compose} up --build`, 'rebuild images, then start');
      add('down', `${prefix} down`, `${compose} down`, 'stop and remove containers');
    }
    return result;
  },
};

async function firstDefault(ctx: DetectContext, dir: string) {
  for (const name of DEFAULT_FILES) if (await ctx.exists(path.join(dir, name))) return name;
  return undefined;
}

interface Service { name: string; detail: string }

/**
 * Service names (and their image / build) from a compose file, without a YAML library:
 * the keys one indentation level under the top-level `services:`.
 */
export function composeServices(text: string): Service[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => /^services:\s*(#.*)?$/.test(l));
  if (start < 0) return [];

  const services: Service[] = [];
  let indent: number | undefined;
  let current: Service | undefined;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const lineIndent = line.length - line.trimStart().length;
    if (lineIndent === 0) break; // next top-level key
    indent ??= lineIndent;
    if (lineIndent === indent) {
      const m = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9._-]+))\s*:/.exec(line);
      current = m ? { name: m[1] ?? m[2] ?? m[3], detail: '' } : undefined;
      if (current) services.push(current);
    } else if (current && lineIndent > indent && !current.detail) {
      const image = /^\s*image:\s*["']?([^"'\s#]+)/.exec(line);
      const build = /^\s*build:\s*["']?([^"'\s#]*)/.exec(line);
      if (image) current.detail = image[1];
      else if (build) current.detail = build[1] ? `build: ${build[1]}` : 'build';
    }
  }
  return services;
}
