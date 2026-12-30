// What Claude in one tab may do with the agents in others. Its tools end here,
// and this decides each time: from the settings as they are now, and never from
// what the agent says it may. The tabs are the window's, so what is allowed is
// passed on to it. See docs/agent-tabs.md.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { messageOf } from "../errors.ts";
import { LocalSocket } from "../localsocket.ts";
import { isPlain } from "../run/index.ts";
import type { AgentKind } from "../types/settings.ts";
import type { LinkAnswer, LinkAsk } from "../types/ipc.ts";

export const MAX_MESSAGE = 40_000;
const SERVER = path.join(import.meta.dirname, "server.ts");
const ENV = ["OWL_TABS_SOCK", "OWL_TABS_TOKEN"];

interface Job { group: string; session: string; refused?: boolean }
interface Parts {
  allowed: (group: string) => boolean;                                // the group's own setting, as it is now
  locked: () => boolean;
  window: (session: string, what: LinkAsk) => Promise<LinkAnswer>;
  back: (session: string) => void;                                    // it was refused while locked, and is not any more
  dir: string;
}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export class OwlTabs {
  p: Parts;
  jobs = new Map<string, Job>();     // by token
  socket = new LocalSocket(m => this.answer(m), MAX_MESSAGE * 8);
  constructor(p: Parts) { this.p = p; }

  // For one shell in which Claude is to be started: what goes in its environment.
  // `started` says which session that became, and `end` is for when it is over.
  begin(group: string): { env: Record<string, string>; started: (session: string) => void; end: () => void } {
    const token = randomBytes(24).toString("hex"), job: Job = { group, session: "" };
    const env = { OWL_TABS_SOCK: this.socket.listen(), OWL_TABS_TOKEN: token };
    // The same for every tab. Claude fills in the names in braces itself, so
    // neither the socket nor the token is in the file.
    fs.mkdirSync(this.p.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.#config(), JSON.stringify({ mcpServers: { "owl-tabs": {
      command: process.execPath, args: [SERVER],
      env: { ...Object.fromEntries(ENV.map(k => [k, `\${${k}}`])), ELECTRON_RUN_AS_NODE: "1" } } } }, null, 2));
    this.jobs.set(token, job);
    return { env, started: s => { job.session = s; }, end: () => { this.jobs.delete(token); } };
  }
  #config() { return path.join(this.p.dir, "owl-tabs.json"); }

  // What is typed to start it: its tools go after the command, so an alias works
  // and none of Claude's own settings change. A line that is more than one
  // command is left as it is, as they would end up with the last.
  line(session: string, command: string): string {
    if (![...this.jobs.values()].some(j => j.session === session) || !isPlain(command) || /[;|&<>#`]/.test(command)) return command;
    return `${command.trim()} --mcp-config ${q(this.#config())} --allowedTools mcp__owl-tabs`;
  }

  async answer(asked: unknown): Promise<LinkAnswer> {
    const job = isObject(asked) ? this.jobs.get(text(asked.token)) : undefined;
    if (!isObject(asked) || !job?.session) return { error: "This tab is closed." };
    if (!this.p.allowed(job.group)) return { error: "Using other agents is not allowed in this group. The person can allow it in the group's settings." };
    if (this.p.locked()) {
      job.refused = true;
      return { error: "OwlShell is locked, so nothing was passed on. End your turn: you get a message when the person is back." };
    }
    const what = this.#read(asked.tool, isObject(asked.args) ? asked.args : {});
    if ("error" in what) return what;
    try { return await this.p.window(job.session, what); } catch (err) { return { error: messageOf(err) }; }
  }
  #read(tool: unknown, args: Record<string, unknown>): LinkAsk | { error: string } {
    const tab = text(args.tab).trim();
    switch (tool) {
      case "tabs": return { what: "tabs" };
      case "open": return { what: "open", agent: text(args.agent).trim() };
      case "read": return { what: "read", tab };
      case "send": {
        const message = text(args.message).trim();
        if (!message) return { error: "There is no message to send." };
        if (message.length > MAX_MESSAGE) return { error: "That is too long. Put it in a file, and send where that is." };
        return { what: "send", tab, message };
      }
      default: return { error: "There is no such tool." };
    }
  }

  unlocked(): void {
    for (const j of this.jobs.values()) if (j.refused) { j.refused = false; this.p.back(j.session); }
  }
  stop(): void { this.jobs.clear(); this.socket.stop(); }
}

// Only Claude can be given the tools so far, and only on Linux can the reply of
// an agent be found.
export const canBegin = (kind: AgentKind | undefined): boolean => kind === "claude" && process.platform === "linux";
