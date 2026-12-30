// What a project can run.
import * as files from "../files.ts";
import * as run from "../run/index.ts";
import { resuming, talkUnder } from "../talks.ts";
import { attempt } from "./context.ts";
import type { Context } from "./context.ts";
import type { OwlTabs } from "../owltabs/index.ts";

export function wireRun({ ipcMain, sessions, findGroup }: Context, tabs: OwlTabs): void {
  // Scanning only reads files; nothing here starts anything. Where to look
  // follows the shell, except that a sandboxed group is only ever looked at
  // inside its own folder. A sandboxed tab dragged into an ordinary group
  // does not lead there either: that folder's commands would then be offered
  // to run on this computer.
  ipcMain.handle("run:list", attempt((group, from) => {
    const found = findGroup(group);
    if (!found) throw new Error("no such group");
    const box = !!found.group.sandbox;
    let cwd = found.root;
    const s = from?.session ? sessions.get(from.session) : null;
    if (from?.rel) cwd = files.resolveUnder(found.root, from.rel).abs;
    else if (s && !s.container && !s.server && !box) cwd = sessions.cwdOf(s.id) ?? cwd;
    return run.list(cwd, box ? found.root : null);
  }));

  ipcMain.handle("run:start", attempt((id, command, dir, first) => sessions.run(id, command, dir, first, tabs.line(id, command))));
  ipcMain.handle("run:again", attempt((id, command, dir) => sessions.again(id, command, dir)));

  // Looked at again on the click: the agent may have deleted it since.
  ipcMain.handle("run:canResume", attempt((command, talk) => ({ can: !!resuming(command, talk) })));
  ipcMain.handle("run:resume", attempt((id, command, talk) => {
    const r = resuming(command, talk);
    if (!r) throw new Error("That conversation is not there any more. Start new begins another.");
    return sessions.run(id, r.line, r.dir, null, tabs.line(id, r.line));
  }));
  // Not in a container or on a server, whose processes are not seen from here.
  ipcMain.handle("run:talk", attempt((id, was, others, said) => {
    const s = sessions.get(id);
    return { talk: s && !s.container && !s.server ? talkUnder(s.pid, was, others, said) : null };
  }));
}
