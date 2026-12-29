// Coding agents a tab can be opened for: Claude Code, Codex, Gemini,
// OpenCode.
//
// The list lives in settings and is the user's to edit. This only fills it the
// first time, and again when asked: once, never while tabs are running. It
// asks the user's own shell, because that is where the commands will be typed,
// and an alias such as `claude-quantm='CLAUDE_CONFIG_DIR=... claude'` exists
// nowhere else. Electron's own PATH can also be shorter than the shell's when
// the app is started from the desktop.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Agent, AgentKind } from "./types/settings.ts";

export const KINDS: Record<AgentKind, { name: string; command: string }> = {
  claude: { name: "Claude", command: "claude" },
  codex: { name: "Codex", command: "codex" },
  gemini: { name: "Gemini", command: "gemini" },
  opencode: { name: "OpenCode", command: "opencode" },
};
const isKind = (name: string): name is AgentKind => !!KINDS[name as AgentKind];
const WIN = process.platform === "win32";
const TIMEOUT_MS = 5000;
const MARK = "owl-agent";
// A name the shell will type and run. Anything else an alias list might hold
// is not offered, since it would be typed into a shell as it is.
const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

// Words in front of the program that do not change which program it is.
export const PREFIX = new Set(["env", "command", "exec", "nohup", "nice", "time", "builtin", "noglob"]);

// Which agent an alias ends up running: `CLAUDE_CONFIG_DIR=~/x claude` is
// Claude Code, `codex --full-auto` is Codex, `npx something` is neither.
export function kindOf(value: string): AgentKind | null {
  for (const word of value.trim().split(/\s+/)) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || PREFIX.has(word) || word.startsWith("-")) continue;
    const base = path.basename(word.replace(/^["']|["']$/g, ""));
    return isKind(base) ? base : null;
  }
  return null;
}

// `alias name='value'` from bash, `name=value` or `name='value'` from zsh.
export function aliasLines(text: string): [name: string, value: string][] {
  const found: [string, string][] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^alias\s+/, "");
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const name = line.slice(0, eq);
    let value = line.slice(eq + 1);
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/'\\''/g, "'");
    if (NAME.test(name)) found.push([name, value]);
  }
  return found;
}

type Alias = { name: string; kind: AgentKind };
export function parseAliases(text: string): Alias[] {
  const found: Alias[] = [];
  for (const [name, value] of aliasLines(text)) {
    if (isKind(name)) continue;             // `alias claude=...` is still `claude`
    const kind = kindOf(value);
    if (kind) found.push({ name, kind });
  }
  return found;
}

// What the shell printed between our marks. A noisy .bashrc may print
// anything around them, so only marked lines count.
export function parseProbe(out: string): Agent[] {
  const commands: AgentKind[] = [], aliases: string[] = [];
  let inAliases = false;
  for (const line of out.split("\n")) {
    if (line === `${MARK}:aliases`) { inAliases = true; continue; }
    if (line === `${MARK}:end`) { inAliases = false; continue; }
    if (inAliases) { aliases.push(line); continue; }
    const m = line.match(new RegExp(`^${MARK}:cmd:(\\w+)$`));
    const name = m?.[1];
    if (name && isKind(name)) commands.push(name);
  }
  return toList(commands, parseAliases(aliases.join("\n")));
}

function toList(commands: AgentKind[], aliases: Alias[]): Agent[] {
  return [
    ...commands.map(k => ({ name: KINDS[k].name, command: KINDS[k].command, kind: k })),
    ...aliases.map(a => ({ name: a.name, command: a.name, kind: a.kind })),
  ];
}

// For a shell this cannot ask: only what is on Electron's own PATH.
function onPath(): Agent[] {
  const exts = WIN ? [".exe", ".cmd", ".bat", ""] : [""];
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const has = (cmd: string) => dirs.some(d => exts.some(x => {
    try { return fs.statSync(path.join(d, cmd + x)).isFile(); } catch { return false; }
  }));
  return toList(Object.keys(KINDS).filter(isKind).filter(k => has(KINDS[k].command)), []);
}

const SCRIPT = [
  `for c in ${Object.keys(KINDS).join(" ")}; do`,
  `  command -v "$c" >/dev/null 2>&1 && printf '${MARK}:cmd:%s\\n' "$c"`,
  "done",
  `printf '${MARK}:aliases\\n'`,
  "alias",
  `printf '${MARK}:end\\n'`,
].join("\n");

// bash and zsh read their rc files only when interactive, and that is where
// aliases and nvm's PATH come from. -i without a terminal grumbles on stderr;
// that is ignored.
export function detect(shell: string): Promise<Agent[]> {
  const name = path.basename(shell || "");
  if (WIN || !["bash", "zsh", "sh", "dash", "ksh"].includes(name)) return Promise.resolve(onPath());
  return new Promise(resolve => {
    execFile(shell, ["-ic", SCRIPT], { cwd: os.homedir(), timeout: TIMEOUT_MS, maxBuffer: 1 << 20,
                                       encoding: "utf8" },
      (err, stdout) => {
        const list = stdout ? parseProbe(stdout) : [];
        resolve(list.length || !err ? list : onPath());
      });
  });
}
export { SCRIPT as __script };
