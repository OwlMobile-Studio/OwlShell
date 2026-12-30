// Agents that work for another: what Claude asks of their tabs, which are the
// window's, and what they answered.
import { OwlTabs } from "../owltabs/index.ts";
import { replyTo } from "../owltabs/reply.ts";
import { fileOf } from "../opencodetalks.ts";
import { agentUnder, programUnder } from "../usage.ts";
import type { LinkAnswer } from "../types/ipc.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";

const WINDOW_MS = 40_000;                  // opening a tab waits for its shell

export function wireLinks({ ipcMain, lock, sessions, send, findGroup, tabsDir }: Context): OwlTabs {
  const asked = new Map<number, (a: LinkAnswer) => void>();
  let next = 0;
  const tabs = new OwlTabs({
    dir: tabsDir,
    allowed: group => { const g = findGroup(group)?.group; return !!g && g.agentTabs === true && !g.sandbox; },
    locked: () => lock.locked,
    back: session => send("links:back", session),
    window: (session, what) => new Promise(resolve => {
      const n = ++next;
      const done = (a: LinkAnswer) => { clearTimeout(timer); asked.delete(n); resolve(a); };
      const timer = setTimeout(() => done({ error: "OwlShell did not answer. Call tabs to see how things are." }), WINDOW_MS);
      asked.set(n, done);
      send("links:ask", n, session, what);
    }),
  });
  ipcMain.on("links:answer", (_e, n, a) => { asked.get(n)?.(a); });
  lock.on("changed", s => { if (!s.locked) tabs.unlocked(); });

  // Only of an agent that runs in one of the tabs here, and only to a message
  // with this tag in it.
  ipcMain.handle("links:reply", attempt(async (session, tag, since) => {
    const s = sessions.get(session);
    if (!s || s.container || s.server) return { reply: null };
    const a = agentUnder(s.pid);
    if (a?.kind === "codex" || a?.kind === "claude") return { reply: await replyTo(a.kind, a.dir, String(tag), Number(since) || 0) };
    const o = programUnder(s.pid, name => name === "opencode"), file = o && fileOf(o.env);
    return { reply: file ? await replyTo("opencode", file, String(tag), Number(since) || 0) : null };
  }));
  return tabs;
}
