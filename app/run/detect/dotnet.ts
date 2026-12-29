import path from 'node:path';

import { byDepth, displayName, folderOf, isObject, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';
import { parseJsonc } from '../jsonc.ts';

const PROJECT_GLOB = '**/*.{csproj,fsproj,vbproj}';
const RUNNABLE_SDKS = /Microsoft\.NET\.Sdk\.(Web|Worker|Razor|BlazorWebAssembly)\b/;

/** What a project file says about itself. */
interface Project {
  name: string;
  tfm: string | undefined;
  multiTarget: boolean;
  assemblyName: string;
  isWeb: boolean;
  isRunnable: boolean;
  isTest: boolean;
}

export function readProject(file: string, xml: string): Project {
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  const prop = (name: string) => new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`).exec(text)?.[1];
  const name = path.basename(file).replace(/\.\w+proj$/, '');
  const frameworks = (prop('TargetFrameworks') ?? prop('TargetFramework') ?? '').split(';').map(s => s.trim()).filter(Boolean);
  const sdk = /<Project[^>]*\bSdk="([^"]+)"/.exec(text)?.[1] ?? '';
  const outputType = prop('OutputType')?.toLowerCase();
  const isTest = /Include="Microsoft\.NET\.Test\.Sdk"/.test(text) || prop('IsTestProject')?.toLowerCase() === 'true';
  return {
    name,
    tfm: frameworks[0],
    multiTarget: frameworks.length > 1,
    assemblyName: prop('AssemblyName') ?? name,
    isWeb: /Microsoft\.NET\.Sdk\.(Web|Razor|BlazorWebAssembly)\b/.test(sdk),
    isRunnable: !isTest && (RUNNABLE_SDKS.test(sdk) || outputType === 'exe' || outputType === 'winexe'),
    isTest,
  };
}

/** Profiles from Properties/launchSettings.json that `dotnet run` can use (commandName "Project"). */
export function launchProfiles(json: string): string[] {
  try {
    const settings = parseJsonc(json);
    const profiles = isObject(settings) && isObject(settings.profiles) ? settings.profiles : {};
    return Object.entries(profiles)
      .filter(([, p]) => isObject(p) && p.commandName === 'Project')
      .map(([name]) => name);
  } catch {
    return [];
  }
}

export const dotnetDetector: Detector = {
  id: 'dotnet',
  label: '.NET',
  icon: 'symbol-class',
  markers: [PROJECT_GLOB, '**/*.sln', '**/*.slnx', '**/launchSettings.json'],

  async detect(ctx) {
    const solutions = [...(await ctx.findFiles('**/*.sln')), ...(await ctx.findFiles('**/*.slnx'))].sort(byDepth);
    // Build output (bin/, obj/) can contain copies of project files.
    const projectFiles = (await ctx.findFiles(PROJECT_GLOB)).filter(f => !/[\\/](bin|obj)[\\/]/.test(f)).sort(byDepth);
    const solutionDirs = [...new Set(solutions.map(s => path.dirname(s)))];
    // A project belongs to the nearest solution folder above it; without one it is its own root.
    const rootOf = (file: string) =>
      solutionDirs.filter(d => file.startsWith(d + path.sep)).sort((a, b) => b.length - a.length)[0] ?? path.dirname(file);

    const roots = new Map<string, string[]>();
    for (const file of projectFiles) roots.set(rootOf(file), [...(roots.get(rootOf(file)) ?? []), file]);
    for (const dir of solutionDirs) if (!roots.has(dir)) roots.set(dir, []);

    const result: Target[] = [];
    for (const [root, files] of [...roots].sort(([a], [b]) => byDepth(a, b))) {
      const folder = folderOf(ctx, root);
      if (!folder) continue;
      const relDir = relDirOf(folder, root);
      const location = locationOf(ctx, folder, relDir);
      const add = (key: string, label: string, command: string, detail: string, type?: string) =>
        result.push({
          id: `dotnet#${root}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: root,
          folder,
          relDir,
          group: location || 'root',
          type,
          detail,
        });

      const tests: string[] = [];
      for (const file of files) {
        const xml = await ctx.readText(file);
        if (xml === undefined) continue;
        const p = readProject(file, xml);
        const rel = path.relative(root, file).split(path.sep).join('/');
        const projectArg = path.dirname(file) === root ? '' : ` --project ${shellArg(rel)}`;
        const framework = p.multiTarget && p.tfm ? ` --framework ${shellArg(p.tfm)}` : '';

        if (p.isRunnable) {
          const profiles = launchProfiles((await ctx.readText(path.join(path.dirname(file), 'Properties', 'launchSettings.json'))) ?? '');
          add(`run:${rel}`, p.name, `dotnet run${projectArg}${framework}`, profiles[0] ? `profile ${profiles[0]}` : p.tfm ?? '', 'dotnet');
          // `dotnet run` uses the first profile; offer the others explicitly.
          for (const profile of profiles.slice(1)) {
            add(`run:${rel}:${profile}`, `${p.name}: ${profile}`, `dotnet run${projectArg}${framework} --launch-profile ${shellArg(profile)}`, `profile ${profile}`, 'dotnet');
          }
          if (p.isWeb) add(`watch:${rel}`, `watch ${p.name}`, `dotnet watch${projectArg}${framework}`, 'hot reload', undefined);
        }
        if (p.isTest) {
          tests.push(rel);
          add(`test:${rel}`, `test ${p.name}`, path.dirname(file) === root ? 'dotnet test' : `dotnet test ${shellArg(rel)}`, 'run tests', 'dotnet');
        }
      }

      const sln = solutions.find(s => path.dirname(s) === root);
      if (sln) {
        const base = path.basename(sln);
        add(`build:${base}`, `build ${base}`, `dotnet build ${shellArg(base)}`, 'build the solution', undefined);
        if (tests.length > 1) add(`test:${base}`, `test ${base}`, `dotnet test ${shellArg(base)}`, 'run all tests', 'dotnet');
      } else if (files.length) {
        add('build', 'build', 'dotnet build', 'build', undefined);
      }
    }
    return result;
  },
};
