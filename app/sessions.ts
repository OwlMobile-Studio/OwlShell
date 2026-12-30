// Owns every PTY. Knows nothing about groups or tabs — the renderer owns those.
import { execFile, spawn } from "node:child_process";
import * as pty from "node-pty";
import type { IPty } from "node-pty";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { expandHome } from "./paths.ts";
import { shellArg, then } from "./run/detect/util.ts";
import { isPlain } from "./run/index.ts";
import * as marks from "./marks.ts";
import { killedIn } from "./limits.ts";
import type { Limits } from "./limits.ts";
import type { Ask } from "./askpass/index.ts";
import type { Done, Exit, NewSession, SessionInfo, SessionState, Started, TabServer } from "./types/ipc.ts";
import type { Sandbox, TabSandbox } from "./types/settings.ts";
import fs from "node:fs";

const WIN = process.platform === "win32";
const POLL_MS = 1000; // how often state dots and cwd refresh
const BRIEF_MS = 400; // a command shorter than this never shows as running
const LOOKS = 20;     // how often to look for a container's shell once it is up
// How many looks in a row must find a container's shell at its prompt before a
// command counts as over. With a hook the prompt says so itself, with the exit
// code, and this is for a shell whose prompt was replaced since.
const QUIET = 2, QUIET_HOOKED = 5;

function onPath(cmd: string): boolean {
  return (process.env.PATH || "").split(path.delimiter)
    .some(d => { try { return fs.statSync(path.join(d, cmd)).isFile(); } catch { return false; } });
}

// docs/architecture.md, "Platform notes"
export function defaultShell(): string {
  if (!WIN) return process.env.SHELL || "/bin/bash";
  for (const c of ["pwsh.exe", "powershell.exe"]) if (onPath(c)) return c;
  return process.env.COMSPEC || "cmd.exe";
}

const shellName = (f: string): string => path.basename(f, WIN ? ".exe" : "");

// ---------------------------------------------------------------- sandbox
// Docker-backed isolated sessions, Linux only. See docs/sandbox.md.
// A sandboxed session is still just a process on a PTY, so nothing above
// this file knows the difference.
export const SANDBOX_OK = process.platform === "linux";

// Args are passed as an array, never a shell string, so there is no injection
// to worry about — but a value starting with "-" would be read as a flag.
const safeArg = (v: unknown): v is string => typeof v === "string" && v.length > 0 && !v.startsWith("-");

const boxShell = (sb: Sandbox): string => sb.shell || "/bin/sh";

function dockerArgs(sb: Sandbox, container: string, hook: marks.Hook | null): string[] {
  // Docker does not expand ~ either, and it is what a person types. Expand
  // before the checks, so the checks see the path that will actually be bound.
  const folder = expandHome(sb.folder);
  if (!safeArg(sb.image)) throw new Error(`refusing suspicious image: ${sb.image}`);
  if (!safeArg(folder)) throw new Error(`refusing suspicious folder: ${sb.folder}`);
  if (!fs.existsSync(folder)) throw new Error(`folder does not exist: ${sb.folder}`);
  return [
    "run", "-i", "-t", "--rm", "--name", container,
    // Without this, every file the sandbox creates is root-owned on the host.
    "--user", `${process.getuid?.()}:${process.getgid?.()}`,
    "-v", `${folder}:/work`, "-w", "/work",
    // --user leaves no passwd entry, so HOME would be "/" and the shell would
    // have nowhere to put history or config.
    "-e", "HOME=/work",
    "-e", "TERM=xterm-256color",
    ...Object.entries(hook?.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    ...(sb.network ? [] : ["--network", "none"]),
    sb.image,
    boxShell(sb), ...(hook?.args ?? []),
  ];
}

// `docker run --rm` does NOT clean up when its client is killed: the container
// keeps running. Every sandboxed session must be killed by name.
function killContainer(name: string | null): void {
  if (!name) return;
  try {
    spawn("docker", ["kill", name],
      { stdio: "ignore", detached: true }).unref();
  } catch { /* docker gone; nothing we can do */ }
}

// The shell's working directory, which changes as the user cds. Linux only:
// there is no cheap equivalent on Windows, so tabs there keep their start dir.
function liveCwd(pid: number): string | null {
  if (process.platform !== "linux") return null;
  try { return fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return null; }
}

// Whether something other than the shell itself has the terminal. The name of
// the foreground process cannot tell "bash" from "bash build.sh"; the process
// group can.
function shellHasTerminal(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return f[2] === f[5];                  // pgrp, tpgid
  } catch { return true; }
}

// Everything the shell has started that is still there, by name: in front, in
// the background or suspended. All of it goes when the shell does.
function childrenOf(pid: number): string[] {
  try {
    return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(" ").filter(Boolean)
      .map(c => { try { return fs.readFileSync(`/proc/${c}/comm`, "utf8").trim(); } catch { return null; } })
      .filter(name => !!name) as string[];
  } catch { return []; }
}

// The shell of a container, as this computer numbers it. Docker says what the
// container began with, which is the shell or something that started it.
// Docker may also be in a virtual machine or on another computer, where the
// number means some other process here, so the process has to be of that container.
function shellIn(id: string, pid: number, shell: string): number | null {
  try {
    if (!fs.readFileSync(`/proc/${pid}/cgroup`, "utf8").includes(id)) return null;
    for (let at = pid, deep = 0; deep < 4; deep++) {
      if (fs.readFileSync(`/proc/${at}/comm`, "utf8").trim() === shell.slice(0, 15)) return at;
      const kids = fs.readFileSync(`/proc/${at}/task/${at}/children`, "utf8").trim().split(" ").filter(Boolean);
      if (kids.length !== 1) return null;
      at = Number(kids[0]);
    }
  } catch { /* gone, or not on this computer */ }
  return null;
}

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// A program that was cut off cannot put the terminal back as it found it: the
// alternate screen, mouse reporting, bracketed paste, a hidden cursor, colours.
const TIDY = "\x1b[?47l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m\r\n";
// What ssh exits with when it is ssh that failed, not what you ran.
const SSH_FAILED = 255;
const SIGKILL = 9;

let nextId = 1;

interface Session {
  id: string;
  proc: IPty;
  pid: number;
  shell: string;
  container: string | null;        // its name
  sandbox: TabSandbox | null;
  boxShell?: string;               // the name of the shell in the container
  inner?: number;                  // that shell's process, once found
  looks?: number;                  // how often it was looked for, in a container that is up
  looking?: boolean;
  known?: boolean;                 // it can be told whether something runs in there
  hooked?: boolean;                // that shell was given our hook
  prompted?: boolean;              // its prompt has spoken through our hook
  quiet?: number;                  // looks in a row that found it at its prompt
  server?: TabServer;              // an SSH tab
  cwd: string;
  state: SessionState;
  code?: number;                   // what the last command failed with
  active: boolean;                 // on screen
  idle?: string;                   // the foreground process when nothing is running
  mark?: string;
  marked?: boolean;                // the shell has spoken through its marks
  open?: boolean;                  // it said that a command began, and not yet that it ended
  brief?: NodeJS.Timeout;
  lastData?: number;
  interrupted?: boolean;
  starting?: boolean;
  ran?: boolean;                   // a tab that exists to run one thing, and has
  command?: string | null;
  closing?: boolean;
  place?: string;                  // where the kernel counts for it, see limits.ts
  killed?: number;                 // how many programs in it had run out of memory
}
interface Heard {
  data: [id: string, data: string];
  state: [id: string, state: SessionState, code?: number];
  cwd: [id: string, cwd: string];
  known: [id: string];
  starved: [id: string];           // a program in it was ended for want of memory
  exit: [id: string, info: Exit];
}
type Size = { cols?: number; rows?: number };

export class Sessions extends EventEmitter<Heard> {
  map = new Map<string, Session>();
  lost = new Map<string, TabServer>();     // by session, for SSH tabs that were cut off
  dead = new Set<string>();                // whose shell was killed, and whose tab is still there
  limits: Limits | null = null;            // for the shells on this computer
  timer: NodeJS.Timeout | null = null;

  // `ours` is apart from the options, which can come from a paired device.
  create({ cwd, cols, rows, sandbox }: NewSession = {}, ours: { env?: Record<string, string>; ended?: () => void } = {}): SessionInfo {
    const id = String(nextId++);
    const box = sandbox && sandbox.image && SANDBOX_OK ? sandbox : null;
    const container = box ? `owlshell-${process.pid}-${id}` : null;

    const shell = defaultShell();
    // A folder typed by a person starts with ~ more often than not, and a PTY
    // will not expand it. Falls back to home if the folder has gone away, so a
    // renamed project does not leave a group unable to open a tab.
    const want = expandHome(cwd);
    const start = want && fs.existsSync(want) ? want : os.homedir();
    const file = box ? "docker" : shell;
    const hook = box ? marks.launchBoxed(boxShell(box)) : marks.launch(shell);
    const args = box && container ? dockerArgs(box, container, hook) : hook?.args ?? [];

    // A container is Docker's, and not within reach of our limits.
    const go = (!box && this.limits?.wrap(file, args)) || { file, args };
    const proc = pty.spawn(go.file, go.args, {
      name: "xterm-256color",
      cols: cols || 80, rows: rows || 24,
      cwd: box ? os.homedir() : start,
      env: { ...process.env, ...(box ? {} : hook?.env), ...ours.env },
      // useConpty deliberately unset: deprecated, ConPTY is the only Windows backend.
    });
    const s: Session = {
      id, proc, shell, container,
      idle: shellName(shell),
      ...(box ? { boxShell: path.posix.basename(boxShell(box)), hooked: !!hook } : {}),
      pid: proc.pid,
      cwd: box ? box.folder : start,
      sandbox: box ? { image: box.image, folder: box.folder } : null,
      state: "idle", active: false, mark: box ? undefined : hook?.mark,
    };
    const read = hook && marks.reader(hook.mark, () => this.began(s), code => (box ? this.prompted(s, code) : this.ended(s, code)));
    proc.onData(d => { s.lastData = Date.now(); read?.(d); this.emit("data", s.id, d); });
    proc.onExit(({ exitCode, signal }) => {
      ours.ended?.();
      killContainer(s.container);
      clearTimeout(s.brief);
      this.map.delete(s.id);
      // A shell does not end like this by itself. Mostly it is the system, out
      // of memory, and a tab that is just gone would not say so.
      const killed = !s.closing && !box && signal === SIGKILL;
      if (killed) { this.dead.add(s.id); this.emit("data", s.id, TIDY); }
      this.emit("exit", s.id, { exitCode, signal, killed });
      if (!this.map.size) this.stopPolling();
    });
    this.map.set(s.id, s);
    this.startPolling();
    return this.info(s);
  }

  // An SSH tab. Apart from create(), whose options also come from paired
  // devices: they must not be able to reach your servers through this one.
  // With `again`, the same tab once more after its connection dropped.
  // `ask` answers ssh's questions, see askpass/. Without it they are asked in
  // the tab by ssh itself.
  connect({ args, server, ask }: { args: string[]; server: TabServer; ask?: Ask | null },
          { cols, rows, again }: Size & { again?: string } = {}): SessionInfo & { server: TabServer } {
    const ssh = WIN ? "ssh.exe" : "ssh";
    if (!onPath(ssh)) throw new Error("The ssh program was not found. Install the OpenSSH client and try again.");
    if (again && !this.lost.has(again)) throw new Error("That tab is not waiting to reconnect.");
    const id = again || String(nextId++);
    const proc = pty.spawn(ssh, [...(ask?.args || []), ...args], {
      name: "xterm-256color",
      cols: cols || 80, rows: rows || 24,
      cwd: os.homedir(),
      // Passwords are typed in the tab, not in a window ssh opens for them.
      env: { ...process.env, SSH_ASKPASS_REQUIRE: "never", ...ask?.env },
    });
    ask?.started(proc.pid);
    this.lost.delete(id);
    const s: Session = { id, proc, shell: ssh, container: null, pid: proc.pid, cwd: server.where,
                sandbox: null, server, state: "idle", active: false };
    proc.onData(d => this.emit("data", id, d));
    proc.onExit(({ exitCode, signal }) => {
      this.map.delete(id);
      ask?.ended();
      // Logging out closes the tab, as in any shell. Being cut off does not:
      // what it printed is still worth reading.
      const lost = !s.closing && (exitCode === SSH_FAILED || !!signal);
      if (lost) { this.lost.set(id, server); this.emit("data", id, TIDY); }
      this.emit("exit", id, { exitCode, signal, lost });
      if (!this.map.size) this.stopPolling();
    });
    this.map.set(id, s);
    this.startPolling();
    return { ...this.info(s), server };
  }

  info(s: Session): SessionInfo {
    return { id: s.id, pid: s.pid, shell: s.shell, cwd: s.cwd, state: s.state, sandbox: s.sandbox };
  }
  get(id: string): Session | undefined { return this.map.get(id); }

  write(id: string, data: string | Buffer): void {
    const s = this.map.get(id);
    if (!s) return;
    if (data.includes("\x03")) s.interrupted = true;
    s.proc.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const s = this.map.get(id);
    if (!s) return;
    try { s.proc.resize(Math.max(cols, 1), Math.max(rows, 1)); } catch { /* raced with exit */ }
  }

  // Linux has real signals; Windows has none, so an interrupt is a byte written
  // into the PTY. Keeping the translation here keeps the IPC surface uniform.
  interrupt(id: string): void {
    const s = this.map.get(id);
    if (!s) return;
    s.interrupted = true;
    if (WIN) return s.proc.write("\x03");
    try { process.kill(s.proc.pid, "SIGINT"); } catch { s.proc.write("\x03"); }
  }

  cwdOf(id: string): string | undefined {
    const s = this.map.get(id);
    return s && (liveCwd(s.pid) || s.cwd);
  }

  // Types a command into the shell, as a person would, so it has their PATH
  // and aliases, can be recalled with the up arrow, and leaves a usable shell
  // when it ends. `first` goes before it on the same line, so that this does not
  // start when that fails. On Windows it does.
  //
  // Asked again while the last one is still going, it interrupts that first.
  // On Windows, and in a container whose shell cannot be seen, there is no
  // telling whether the shell is back at its prompt, and typing a command into some other program's input
  // would be worse than useless, so the caller is told to start over in a new
  // shell instead. The same goes for a program that ignores the interrupt.
  // `typed`: the same command with what OwlShell adds to it, which is not shown
  // as what the tab runs.
  async run(id: string, command: string, dir?: string | null, first?: string | null, typed = command): Promise<Started> {
    if (first && !isPlain(first)) return { error: "the command to run first cannot be typed" };
    const s = this.map.get(id);
    if (!s) return { error: "that shell has closed" };
    if (s.server) return { error: "that tab is on a server" };
    if (s.starting) return { ok: true };
    s.starting = true;
    try {
      if (s.ran) {
        const pid = s.container ? s.inner : s.pid;
        if (!pid || WIN) return { replace: true };
        if (!shellHasTerminal(pid)) {
          this.write(id, "\x03");
          for (let i = 0; i < 30 && !shellHasTerminal(pid); i++) await wait(100);
          if (!shellHasTerminal(pid)) return { replace: true };
          await wait(100);                 // let it draw its prompt
        }
      } else {
        await this.firstPrompt(s);
      }
      if (!this.map.has(id)) return { error: "that shell has closed" };
      // Ctrl+U drops anything half typed, so it cannot become part of this.
      s.proc.write((s.ran ? "\x15" : "") + this.goTo(s, dir) + (first ? then(first, "") : "") + typed + "\r");
      s.ran = true;
      s.command = command;
      // A plain sh does not say that it began, and it may be over before anyone
      // looks. Without a prompt yet, prompted() does this.
      if (s.container && (s.prompted || s.inner)) this.began(s);
      return { ok: true };
    } finally { s.starting = false; }
  }

  // The first prompt: output, then a pause. Not worth failing over.
  async firstPrompt(s: Session): Promise<void> {
    const until = Date.now() + 3000;
    const ready = () => s.prompted || (!s.hooked && s.lastData && Date.now() - s.lastData > 150);
    while (Date.now() < until && !ready()) await wait(50);
  }

  // The last command of a reopened tab, typed into its new shell because the
  // user asked. Unlike run() this does not make it a tab that exists to run one
  // thing, and it interrupts nothing: a shell that is busy is left alone.
  async again(id: string, command: string, dir: string): Promise<Done> {
    const s = this.map.get(id);
    if (!s) return { error: "that shell has closed" };
    if (s.server || s.container || WIN) return { error: "that tab cannot do this" };
    // It was read from a file. One line and nothing a terminal acts on, or it
    // could be more than the command that was shown.
    if (typeof command !== "string" || !command.trim() || !isPlain(command)) return { error: "that command cannot be typed" };
    // Checked here and not left to the cd: in `cd gone && a; b`, b still runs.
    try {
      if (!path.isAbsolute(dir) || !isPlain(dir) || !fs.statSync(dir).isDirectory()) throw new Error();
      fs.accessSync(dir, fs.constants.X_OK);
    } catch { return { error: `the folder it ran in is not there any more: ${dir}` }; }
    if (s.starting) return { ok: true };
    s.starting = true;
    try {
      await this.firstPrompt(s);
      if (!this.map.has(id)) return { error: "that shell has closed" };
      if (s.open || !shellHasTerminal(s.pid)) return { error: "something is running in that tab" };
      s.proc.write("\x15" + this.goTo(s, dir) + command + "\r");
      return { ok: true };
    } finally { s.starting = false; }
  }

  // Only when the shell is not already there. In a container the folder is
  // mounted at /work, so the path has to be the one that exists inside.
  goTo(s: Session, dir?: string | null): string {
    if (!dir) return "";
    let to = dir;
    if (s.container && s.sandbox) {
      const rel = path.relative(fs.realpathSync(expandHome(s.sandbox.folder)), dir);
      if (!rel && !s.ran) return "";         // it starts there, but may have left since
      if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("that folder is outside the sandbox");
      to = path.posix.join("/work", rel);
    } else if (this.cwdOf(s.id) === dir) return "";
    return then(`cd ${shellArg(to)}`, "");
  }

  // What closing everything would end.
  running(): { busy: string[]; boxes: number; idle: number } {
    const busy: string[] = [];
    let boxes = 0, idle = 0;
    for (const s of this.map.values()) {
      if (s.container && !s.known) { boxes++; continue; }
      const names = this.inside(s);
      if (names.length) busy.push(...names); else idle++;
    }
    return { busy, boxes, idle };
  }

  // The names of what runs in one, unless that cannot be told. Asked of the
  // system now, where the state a tab shows is a moment behind.
  inside(s: Session): string[] {
    if (s.server) return [`${s.server.name} (SSH)`];
    const kids = s.container ? (s.inner ? childrenOf(s.inner) : []) : childrenOf(s.pid);
    if (s.command && (s.open || kids.length)) return [s.command];
    if (kids.length) return kids;
    return s.open || s.state === "running" ? [s.boxShell ?? shellName(s.shell)] : [];
  }

  // Which of these have something running in them.
  busyIn(ids: string[]): string[] {
    return ids.filter(id => { const s = this.map.get(id); return !!s && (!s.container || !!s.known) && this.inside(s).length > 0; });
  }

  close(id: string): void {
    if (this.lost.delete(id) || this.dead.delete(id)) { this.emit("exit", id, {}); return; }
    const s = this.map.get(id);
    if (!s) return;
    s.closing = true;
    killContainer(s.container);     // the PTY dying is not enough
    try { s.proc.kill(); } catch {}
  }

  // The renderer tells us which tabs are on screen. Seeing a finished tab is what
  // clears its "done" marker, exactly as the mockup behaved.
  setActive(ids: string[]): void {
    for (const s of this.map.values()) {
      const active = ids.includes(s.id);
      if (active && this.seen(s)) this.setState(s, "idle");
      s.active = active;
    }
  }

  // What looking at a tab clears. A failure in a tab that exists to run one
  // thing stays until it is run again: it is that tab's result.
  seen(s: Session): boolean { return s.state === "done" || (s.state === "failed" && !s.ran); }

  setState(s: Session, next: SessionState, code?: number): void {
    if (s.state === next && s.code === code) return;
    s.state = next;
    s.code = code;
    this.emit("state", s.id, next, code);
  }

  // From the shell itself, by way of marks.ts. Once it has spoken, polling the
  // process name would only contradict it.
  began(s: Session): void {
    s.marked = true;
    s.open = true;
    s.quiet = 0;
    s.interrupted = false;
    clearTimeout(s.brief);
    s.brief = setTimeout(() => this.setState(s, "running"), BRIEF_MS);
  }

  ended(s: Session, code: number): void {
    if (!s.open) return;                   // a prompt with no command before it
    s.open = false;
    s.command = null;
    clearTimeout(s.brief);
    // Stopping something is not it failing, whatever it says on the way out.
    if (code !== 0 && code !== 130 && !s.interrupted) {
      return this.setState(s, s.active && !s.ran ? "idle" : "failed", s.active && !s.ran ? undefined : code);
    }
    this.setState(s, s.state === "running" && !s.active ? "done" : "idle");
  }

  // A container's shell is at its prompt, by way of our hook.
  prompted(s: Session, code: number): void {
    if (s.prompted) {
      this.ended(s, code);
      s.interrupted = false;
      return;
    }
    s.prompted = true;                     // the first one, which ends nothing
    if (s.boxShell === "bash") this.nowKnown(s);     // it also says when one starts
    if (s.command) this.began(s);          // typed ahead of the prompt
  }

  nowKnown(s: Session): void {
    if (s.known) return;
    s.known = true;
    this.emit("known", s.id);
  }

  // Finds the shell of a container, which may first have to be downloaded.
  findInner(s: Session): void {
    if (s.looking || !s.container || !s.boxShell || (s.looks ?? 0) >= LOOKS) return;
    s.looking = true;
    const shell = s.boxShell;
    execFile("docker", ["inspect", "-f", "{{.Id}} {{.State.Pid}}", s.container], { timeout: 5000 }, (err, out) => {
      s.looking = false;
      const m = err ? null : /^([0-9a-f]{64}) ([1-9]\d*)$/.exec(out.trim());
      if (!m || !this.map.has(s.id)) return;
      s.looks = (s.looks ?? 0) + 1;
      const pid = shellIn(m[1], Number(m[2]), shell);
      if (!pid) return;
      s.inner = pid;
      this.nowKnown(s);
    });
  }

  // Whether something runs in a container, seen from outside.
  look(s: Session): void {
    if (!s.inner) return this.findInner(s);
    if (!shellHasTerminal(s.inner)) {
      s.quiet = 0;
      s.open = true;
      this.setState(s, "running");
    } else if (s.open) {
      s.quiet = (s.quiet ?? 0) + 1;
      if (s.quiet >= (s.prompted ? QUIET_HOOKED : QUIET)) { s.quiet = 0; this.ended(s, 0); }
    }
  }

  startPolling(): void { if (!this.timer) this.timer = setInterval(() => this.tick(), POLL_MS); }
  stopPolling(): void { clearInterval(this.timer ?? undefined); this.timer = null; }

  tick(): void {
    for (const s of this.map.values()) {
      if (s.server) continue;              // what runs there cannot be seen from here
      // Its cwd is a path in the container, which says nothing useful here.
      if (s.container) { this.look(s); continue; }
      if (!s.marked) {
        let fg = "";
        try { fg = s.proc.process || ""; } catch { /* exited */ }
        // systemd-run is there for a moment, before it becomes the shell.
        const running = fg !== "" && shellName(fg) !== s.idle && shellName(fg) !== "systemd-run";
        if (running) this.setState(s, "running");
        else if (s.state === "running") this.setState(s, s.active ? "idle" : "done");
      }

      this.starving(s);
      const cwd = liveCwd(s.pid);
      if (cwd && cwd !== s.cwd) { s.cwd = cwd; this.emit("cwd", s.id, cwd); }
    }
  }

  starving(s: Session): void {
    if (!this.limits?.now.memory.on) return;
    s.place ??= this.limits.placeOf(s.pid) ?? undefined;
    if (!s.place) return;
    const n = killedIn(s.place);
    if (n > (s.killed ?? 0)) this.emit("starved", s.id);
    s.killed = n;
  }

  killAll(): void {
    for (const s of this.map.values()) {
      s.closing = true;
      killContainer(s.container);
      try { s.proc.kill(); } catch {}
    }
    this.stopPolling();
  }
}
