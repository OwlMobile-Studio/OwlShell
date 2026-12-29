import fs from "node:fs";
import path from "node:path";

import { EXCLUDED_DIRS, byDepth, type DetectContext } from "../app/run/detect/util.ts";

export const FIXTURES = path.resolve(import.meta.dirname, 'fixtures');

/** A DetectContext on real folders, like VS Code's but using the file system directly. */
export function fsContext(...folderPaths: string[]): DetectContext {
  const folders = folderPaths.map(p => {
    const abs = path.isAbsolute(p) ? p : path.join(FIXTURES, p);
    return { name: path.basename(abs), path: abs };
  });
  const excluded = new Set(EXCLUDED_DIRS);
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return excluded.has(e.name) ? [] : walk(full);
      return [full];
    });

  return {
    folders,
    async findFiles(glob) {
      return folders
        .flatMap(f => walk(f.path).filter(file => path.matchesGlob(path.relative(f.path, file).split(path.sep).join('/'), glob)))
        .sort(byDepth);
    },
    async readText(file) {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch {
        return undefined;
      }
    },
    async exists(file) {
      return fs.existsSync(file);
    },
  };
}
