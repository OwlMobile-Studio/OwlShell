// How much of this computer the local tabs may use, all of them together: a
// group of the kernel's (a cgroup) that every new shell is started in, by way
// of systemd. What the shell starts is in it too. Linux only, and without root.
// OwlShell itself stays outside, so that it still answers. See docs/limits.md.
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { messageOf } from "./errors.ts";
import type { Limit, LimitsRoom, ResourceLimits } from "./types/settings.ts";

const TIMEOUT_MS = 3000;
const CGROUPS = "/sys/fs/cgroup";

export const DEFAULT_LIMITS: ResourceLimits = {
  cpu: { on: true, at: 90 },             // only slows things down
  memory: { on: false, at: 75 },         // these two can end or stop work, so they are yours to turn on
  processes: { on: false, at: 4000 },
};
// Low enough to be of use, and not so low that no shell could start.
const RANGE: Record<keyof ResourceLimits, [number, number]> = { cpu: [20, 100], memory: [20, 95], processes: [200, 100000] };

// From the settings file or the window: anything at all.
export function readLimits(raw: unknown): ResourceLimits {
  const all = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const one = (key: keyof ResourceLimits): Limit => {
    const usual = DEFAULT_LIMITS[key], [min, max] = RANGE[key];
    const got = (all[key] && typeof all[key] === "object" ? all[key] : {}) as Record<string, unknown>;
    return {
      on: typeof got.on === "boolean" ? got.on : usual.on,
      at: typeof got.at === "number" && Number.isFinite(got.at) ? Math.round(Math.min(max, Math.max(min, got.at))) : usual.at,
    };
  };
  return { cpu: one("cpu"), memory: one("memory"), processes: one("processes") };
}

// As systemd takes them. One that is off is said too, or the last one would stay.
// No swap: a group that is over its memory would otherwise fill the swap first,
// which slows down everything else, and only then be stopped.
export function properties(l: ResourceLimits, room: LimitsRoom): string[] {
  return [
    `CPUQuota=${l.cpu.on ? `${l.cpu.at * room.cpus}%` : ""}`,
    `MemoryMax=${l.memory.on ? Math.floor(room.memory * l.memory.at / 100) : "infinity"}`,
    `MemorySwapMax=${l.memory.on ? 0 : "infinity"}`,
    `TasksMax=${l.processes.on ? l.processes.at : "infinity"}`,
  ];
}

const cgroupOf = (text: string): string | null => /^0::(\/.*)$/m.exec(text)?.[1] ?? null;

export class Limits {
  // `slice` has no "-" in it: to systemd that is a group within a group.
  slice: string;
  now: ResourceLimits;
  room: LimitsRoom;
  private works: boolean | null = null;
  private extra: string[] = [];

  constructor({ slice, limits, room }: { slice: string; limits: unknown; room?: LimitsRoom }) {
    this.slice = `${slice}.slice`;
    this.now = readLimits(limits);
    this.room = room ?? { cpus: os.availableParallelism(), memory: os.totalmem() };
  }

  private scope(extra: string[]): string[] {
    return ["--user", "--scope", "--quiet", "--collect", `--slice=${this.slice}`, ...extra, "--"];
  }

  // Tried once, for real: whether systemd is there, is new enough, and lets this
  // user limit all three. Waited for, since the first tab needs the answer.
  available(): boolean {
    if (this.works !== null) return this.works;
    this.works = false;
    if (process.platform !== "linux") return false;
    // Since version 253 systemd ends all of a tab when one program in it ran
    // out of memory, unless told not to. Before that it cannot be told.
    for (const extra of [["-p", "OOMPolicy=continue"], []]) {
      try {
        const said = execFileSync("systemd-run", [...this.scope(extra), "cat", "/proc/self/cgroup"],
          { encoding: "utf8", timeout: TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] });
        const at = cgroupOf(said);
        if (!at?.includes(`/${this.slice}/`)) continue;
        const above = at.slice(0, at.indexOf(`/${this.slice}/`));
        const can = fs.readFileSync(path.join(CGROUPS, above, "cgroup.controllers"), "utf8").trim().split(/\s+/);
        if (!["cpu", "memory", "pids"].every(c => can.includes(c))) return false;
        execFileSync("systemctl", this.setting(), { timeout: TIMEOUT_MS, stdio: "ignore" });
        this.extra = extra;
        return (this.works = true);
      } catch { /* not this way */ }
    }
    return false;
  }

  // Until you log out. It is set again each time OwlShell starts.
  private setting(): string[] {
    return ["--user", "set-property", "--runtime", this.slice, ...properties(this.now, this.room)];
  }

  // For the tabs that are open as well, if they were started in the group.
  set(limits: unknown): Promise<void> {
    this.now = readLimits(limits);
    if (!this.available()) return Promise.resolve();
    return new Promise(done => {
      execFile("systemctl", this.setting(), { timeout: TIMEOUT_MS }, err => {
        if (err) console.error("could not set the resource limits:", messageOf(err));
        done();
      });
    });
  }

  // What to start so that `file` runs in the group. systemd-run becomes that
  // program, so it has the process id, the folder and the terminal it would have had.
  wrap(file: string, args: string[]): { file: string; args: string[] } {
    const any = this.now.cpu.on || this.now.memory.on || this.now.processes.on;
    if (!any || !this.available()) return { file, args };
    return { file: "systemd-run", args: [...this.scope(this.extra), file, ...args] };
  }

  // Where the kernel keeps count for one tab, or null if it is not in the group.
  placeOf(pid: number): string | null {
    try {
      const at = cgroupOf(fs.readFileSync(`/proc/${pid}/cgroup`, "utf8"));
      return at?.includes(`/${this.slice}/`) ? path.join(CGROUPS, at) : null;
    } catch { return null; }
  }
}

// How many programs were ended there for want of memory.
export function killedIn(place: string): number {
  try { return Number(/^oom_kill (\d+)$/m.exec(fs.readFileSync(path.join(place, "memory.events"), "utf8"))?.[1] ?? 0); }
  catch { return 0; }
}
