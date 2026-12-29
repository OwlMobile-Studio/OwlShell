import type { Target } from "../app/run/detect/util.ts";

// The shape the detector tests compare against, carried over from Owl Runner.
export function toRunJsonEntry(d: Target) {
  return {
    name: d.name,
    ...(d.type ? { type: d.type } : {}),
    command: d.command,
    ...(d.relDir ? { cwd: `\${workspaceFolder}/${d.relDir}` } : {}),
  };
}
