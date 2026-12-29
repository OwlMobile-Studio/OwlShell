import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';
import { isTable, parseToml, tomlGet } from './toml.ts';
import type { TomlTable, TomlValue } from './toml.ts';

interface Crate { dir: string; name: string; bins: string[]; examples: string[] }
type Sources = Record<'bins' | 'binDirs' | 'examples' | 'exampleDirs', string[]>;

export const rustDetector: Detector = {
  id: 'rust',
  label: 'Rust',
  icon: 'symbol-structure',
  markers: ['**/Cargo.toml', '**/src/main.rs', '**/src/bin/**/*.rs', '**/examples/**/*.rs', '**/bacon.toml'],

  async detect(ctx) {
    const manifests = new Map<string, TomlTable>();
    for (const file of (await ctx.findFiles('**/Cargo.toml')).sort(byDepth)) {
      const text = await ctx.readText(file);
      if (text !== undefined) manifests.set(path.dirname(file), parseToml(text));
    }
    if (!manifests.size) return [];

    // Workspace roots, and standalone packages that aren't inside one.
    const workspaces = [...manifests].filter(([, t]) => tomlGet(t, 'workspace')).map(([d]) => d);
    const rootOf = (dir: string) => workspaces.filter(w => dir === w || dir.startsWith(w + path.sep)).sort((a, b) => b.length - a.length)[0] ?? dir;

    const sources = {
      bins: await ctx.findFiles('**/src/bin/*.rs'),
      binDirs: await ctx.findFiles('**/src/bin/*/main.rs'),
      examples: await ctx.findFiles('**/examples/*.rs'),
      exampleDirs: await ctx.findFiles('**/examples/*/main.rs'),
    };

    const crates = new Map<string, Crate[]>();
    for (const [dir, toml] of manifests) {
      const pkg = tomlGet(toml, 'package');
      if (!isTable(pkg) || typeof pkg.name !== 'string') continue;
      const crate = await readCrate(ctx, dir, toml, pkg.name, sources);
      const root = rootOf(dir);
      crates.set(root, [...(crates.get(root) ?? []), crate]);
    }
    for (const w of workspaces) if (!crates.has(w)) crates.set(w, []);

    const result: Target[] = [];
    for (const [root, members] of [...crates].sort(([a], [b]) => byDepth(a, b))) {
      const folder = folderOf(ctx, root);
      if (!folder) continue;
      const relDir = relDirOf(folder, root);
      const location = locationOf(ctx, folder, relDir);
      const inWorkspace = workspaces.includes(root);
      const add = (key: string, command: string, detail: string, type?: string) =>
        result.push({
          id: `rust#${root}#${key}`,
          name: displayName(command, location),
          label: command,
          command,
          cwd: root,
          folder,
          relDir,
          group: `${location || 'root'} · ${inWorkspace ? 'workspace' : members[0]?.name ?? 'cargo'}`,
          type,
          detail,
        });

      for (const crate of members) {
        // In a workspace (or a package with several binaries), say which one.
        const pkg = inWorkspace ? ` -p ${shellArg(crate.name)}` : '';
        for (const bin of crate.bins) {
          const binArg = crate.bins.length > 1 ? ` --bin ${shellArg(bin)}` : '';
          add(`run:${crate.name}:${bin}`, `cargo run${pkg}${binArg}`, `${crate.name} · binary ${bin}`, 'rust');
        }
        for (const ex of crate.examples) {
          add(`example:${crate.name}:${ex}`, `cargo run${pkg} --example ${shellArg(ex)}`, `${crate.name} · example`, 'rust');
        }
      }
      if (await ctx.exists(path.join(root, 'bacon.toml'))) add('bacon', 'bacon', 'background checker');
      add('test', 'cargo test', inWorkspace ? 'all workspace members' : 'run all tests', 'rust');
    }
    return result;
  },
};

/** Binaries and examples of a package, from [[bin]]/[[example]] and Cargo's file conventions. */
async function readCrate(
  ctx: DetectContext,
  dir: string,
  toml: TomlTable,
  name: string,
  sources: Sources,
): Promise<Crate> {
  const under = (files: string[], sub: string) => files.filter(f => f.startsWith(path.join(dir, sub) + path.sep));
  const stem = (f: string) => path.basename(f, '.rs');
  const parent = (f: string) => path.basename(path.dirname(f));
  const autobins = tomlGet(toml, 'package', 'autobins') !== false;
  const autoexamples = tomlGet(toml, 'package', 'autoexamples') !== false;

  const bins: string[] = [];
  const addBin = (b: string) => !bins.includes(b) && bins.push(b);
  if (autobins && (await ctx.exists(path.join(dir, 'src', 'main.rs')))) addBin(name);
  for (const b of tableArray(toml.bin)) if (typeof b.name === 'string') addBin(b.name);
  if (autobins) {
    under(sources.bins, path.join('src', 'bin')).map(stem).sort().forEach(addBin);
    under(sources.binDirs, path.join('src', 'bin')).map(parent).sort().forEach(addBin);
  }

  const examples: string[] = [];
  const addExample = (e: string) => !examples.includes(e) && examples.push(e);
  for (const e of tableArray(toml.example)) if (typeof e.name === 'string') addExample(e.name);
  if (autoexamples) {
    under(sources.examples, 'examples').map(stem).sort().forEach(addExample);
    under(sources.exampleDirs, 'examples').map(parent).sort().forEach(addExample);
  }
  return { dir, name, bins, examples };
}

function tableArray(v: TomlValue | undefined): TomlTable[] {
  return Array.isArray(v) ? v.filter(isTable) : [];
}
