// What a worktree holds that your own folder does not, in words.
//
// The list of worktrees and the bar on an agent's tab both say this. Two
// wordings would read as two different answers to the same question, so there
// is one, here.
import type { WorktreeState } from "../../../../types/ipc.ts";

export const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

export function saysOf(s: WorktreeState): string {
  const parts = [
    s.busy?.length ? `${s.busy.join(", ")} is running` : "",
    s.missing ? "Its folder is gone" : "",
    s.fileCount ? `${many(s.fileCount, "file")} not committed` : "",
    s.commitCount ? (s.same ? `In ${s.into} already` : `${many(s.commitCount, "commit")} not in ${s.into}`) : "",
    s.loose ? `${many(s.loose, "commit")} on no branch` : "",
  ].filter(Boolean);
  return parts.join(", ") || `Nothing that ${s.into} does not have`;
}
