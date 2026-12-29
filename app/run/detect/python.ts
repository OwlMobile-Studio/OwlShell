import path from 'node:path';

import { byDepth, displayName, folderOf, locationOf, relDirOf, shellArg, then } from './util.ts';
import type { DetectContext, Detector, Folder, Target } from './util.ts';
import { isTable, parseToml, tomlGet } from './toml.ts';
import type { TomlTable, TomlValue } from './toml.ts';

/** Files that make a folder a Python project. */
const PROJECT_FILES = ['pyproject.toml', 'Pipfile', 'manage.py', 'setup.py', 'setup.cfg', 'requirements.txt'];
/** Where FastAPI / Flask apps usually live, relative to the project folder. */
const APP_FILES = ['main.py', 'app.py', 'server.py', 'wsgi.py', 'asgi.py', 'app/main.py', 'app/__init__.py', 'app/app.py', 'src/main.py', 'src/app.py'];
/** Folders (one level deep) searched for runnable scripts, besides the project root. */
const SCRIPT_DIRS = new Set(['scripts', 'bin', 'tools', 'examples', 'src']);
const DJANGO_COMMANDS = ['runserver', 'migrate', 'makemigrations', 'test', 'shell'];
const MAX_MAIN_FILES = 30;
const MAX_FILES_READ = 80;

const MAIN_GUARD = /^if\s+__name__\s*==\s*["']__main__["']\s*:/m;

/** How commands are run in a project: through a package manager, a virtualenv, or the system Python. */
interface Runner {
  label: string;
  python: string;
  script(name: string): string;
  tool(module: string, args?: string): string;
}

interface Project { dir: string; folder: Folder; owns(file: string): boolean }

export const pythonDetector: Detector = {
  id: 'python',
  label: 'Python',
  icon: 'symbol-namespace',
  markers: [
    `**/{${PROJECT_FILES.join(',')},uv.lock,poetry.lock,pdm.lock,Pipfile.lock,requirements-*.txt,pytest.ini,conftest.py}`,
    '**/*.py',
],

  async detect(ctx) {
    const projects = await findProjects(ctx);
    const pyFiles = (await ctx.findFiles('**/*.py')).sort(byDepth);
    const result: Target[] = [];
    let filesRead = 0;

    for (const project of projects) {
      const { dir, folder } = project;
      const relDir = relDirOf(folder, dir);
      const location = locationOf(ctx, folder, relDir);
      const pyproject = await readToml(ctx, path.join(dir, 'pyproject.toml'));
      const pipfile = await readToml(ctx, path.join(dir, 'Pipfile'));
      const runner = await detectRunner(ctx, dir, folder.path, pyproject);
      const deps = (await dependencyText(ctx, dir)).toLowerCase();
      const group = `${location || 'root'} · ${runner.label}`;

      const add = (key: string, label: string, command: string, detail: string, debuggable = true) =>
        result.push({
          id: `python#${dir}#${key}`,
          name: displayName(label, location),
          label,
          command,
          cwd: dir,
          folder,
          relDir,
          group,
          type: debuggable ? 'python' : undefined,
          detail,
        });

      // 1. Scripts declared by the project.
      for (const [name, target] of entries(tomlGet(pyproject, 'project', 'scripts'))) {
        add(`script:${name}`, name, runner.script(name), describe(target), false);
      }
      for (const [name, target] of entries(tomlGet(pyproject, 'tool', 'poetry', 'scripts'))) {
        if (!tomlGet(pyproject, 'project', 'scripts', name)) add(`script:${name}`, name, runner.script(name), describe(target), false);
      }
      for (const [name, def] of entries(tomlGet(pyproject, 'tool', 'pdm', 'scripts'))) {
        if (name !== '_' && !name.startsWith('pre_') && !name.startsWith('post_')) add(`pdm:${name}`, name, `pdm run ${shellArg(name)}`, describe(def), false);
      }
      for (const [env, def] of entries(tomlGet(pyproject, 'tool', 'hatch', 'envs'))) {
        for (const [name, script] of entries(isTable(def) ? def.scripts : undefined)) {
          const ref = env === 'default' ? name : `${env}:${name}`;
          add(`hatch:${ref}`, ref, `hatch run ${shellArg(ref)}`, describe(script), false);
        }
      }
      for (const [name, cmd] of entries(tomlGet(pipfile, 'scripts'))) {
        add(`pipenv:${name}`, name, `pipenv run ${shellArg(name)}`, describe(cmd), false);
      }

      // 2. Frameworks.
      if (await ctx.exists(path.join(dir, 'manage.py'))) {
        for (const cmd of DJANGO_COMMANDS) add(`django:${cmd}`, `django ${cmd}`, `${runner.python} manage.py ${cmd}`, 'Django');
      }
      const appFiles = new Set<string>();
      for (const rel of APP_FILES) {
        const file = path.join(dir, rel);
        const text = filesRead < MAX_FILES_READ ? await ctx.readText(file) : undefined;
        if (text === undefined) continue;
        filesRead++;
        const app = findApp(text);
        if (!app) continue;
        appFiles.add(file);
        const { module, appDir } = moduleOf(rel);
        const target = `${module}:${app.variable}`;
        if (app.kind === 'fastapi') {
          const args = `${shellArg(target)} --reload${appDir ? ` --app-dir ${shellArg(appDir)}` : ''}`;
          add(`fastapi:${target}`, `uvicorn ${target}`, runner.tool('uvicorn', args), 'FastAPI dev server');
        } else {
          const appArg = appDir ? `${appDir}/${rel.slice(appDir.length + 1)}:${app.variable}` : target;
          add(`flask:${target}`, `flask ${target}`, runner.tool('flask', `--app ${shellArg(appArg)} run --debug`), 'Flask dev server');
        }
      }

      // 3. Packages with __main__.py → python -m <package>.
      for (const file of pyFiles.filter(f => path.basename(f) === '__main__.py' && project.owns(f))) {
        const rel = toPosix(path.relative(dir, path.dirname(file)));
        if (!rel || isTestPath(rel)) continue;
        const { module, appDir } = moduleOf(`${rel}/__init__.py`);
        const pkg = module.replace(/\.__init__$/, '');
        const command = appDir ? then(`cd ${shellArg(appDir)}`, `${runner.python} -m ${shellArg(pkg)}`) : `${runner.python} -m ${shellArg(pkg)}`;
        add(`module:${pkg}`, `python -m ${pkg}`, command, rel + '/__main__.py', !appDir);
      }

      // 4. Tests.
      const hasPytest =
        /\bpytest\b/.test(deps) ||
        !!tomlGet(pyproject, 'tool', 'pytest') ||
        (await ctx.exists(path.join(dir, 'pytest.ini'))) ||
        (await ctx.exists(path.join(dir, 'conftest.py')));
      if (hasPytest) add('pytest', 'pytest', runner.tool('pytest'), 'run all tests');

      // 5. Files with `if __name__ == "__main__":`.
      let mains = 0;
      for (const file of pyFiles) {
        if (mains >= MAX_MAIN_FILES || filesRead >= MAX_FILES_READ) break;
        if (!project.owns(file) || appFiles.has(file)) continue;
        const rel = toPosix(path.relative(dir, file));
        if (!isScriptCandidate(rel)) continue;
        const text = await ctx.readText(file);
        filesRead++;
        if (!text || !MAIN_GUARD.test(text)) continue;
        mains++;
        add(`file:${rel}`, rel, `${runner.python} ${shellArg(rel)}`, 'if __name__ == "__main__"');
      }
    }
    return result;
  },
};

/** Folders with a Python project file; a workspace folder with loose .py files counts too. */
async function findProjects(ctx: DetectContext): Promise<Project[]> {
  const dirs = new Set<string>();
  for (const name of [...PROJECT_FILES, 'requirements-*.txt']) {
    for (const file of await ctx.findFiles(`**/${name}`)) dirs.add(path.dirname(file));
  }
  for (const folder of ctx.folders) {
    if (![...dirs].some(d => d === folder.path || d.startsWith(folder.path + path.sep))) {
      if ((await ctx.findFiles('*.py')).some(f => path.dirname(f) === folder.path)) dirs.add(folder.path);
    }
  }
  const sorted = [...dirs].sort(byDepth);
  return sorted
    .map(dir => {
      const folder = folderOf(ctx, dir);
      if (!folder) return undefined;
      const owns = (file: string) => {
        if (!file.startsWith(dir + path.sep)) return false;
        // Not owned if a deeper project folder contains it.
        return !sorted.some(other => other !== dir && other.startsWith(dir + path.sep) && file.startsWith(other + path.sep));
      };
      return { dir, folder, owns };
    })
    .filter((p) => !!p);
}

/** Package manager from lockfiles / pyproject tables, else a virtualenv, else the system Python. */
export async function detectRunner(
  ctx: DetectContext,
  dir: string,
  root: string,
  pyproject: TomlTable | undefined,
): Promise<Runner> {
  const manager = (name: string): Runner => ({
    label: name,
    python: `${name} run python`,
    script: s => `${name} run ${shellArg(s)}`,
    tool: (m, args) => `${name} run ${m}${args ? ' ' + args : ''}`,
  });

  if (tomlGet(pyproject, 'tool', 'uv')) return manager('uv');
  if (tomlGet(pyproject, 'tool', 'poetry')) return manager('poetry');
  if (tomlGet(pyproject, 'tool', 'pdm')) return manager('pdm');

  const windows = process.platform === 'win32';
  for (let d = dir;; d = path.dirname(d)) {
    if (await ctx.exists(path.join(d, 'uv.lock'))) return manager('uv');
    if (await ctx.exists(path.join(d, 'poetry.lock'))) return manager('poetry');
    if (await ctx.exists(path.join(d, 'pdm.lock'))) return manager('pdm');
    if ((await ctx.exists(path.join(d, 'Pipfile.lock'))) || (await ctx.exists(path.join(d, 'Pipfile')))) return manager('pipenv');

    for (const venv of ['.venv', 'venv']) {
      const bin = windows ? path.join(d, venv, 'Scripts') : path.join(d, venv, 'bin');
      if (await ctx.exists(path.join(bin, windows ? 'python.exe' : 'python'))) {
        const relBin = toPosix(path.relative(dir, bin)) || '.';
        const python = shellArg(`${relBin}/python`);
        return {
          label: venv,
          python,
          script: s => shellArg(`${relBin}/${s}`),
          tool: (m, args) => `${python} -m ${m}${args ? ' ' + args : ''}`,
        };
      }
    }
    if (d === root || path.dirname(d) === d || !d.startsWith(root)) break;
  }

  const python = windows ? 'python' : 'python3';
  return { label: python, python, script: s => shellArg(s), tool: (m, args) => `${python} -m ${m}${args ? ' ' + args : ''}` };
}

/** pyproject + requirements + Pipfile + setup.py text, for dependency checks (pytest, …). */
async function dependencyText(ctx: DetectContext, dir: string) {
  const files = ['pyproject.toml', 'Pipfile', 'setup.py', 'setup.cfg', 'requirements.txt', 'requirements-dev.txt', 'requirements_dev.txt', 'dev-requirements.txt'];
  const texts = await Promise.all(files.map(f => ctx.readText(path.join(dir, f))));
  return texts.filter(Boolean).join('\n');
}

async function readToml(ctx: DetectContext, file: string) {
  const text = await ctx.readText(file);
  return text === undefined ? undefined : parseToml(text);
}

function entries(v: TomlValue | undefined): [string, TomlValue | undefined][] {
  return isTable(v) ? Object.entries(v) : [];
}

/** One-line description of a script definition (string, array or inline table). */
function describe(v: TomlValue | undefined): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(x => describe(x)).join(' && ');
  if (isTable(v)) {
    for (const key of ['cmd', 'shell', 'call', 'callable', 'composite', 'reference']) {
      if (v[key] !== undefined) return describe(v[key]);
    }
  }
  return '';
}

/** `app = FastAPI(...)` / `app = Flask(__name__)`. */
export function findApp(text: string): { kind: 'fastapi' | 'flask'; variable: string } | undefined {
  const fast = /^(\w+)\s*(?::\s*\w+\s*)?=\s*(?:fastapi\.)?FastAPI\(/m.exec(text);
  if (fast) return { kind: 'fastapi', variable: fast[1] };
  const flask = /^(\w+)\s*(?::\s*\w+\s*)?=\s*(?:flask\.)?Flask\(/m.exec(text);
  if (flask) return { kind: 'flask', variable: flask[1] };
  if (/^def create_app\(/m.test(text) && /\bflask\b/i.test(text)) return { kind: 'flask', variable: 'create_app()' };
  return undefined;
}

/** "app/main.py" → app.main; "src/pkg/main.py" → pkg.main with appDir "src". */
function moduleOf(rel: string) {
  const parts = toPosix(rel).replace(/\.py$/, '').split('/');
  const appDir = parts[0] === 'src' && parts.length > 1 ? 'src' : undefined;
  return { module: (appDir ? parts.slice(1) : parts).join('.'), appDir };
}

function isTestPath(rel: string): boolean {
  return /(^|\/)(tests?|testing)(\/|$)|(^|\/)test_[^/]*$|_test\.py$|(^|\/)conftest\.py$/.test(rel);
}

/** Root files and files one level down in scripts/, bin/, tools/, examples/, src/. */
function isScriptCandidate(rel: string): boolean {
  if (isTestPath(rel)) return false;
  const base = path.posix.basename(rel);
  if (['setup.py', 'manage.py', '__init__.py', '__main__.py', 'noxfile.py', 'fabfile.py', 'tasks.py'].includes(base)) return false;
  const parts = rel.split('/');
  return parts.length === 1 || (parts.length === 2 && SCRIPT_DIRS.has(parts[0]));
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}
