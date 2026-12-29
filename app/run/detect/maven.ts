import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg } from './util.ts';
import type { DetectContext, Detector, Target } from './util.ts';

/** Plugins (artifactId) that give a module something to run. `debug: false` = runs in a forked JVM we can't attach to. */
const RUN_PLUGINS = [
  { artifact: 'spring-boot-maven-plugin', goal: 'spring-boot:run', detail: 'Spring Boot', debug: true },
  { artifact: 'quarkus-maven-plugin', goal: 'quarkus:dev', detail: 'Quarkus dev mode', debug: true },
  { artifact: 'micronaut-maven-plugin', goal: 'mn:run', detail: 'Micronaut', debug: false },
  { artifact: 'exec-maven-plugin', goal: 'exec:java', detail: 'exec:java', debug: true },
  { artifact: 'jetty-maven-plugin', goal: 'jetty:run', detail: 'Jetty', debug: true },
  { artifact: 'javafx-maven-plugin', goal: 'javafx:run', detail: 'JavaFX', debug: false },
];

export const mavenDetector: Detector = {
  id: 'maven',
  label: 'Maven',
  icon: 'symbol-property',
  markers: ['**/{pom.xml,mvnw}'],

  async detect(ctx) {
    const poms = (await ctx.findFiles('**/pom.xml')).map(f => path.dirname(f)).sort(byDepth);
    // A reactor root is a pom.xml with no pom.xml in a folder above it.
    const roots = poms.filter(dir => !poms.some(other => other !== dir && dir.startsWith(other + path.sep)));
    const result: Target[] = [];

    for (const root of roots) {
      const folder = folderOf(ctx, root);
      if (!folder) continue;
      const relDir = relDirOf(folder, root);
      const location = locationOf(ctx, folder, relDir);
      const mvn = (await ctx.exists(path.join(root, 'mvnw')))
        ? process.platform === 'win32' ? '.\\mvnw.cmd' : './mvnw'
        : 'mvn';
      const add = (key: string, label: string, command: string, detail: string, debuggable: boolean) =>
        result.push({
          id: `maven#${root}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: root,
          folder,
          relDir,
          group: `${location || 'root'} · ${mvn}`,
          type: debuggable ? 'maven' : undefined,
          detail,
        });

      for (const module of await modulesOf(ctx, root)) {
        const pom = await readPom(ctx, module.dir);
        if (!pom || packaging(pom) === 'pom') continue;
        for (const plugin of RUN_PLUGINS) {
          if (!hasPlugin(pom, plugin.artifact) && !(plugin.goal === 'spring-boot:run' && isSpringBootByParent(pom))) continue;
          const label = module.rel ? `${plugin.goal} [${module.rel}]` : plugin.goal;
          const command = module.rel ? `${mvn} -pl ${shellArg(module.rel)} ${plugin.goal}` : `${mvn} ${plugin.goal}`;
          const detail = module.rel ? `${plugin.detail} (install other modules first: ${mvn} install)` : plugin.detail;
          add(`${module.rel}:${plugin.goal}`, label, command, detail, plugin.debug);
        }
      }
      add('package', 'package', `${mvn} package`, 'build everything', false);
      add('test', 'test', `${mvn} test`, 'run all tests', true);
    }
    return result;
  },
};

/** The root module and every module listed in <modules>, recursively; rel = path from the root ("" for the root). */
async function modulesOf(ctx: DetectContext, root: string) {
  const out: { rel: string; dir: string }[] = [];
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > 6 || out.some(m => m.dir === dir)) return;
    const pom = await readPom(ctx, dir);
    if (pom === undefined) return;
    out.push({ rel: relDirOf({ name: '', path: root }, dir), dir });
    for (const m of moduleNames(pom)) await visit(path.join(dir, m), depth + 1);
  };
  await visit(root, 0);
  return out;
}

/** <module>a</module> entries of the main <modules> block (not inside <profiles>). */
export function moduleNames(pom: string): string[] {
  const modules = /<modules>([\s\S]*?)<\/modules>/.exec(pom)?.[1] ?? '';
  return [...modules.matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)].map(m => m[1].replace(/\/pom\.xml$/, '').replace(/\/$/, ''));
}

/** pom.xml text without comments, <profiles> and <pluginManagement> (those don't apply plugins). */
async function readPom(ctx: DetectContext, dir: string) {
  const text = await ctx.readText(path.join(dir, 'pom.xml'));
  return text
    ?.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<profiles>[\s\S]*?<\/profiles>/g, '')
    .replace(/<pluginManagement>[\s\S]*?<\/pluginManagement>/g, '');
}

function packaging(pom: string): string {
  // The project's own <packaging>, not one inside <parent> or a dependency.
  const own = pom.replace(/<parent>[\s\S]*?<\/parent>/, '').replace(/<dependencies>[\s\S]*?<\/dependencies>/g, '');
  return /<packaging>\s*([\w-]+)\s*<\/packaging>/.exec(own)?.[1] ?? 'jar';
}

function hasPlugin(pom: string, artifact: string): boolean {
  const plugins = /<build>[\s\S]*?<plugins>([\s\S]*?)<\/plugins>/.exec(pom)?.[1] ?? '';
  return new RegExp(`<artifactId>\\s*${artifact}\\s*</artifactId>`).test(plugins);
}

/** spring-boot-starter-parent + a starter dependency: spring-boot:run works without declaring the plugin. */
function isSpringBootByParent(pom: string): boolean {
  const parent = /<parent>([\s\S]*?)<\/parent>/.exec(pom)?.[1] ?? '';
  return /spring-boot-starter-parent/.test(parent) && /<artifactId>\s*spring-boot-starter[\w-]*\s*<\/artifactId>/.test(pom.replace(parent, ''));
}

const JDWP_AGENT = '-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=5005';
