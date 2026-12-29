// How much of each agent account's limits is used, for the bars at the bottom
// of the sidebar. See docs/usage.md.
//
// An account is a config folder: `claude` and an alias that sets
// CLAUDE_CONFIG_DIR are two. The numbers come from the agents' own programs,
// which do the signing in: OwlShell never reads a token. Neither question is a
// prompt, so neither uses up any of what it measures.
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aliasLines, PREFIX } from "./agents.ts";
import type { UsageAccount } from "./types/ipc.ts";

export type Env = Record<string, string | undefined>;
type Metered = "claude" | "codex";               // the ones that can say how much is used
type Window = UsageAccount["windows"][number];
interface Shell { env: Env; aliases: Map<string, string> }
interface Account { id: string; kind: Metered; dir: string | null; program: string }
type Named = Account & { name: string };
interface Usages { windows: Window[]; unsupported?: boolean }
interface Info { windows?: Window[]; at?: number; tried?: number; failed?: boolean; unsupported?: boolean; loading?: boolean }

const WIN = process.platform === "win32";
const MARK = "owl-usage";
const TIMEOUT_MS = 30_000;
export const GAP_MS = 2 * 60_000;         // at most this often because of a turn
export const BUSY_MS = 5 * 60_000;        // while an agent is still working
const SETTLE_MS = 20_000;          // after a reset, before asking what is left

const DIR_VAR: Record<Metered, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };
const HOME_DIR: Record<Metered, string> = { claude: ".claude", codex: ".codex" };

const isMetered = (kind: string): kind is Metered => !!DIR_VAR[kind as Metered];

// ---- which accounts there are --------------------------------------------

const PROBE = [
  `printf '${MARK}:PATH=%s\\n' "$PATH"`,
  ...Object.values(DIR_VAR).map(v => `printf '${MARK}:${v}=%s\\n' "$${v}"`),
  `printf '${MARK}:aliases\\n'`,
  "alias",
  `printf '${MARK}:end\\n'`,
].join("\n");

export function parseShell(out: string): Shell {
  const env: Env = {}, lines: string[] = [];
  let inAliases = false;
  for (const line of out.split("\n")) {
    if (line === `${MARK}:aliases`) { inAliases = true; continue; }
    if (line === `${MARK}:end`) { inAliases = false; continue; }
    if (inAliases) { lines.push(line); continue; }
    const m = line.match(new RegExp(`^${MARK}:([A-Z_]+)=(.*)$`));
    if (m && m[2]) env[m[1]] = m[2];
  }
  return { env, aliases: new Map(aliasLines(lines.join("\n"))) };
}

// The agents are typed into the user's shell, so its aliases and its PATH are
// what decide which program and which account they mean.
function askShell(shell: string): Promise<Shell> {
  const mine: Shell = { env: { PATH: process.env.PATH || "" }, aliases: new Map() };
  for (const v of Object.values(DIR_VAR)) if (process.env[v]) mine.env[v] = process.env[v];
  if (WIN || !["bash", "zsh", "sh", "dash", "ksh"].includes(path.basename(shell || ""))) return Promise.resolve(mine);
  return new Promise(resolve => {
    execFile(shell, ["-ic", PROBE], { cwd: os.homedir(), timeout: 5000, maxBuffer: 1 << 20, encoding: "utf8" },
      (_err, stdout) => {
        const got = parseShell(stdout || "");
        resolve(got.env.PATH ? got : mine);
      });
  });
}

// Words as a shell would split them. Quotes are taken off.
const words = (text: string): string[] => (text.match(/(?:[^\s"']|"[^"]*"|'[^']*')+/g) || []).map(w => w.replace(/["']/g, ""));

// Only the home folder is filled in. Anything else a shell would work out is
// not guessed at: null, and the account gets no bar.
function expand(value: string, home: string): string | null {
  const v = value.replace(/^~(?=\/|$)/, home).replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home);
  return /[$`]/.test(v) ? null : v;
}

const real = (dir: string): string => { try { return fs.realpathSync(dir); } catch { return path.resolve(dir); } };

export function accountId(kind: Metered, dir: string | null | undefined, home = os.homedir()): string {
  return `${kind}:${real(dir || path.join(home, HOME_DIR[kind]))}`;
}

// What a command from the agents list runs, and as whom.
export function resolve(command: string, { env, aliases }: Shell, home = os.homedir()): Account | null {
  const set: Record<string, string> = {}, used = new Set<string>();
  let todo = words(command);
  for (let w = todo.shift(); w !== undefined; w = todo.shift()) {
    const eq = w.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s);
    if (eq) {
      const v = expand(eq[2], home);
      if (v === null) return null;
      set[eq[1]] ??= v;
      continue;
    }
    if (PREFIX.has(w)) continue;
    const alias = aliases.get(w);
    if (alias !== undefined && !used.has(w)) { used.add(w); todo = [...words(alias), ...todo]; continue; }
    const kind = path.basename(w, WIN ? ".exe" : "");
    if (!isMetered(kind)) return null;
    // Pointed at some other service, so there is no subscription to measure.
    if (Object.keys(set).some(k => /^(ANTHROPIC|OPENAI)_/.test(k))) return null;
    const dir = set[DIR_VAR[kind]] || env[DIR_VAR[kind]] || null;
    return { id: accountId(kind, dir, home), kind, dir, program: path.isAbsolute(w) ? w : kind };
  }
  return null;
}

// The list is out of the settings, so each of them is looked at.
export function accountsOf(agents: unknown, shell: Shell, home?: string): Named[] {
  const found = new Map<string, Named>();
  for (const a of (Array.isArray(agents) ? agents : []) as ({ name?: unknown; command?: unknown } | null)[]) {
    const acc = typeof a?.command === "string" ? resolve(a.command, shell, home) : null;
    if (acc && !found.has(acc.id)) found.set(acc.id, { ...acc, name: typeof a?.name === "string" && a.name ? a.name : acc.kind });
  }
  return [...found.values()];
}

// ---- asking them ---------------------------------------------------------

function findProgram(name: string, dirs: string): string | null {
  if (path.isAbsolute(name)) return name;
  for (const d of dirs.split(path.delimiter).filter(Boolean)) {
    const file = path.join(d, name + (WIN ? ".exe" : ""));
    try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch { /* next */ }
  }
  return null;
}

export function envFor(acc: Pick<Account, "kind" | "dir">, shellEnv: Env): Env {
  const env: Env = { ...process.env, PATH: shellEnv.PATH || process.env.PATH };
  // Left out for the default account rather than set to its folder: Claude
  // Code keeps .claude.json somewhere else when the variable is there.
  if (acc.dir) env[DIR_VAR[acc.kind]] = acc.dir; else delete env[DIR_VAR[acc.kind]];
  return env;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Dec 26, 3am (Asia/Bangkok)" as a time in ms, or null when unsure.
export function resetTime(text: string, now = Date.now(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone): number | null {
  const m = text.match(/^(?:([A-Z][a-z]{2}) (\d{1,2})(?:,| at) )?(\d{1,2})(?::(\d\d))?(am|pm) \(([^)]+)\)$/);
  if (!m || m[6] !== zone) return null;
  const at = new Date(now);
  const hour = (+m[3] % 12) + (m[5] === "pm" ? 12 : 0);
  if (m[1]) {
    if (!MONTHS.includes(m[1])) return null;
    at.setMonth(MONTHS.indexOf(m[1]), +m[2]);
  }
  at.setHours(hour, +(m[4] || 0), 0, 0);
  // No year is given, so late December talks about next January.
  if (m[1] && at.getTime() < now - 180 * 86400_000) at.setFullYear(at.getFullYear() + 1);
  if (!m[1] && at.getTime() < now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

// Claude Code answers in words meant for a person. A line that does not look
// exactly as expected gives no number, never a guess.
export function parseClaude(stdout: string, now?: number, zone?: string): Usages {
  let r: { local_command?: unknown; result?: unknown };
  try { r = JSON.parse(stdout) as typeof r; } catch { throw new Error("no answer"); }
  // Taken for a prompt by a version without the command: that costs, so it
  // must not be asked again.
  if (r.local_command !== "usage") return { unsupported: true, windows: [] };
  const windows: Window[] = [];
  for (const line of String(r.result || "").split("\n")) {
    const m = line.match(/^Current (session|week \(all models\)): (\d{1,3})% used(?: · .*?)??(?: · resets (.+))?$/);
    if (!m || +m[2] > 100) continue;
    windows.push({ label: m[1] === "session" ? "5h" : "week", used: +m[2],
                   resets: m[3] ? resetTime(m[3].trim(), now, zone) : null });
  }
  return { windows };
}

function windowName(mins: number | undefined): string {
  if (mins === 10080) return "week";
  if (!mins) return "limit";
  if (mins % 1440 === 0) return `${mins / 1440}d`;
  return mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
}

interface CodexWindow { usedPercent: number; windowDurationMins?: number; resetsAt?: number | null }
interface CodexAnswer { rateLimits?: { primary?: CodexWindow | null; secondary?: CodexWindow | null } | null }
const isNumber = (v: unknown): v is number => Number.isFinite(v);

export function parseCodex(result: CodexAnswer | null | undefined): Usages {
  const lim = result?.rateLimits;
  const windows = [lim?.primary, lim?.secondary].filter((w): w is CodexWindow => isNumber(w?.usedPercent)).map(w => ({
    label: windowName(w.windowDurationMins),
    used: Math.min(100, Math.max(0, Math.round(w.usedPercent))),
    resets: isNumber(w.resetsAt) ? w.resetsAt * 1000 : null,
  }));
  return { windows };
}

function askClaude(file: string, env: Env): Promise<Usages> {
  return new Promise((done, fail) => {
    // Not your hooks and not your MCP servers: this runs often, unseen.
    const args = ["-p", "/usage", "--output-format", "json", "--no-session-persistence",
                  "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
    const child = execFile(file, args, { cwd: os.homedir(), env: { ...env, DISABLE_AUTOUPDATER: "1" },
                                         timeout: TIMEOUT_MS, maxBuffer: 1 << 20, encoding: "utf8", windowsHide: true },
      (_err, stdout) => { try { done(parseClaude(stdout)); } catch (e) { fail(e); } });
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
}

function askCodex(file: string, env: Env): Promise<Usages> {
  return new Promise((done, fail) => {
    const child = spawn(file, ["app-server"], { cwd: os.homedir(), env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    let buf = "", over = false;
    const end = (then: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      child.stdin.end();                       // it leaves by itself when told no more is coming
      const kill = setTimeout(() => child.kill(), 2000);
      child.once("exit", () => clearTimeout(kill));
      then();
    };
    const timer = setTimeout(() => end(() => fail(new Error("no answer"))), TIMEOUT_MS);
    child.on("error", e => end(() => fail(e)));
    child.on("exit", () => end(() => fail(new Error("no answer"))));
    child.stdin.on("error", () => {});
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      if (over) return;
      buf += d;
      if (buf.length > 1 << 20) return end(() => fail(new Error("too much")));
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        let m: { id?: unknown; error?: unknown; result?: CodexAnswer }; try { m = JSON.parse(line) as typeof m; } catch { continue; }
        if (m.id !== 2) continue;
        if (m.error) return end(() => fail(new Error("refused")));
        const got = parseCodex(m.result);
        return end(() => done(got));
      }
    });
    const say = (m: object) => child.stdin.write(JSON.stringify(m) + "\n");
    say({ id: 1, method: "initialize", params: { clientInfo: { name: "owlshell", version: "0.2.0" } } });
    say({ method: "initialized" });
    say({ id: 2, method: "account/rateLimits/read" });
  });
}

function ask(acc: Account, shellEnv: Env): Promise<Usages> {
  const file = findProgram(acc.program, shellEnv.PATH || process.env.PATH || "");
  if (!file) return Promise.reject(new Error("not installed"));
  return (acc.kind === "claude" ? askClaude : askCodex)(file, envFor(acc, shellEnv));
}

// ---- which account a tab is on -------------------------------------------
// From the agent running under its shell, so typing the alias yourself counts
// too. Linux only, like the other things read from /proc.
export function accountUnder(pid: number): string | null {
  const a = agentUnder(pid);
  return a && accountId(a.kind, a.dir);
}

// `dir` is its config folder.
export interface AgentUnder { kind: Metered; pid: number; dir: string }
export function agentUnder(pid: number): AgentUnder | null {
  const p = programUnder(pid, isMetered);
  if (!p) return null;
  const { name: kind, env } = p, dir = env[DIR_VAR[kind]];
  try { return { kind, pid: p.pid, dir: dir ? path.resolve(fs.readlinkSync(`/proc/${p.pid}/cwd`), dir) : path.join(env.HOME || os.homedir(), HOME_DIR[kind]) }; }
  catch { return null; }               // it has gone
}

// The nearest program under a process that is one of those looked for.
export function programUnder<T extends string>(pid: number, is: (name: string) => name is T): { name: T; pid: number; env: Env } | null;
export function programUnder(pid: number, is: (name: string) => boolean): { name: string; pid: number; env: Env } | null;
export function programUnder(pid: number, is: (name: string) => boolean): { name: string; pid: number; env: Env } | null {
  if (process.platform !== "linux") return null;
  const read = (p: number | string, f: string) => fs.readFileSync(`/proc/${p}/${f}`, "utf8");
  const queue: (number | string)[] = [pid];
  for (let i = 0; i < queue.length && i < 200; i++) {
    const p = queue[i];
    try {
      const name = read(p, "comm").trim();
      if (i && is(name)) {
        const env: Env = Object.fromEntries(read(p, "environ").split("\0").filter(Boolean)
          .map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
        return { name, pid: Number(p), env };
      }
      queue.push(...read(p, `task/${p}/children`).trim().split(" ").filter(Boolean));
    } catch { /* it has gone, or is not ours to read */ }
  }
  return null;
}

// ---- when to ask ---------------------------------------------------------
interface Options {
  enabled: () => boolean;
  agents: () => unknown;
  shell: string;
  sessionPid: (session: string) => number | null | undefined;
  lookup?: (shell: string) => Promise<Shell>;
  fetch?: (acc: Account, env: Env) => Promise<Usages>;
  under?: (pid: number) => string | null;
}

export class Usage extends EventEmitter<{ changed: [accounts: UsageAccount[]] }> {
  enabled: Options["enabled"];
  agents: Options["agents"];
  shell: string;
  sessionPid: Options["sessionPid"];
  lookup: NonNullable<Options["lookup"]>;
  fetch: NonNullable<Options["fetch"]>;
  under: NonNullable<Options["under"]>;
  accounts: Named[] = [];
  shellEnv: Env = {};
  info = new Map<string, Info>();
  later = new Map<string, NodeJS.Timeout>();     // a turn that ended too soon after the last
  busy = new Map<string, string | null>();       // session -> account id, or null when it cannot be told
  line: Promise<void> = Promise.resolve();       // one at a time: each is a whole program starting
  tick: NodeJS.Timeout | null = null;
  resetTimer: NodeJS.Timeout | undefined;
  starting: object | null = null;

  // `enabled` and `agents` are asked each time, since both are settings.
  constructor({ enabled, agents, shell, sessionPid, lookup = askShell, fetch = ask, under = accountUnder }: Options) {
    super();
    this.enabled = enabled;
    this.agents = agents;
    this.shell = shell;
    this.sessionPid = sessionPid;
    this.lookup = lookup;
    this.fetch = fetch;
    this.under = under;
  }

  // Only accounts with something to show. Without a plan there are no limits.
  list(): UsageAccount[] {
    if (!this.enabled()) return [];
    return this.accounts.flatMap(({ id, kind, name }) => {
      const i = this.info.get(id);
      return i?.windows?.length ? [{ id, kind, name, windows: i.windows, at: i.at, failed: !!i.failed, loading: !!i.loading }] : [];
    });
  }

  changed(): void { this.emit("changed", this.list()); }

  // At the start, and when the switch or the list of agents changes.
  async start(): Promise<void> {
    if (!this.enabled()) { this.stop(); this.changed(); return; }
    const turn = this.starting = {};
    const shell = await this.lookup(this.shell);
    if (this.starting !== turn || !this.enabled()) return;
    this.shellEnv = shell.env;
    this.accounts = accountsOf(this.agents(), shell);
    this.changed();
    this.arm();
    this.pace();
    for (const a of this.accounts) if (!this.info.has(a.id)) this.refresh(a.id);
  }

  refresh(id: string): Promise<void> | undefined {
    const acc = this.accounts.find(a => a.id === id);
    if (!acc || !this.enabled()) return;
    const i: Info = this.info.get(id) || {};
    if (i.loading || i.unsupported) return;
    clearTimeout(this.later.get(id));
    this.later.delete(id);
    this.info.set(id, { ...i, loading: true });
    this.changed();
    this.line = this.line.then(async () => {
      const now: Info = { tried: Date.now() };
      try {
        const r = await this.fetch(acc, this.shellEnv);
        Object.assign(now, { windows: r.windows, unsupported: r.unsupported, at: Date.now() });
      } catch {
        // Offline, say. The last numbers stay, marked as old, until a reset
        // makes them wrong.
        const windows = (i.windows || []).filter(w => !w.resets || w.resets > Date.now());
        Object.assign(now, { windows, at: i.at, failed: true });
      }
      this.info.set(id, now);
      this.changed();
      this.arm();
    });
    return this.line;
  }

  // A turn ended. Several close together make one question, asked at the end
  // of the wait so that the last of them is counted.
  turn(id: string): void {
    if (!this.accounts.some(a => a.id === id) || this.later.has(id)) return;
    const wait = (this.info.get(id)?.tried || 0) + GAP_MS - Date.now();
    if (wait <= 0 && !this.info.get(id)?.loading) { this.refresh(id); return; }
    this.later.set(id, unref(setTimeout(() => { this.later.delete(id); this.refresh(id); }, Math.max(wait, 5000))));
  }

  of(session: string): string | null {
    const pid = this.sessionPid(session);
    return pid ? this.under(pid) : null;
  }

  // Every tab with an agent at work, each time that changes. One that is no
  // longer named has finished. Its account is looked up at the start, because
  // by the end the program may have gone.
  working(sessions: string[]): void {
    const now = new Set(sessions);
    for (const [s, id] of [...this.busy]) {
      if (now.has(s)) continue;
      this.busy.delete(s);
      if (id) this.turn(id);
    }
    for (const s of now) if (!this.busy.get(s)) this.busy.set(s, this.of(s));
    this.pace();
  }

  pace(): void {
    if (!this.busy.size || !this.enabled()) { clearInterval(this.tick ?? undefined); this.tick = null; return; }
    this.tick ||= unref(setInterval(() => { for (const id of new Set(this.busy.values())) if (id) this.turn(id); }, BUSY_MS));
  }

  // Once for each reset, when it has passed.
  arm(): void {
    clearTimeout(this.resetTimer);
    const next = this.accounts.flatMap(a => (this.info.get(a.id)?.windows || []).map(w => w.resets ?? 0))
      .filter(at => at > Date.now()).sort((a, b) => a - b)[0];
    if (!next) return;
    // setTimeout cannot count past 24 days.
    const wait = Math.min(next - Date.now() + SETTLE_MS, 2 ** 31 - 1);
    this.resetTimer = unref(setTimeout(() => {
      for (const a of this.accounts) {
        if ((this.info.get(a.id)?.windows || []).some(w => w.resets && w.resets <= Date.now())) this.refresh(a.id);
      }
      this.arm();
    }, wait));
  }

  stop(): void {
    this.starting = null;
    clearInterval(this.tick ?? undefined);
    this.tick = null;
    clearTimeout(this.resetTimer);
    for (const t of this.later.values()) clearTimeout(t);
    this.later.clear();
  }
}

const unref = (t: NodeJS.Timeout): NodeJS.Timeout => { t.unref?.(); return t; };
