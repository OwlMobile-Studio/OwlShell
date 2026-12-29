import path from 'node:path';

export interface Folder { name: string; path: string }

/** The only view of the disk a detector gets. */
export interface DetectContext {
  folders: Folder[];
  findFiles(glob: string): Promise<string[]>;
  readText(file: string): Promise<string | undefined>;
  exists(file: string): Promise<boolean>;
}

/** One thing a project can run. */
export interface Target {
  id: string;
  name: string;
  label: string;
  command: string;
  cwd: string;
  folder: Folder;
  relDir: string;
  group: string;
  type?: string;
  detail?: string;
}

export interface Detector {
  id: string;
  label: string;
  icon: string;
  markers: string[];
  detect(ctx: DetectContext): Promise<Target[]>;
}

export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** Folders skipped by every detector. (Not `bin`: Rust's src/bin and script folders live there; .NET skips its own.) */
export const EXCLUDED_DIRS = [
  'node_modules', 'bower_components', '.git', 'vendor', 'target', 'build', 'dist', 'out',
  '.venv', 'venv', '__pycache__', '.gradle', 'obj', 'Pods', '.dart_tool', '.next', '.nuxt',
];

/** The workspace folder containing a path. */
export function folderOf(ctx: DetectContext, file: string): Folder | undefined {
  return ctx.folders
    .filter(f => file === f.path || file.startsWith(f.path + path.sep))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** "/"-separated path of dir relative to the folder ("" for the folder itself). */
export function relDirOf(folder: Folder, dir: string): string {
  return path.relative(folder.path, dir).split(path.sep).join('/');
}

/**
 * Where a project lives, for names and menu groups: its relative folder, or the
 * workspace folder name in a multi-root workspace, or "" for a single root project.
 */
export function locationOf(ctx: DetectContext, folder: Folder, relDir: string): string {
  return relDir || (ctx.folders.length > 1 ? folder.name : '');
}

/** "dev" or "dev (packages/web)". */
export function displayName(label: string, location: string): string {
  return location ? `${label} (${location})` : label;
}

/** Shallowest first, then alphabetical: root projects come before nested ones. */
export function byDepth(a: string, b: string): number {
  return a.split(/[\\/]/).length - b.split(/[\\/]/).length || a.localeCompare(b);
}

export async function readJson(ctx: DetectContext, file: string): Promise<unknown> {
  const text = await ctx.readText(file);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// Names come out of project files, so they are not ours to trust: a script
// called "$(rm -rf ~)" has to reach npm as that name and nothing else. Double
// quotes would still expand it. Single quotes expand nothing, in POSIX shells
// and in PowerShell alike; only escaping a quote differs.
export function shellArg(arg: string): string {
  if (/^[\w:.@/+=-]+$/.test(arg)) return arg;
  return process.platform === 'win32'
    ? `'${arg.replace(/'/g, "''")}'`
    : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** One command, then another. Windows PowerShell 5 has no `&&`. */
export function then(first: string, next: string): string {
  return process.platform === 'win32' ? `${first}; ${next}` : `${first} && ${next}`;
}
