import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

const SETTINGS = ['settings.gradle.kts', 'settings.gradle'];
const BUILD = ['build.gradle.kts', 'build.gradle'];

/** Plugins that give a project a "run" style task. Matched against the build file (lines with `apply false` removed). */
const RUN_PLUGINS = [
  { task: 'bootRun', detail: 'Spring Boot', pattern: /org\.springframework\.boot["']|libs\.plugins\.spring[.-]?boot\b/, debug: true },
  { task: 'quarkusDev', detail: 'Quarkus dev mode', pattern: /["']io\.quarkus["']|libs\.plugins\.quarkus\b/, debug: true },
  { task: 'installDebug', detail: 'Android: build and install on device', pattern: /com\.android\.application|libs\.plugins\.android\.application\b/, debug: false },
  { task: 'run', detail: 'Ktor', pattern: /["']io\.ktor\.plugin["']|libs\.plugins\.ktor\b/, debug: true },
  { task: 'run', detail: 'Micronaut', pattern: /["']io\.micronaut\.application["']|libs\.plugins\.micronaut\.application\b/, debug: true },
  { task: 'run', detail: 'Compose Desktop', pattern: /compose\.desktop\s*\{/, debug: true },
  {
    task: 'run',
    detail: 'application',
    pattern: /^\s*(?:id\s*\(?\s*["']application["']\s*\)?|application\s*$|apply\s+plugin:\s*["']application["'])/m,
    debug: true,
  },
];

export const gradleDetector: Detector = {
  id: 'gradle',
  label: 'Gradle',
  icon: 'symbol-property',
  markers: ['**/{settings.gradle,settings.gradle.kts,build.gradle,build.gradle.kts,gradlew}'],

  async detect(ctx) {
    const roots = await findRoots(ctx);
    const result: Target[] = [];

    for (const root of roots) {
      const folder = folderOf(ctx, root);
      if (!folder) continue;
      const relDir = relDirOf(folder, root);
      const location = locationOf(ctx, folder, relDir);
      const gradle = (await ctx.exists(path.join(root, 'gradlew')))
        ? process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew'
        : 'gradle';
      const add = (task: string, detail: string, debuggable: boolean) =>
        result.push({
          id: `gradle#${root}#${task}`,
          name: displayName(task, location),
          label: task,
          command: `${gradle} ${shellArg(task)}`,
          cwd: root,
          folder,
          relDir,
          group: `${location || 'root'} · ${gradle}`,
          type: debuggable ? 'gradle' : undefined,
          detail,
        });

      // Run tasks of the root project, then of each subproject (":app:bootRun").
      for (const project of await projectsOf(ctx, root)) {
        const text = await readBuildFile(ctx, project.dir);
        if (text === undefined) continue;
        const seen = new Set<string>();
        for (const plugin of RUN_PLUGINS) {
          if (!plugin.pattern.test(text) || seen.has(plugin.task)) continue;
          seen.add(plugin.task);
          add(`${project.path}${project.path ? ':' : ''}${plugin.task}`, plugin.detail, plugin.debug);
        }
      }
      add('build', 'build everything', false);
      add('test', 'run all tests', true);
    }
    return result;
  },
};

/** Folders with a settings file, plus folders with a build file that isn't part of another build. */
async function findRoots(ctx: DetectContext): Promise<string[]> {
  const settingsDirs = new Set<string>();
  for (const name of SETTINGS) for (const f of await ctx.findFiles(`**/${name}`)) settingsDirs.add(path.dirname(f));

  const roots = new Set(settingsDirs);
  const inside = (dir: string) => [...settingsDirs].some(r => dir === r || dir.startsWith(r + path.sep));
  for (const name of BUILD) {
    for (const f of await ctx.findFiles(`**/${name}`)) {
      const dir = path.dirname(f);
      if (!inside(dir) && !isBuildSrc(dir)) roots.add(dir);
    }
  }
  return [...roots].filter(d => !isBuildSrc(d)).sort(byDepth);
}

function isBuildSrc(dir: string): boolean {
  return /(^|[\\/])(buildSrc|build-logic|gradle)([\\/]|$)/.test(dir);
}

/** The root project ("" path) and the subprojects from settings `include(...)`. */
async function projectsOf(ctx: DetectContext, root: string) {
  const projects = [{ path: '', dir: root }];
  for (const name of SETTINGS) {
    const text = await ctx.readText(path.join(root, name));
    if (text === undefined) continue;
    for (const p of includedProjects(text)) projects.push({ path: p, dir: path.join(root, ...p.split(':').filter(Boolean)) });
    break;
  }
  return projects;
}

/** `include(":app", ":lib")`, `include ':a', 'b:c'` → [":app", ":lib", ":a", ":b:c"]. */
export function includedProjects(settings: string): string[] {
  const text = settings.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const out: string[] = [];
  for (const m of text.matchAll(/\binclude(?=[\s(])\s*(?:\(([\s\S]*?)\)|([^\n]*))/g)) {
    const args = m[1] ?? m[2] ?? '';
    for (const q of args.matchAll(/["']([^"']+)["']/g)) {
      const p = q[1].startsWith(':') ? q[1] : `:${q[1]}`;
      if (!out.includes(p)) out.push(p);
    }
  }
  return out;
}

/** Build file text without comments and without `... apply false` plugin lines. */
async function readBuildFile(ctx: DetectContext, dir: string) {
  for (const name of BUILD) {
    const text = await ctx.readText(path.join(dir, name));
    if (text === undefined) continue;
    return text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
      .split('\n')
      .filter(line => !/\bapply\s*\(?\s*false\b/.test(line))
      .join('\n');
  }
  return undefined;
}
