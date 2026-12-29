// The control messages between two paired devices, as JSON inside the frames of
// protocol.ts. The other device may run an older or a newer OwlShell: nothing
// here may be renamed or removed, and what is added has to be optional. A type
// does not check what arrives, which is anything at all until code has looked.
import type { TabSandbox } from "./settings.ts";
import type { Preview, SessionState, Stat } from "./ipc.ts";

export interface HostedSession {
  sid: number;
  name?: string;
  cwd?: string;
  state?: SessionState;
  seq?: number;                     // bytes it has printed so far
}

// From the one that drives a shell to the one that has it. `id` matches an
// answer to its question.
export type ToHost =
  | { t: "list" }
  | { t: "open"; cols: number; rows: number; cwd?: string; name?: string }
  | { t: "attach"; sid: number; since?: number }
  | { t: "resize"; sid: number; cols: number; rows: number }
  | { t: "signal"; sid: number; sig: "SIGINT" }
  | { t: "ack"; sid: number; seq: number }
  | { t: "close"; sid: number }
  | { t: "stat"; id: number; sid: number; path: string }
  | { t: "preview"; id: number; sid: number; path: string; width?: number }
  | { t: "put"; id: number; sid: number; ext: string; part: number; last: boolean; data: string };

export type Opened = { t: "opened"; sid: number; cwd: string; state: SessionState; sandbox: TabSandbox | null };
export type Statted = { t: "statted"; id: number; sid: number; path: string } & Stat;
export type Previewed = { t: "previewed"; id: number; sid: number; path: string } &
  ((Preview & { error?: undefined }) | { error: string });
export type PutDone = { t: "put-done"; id: number } &
  ({ path: string; bytes: number; error?: undefined } | { error: string });

// And back.
export type ToClient =
  | { t: "sessions"; sessions: HostedSession[] }
  | Opened
  | { t: "attached"; sid: number; seq: number; replayed: number; truncated: boolean }
  | { t: "state"; sid: number; state: SessionState }
  | { t: "closed"; sid: number }
  | Statted
  | Previewed
  | PutDone
  | { t: "error"; why: string; sid?: number };

// One stream carries both roles, and either end may ask if the other is there.
export type Control = ToHost | ToClient | { t: "ping" } | { t: "pong" };
