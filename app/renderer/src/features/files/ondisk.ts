// Which way a file is read and written. There are four: a server over SFTP, a
// remote session, a local session, or the group explorer, which has no session
// and resolves against the group's folder instead.
//
// Kept out of the view that shows the file, so that a test can hold it to the
// machine the file came from: with two machines in one tab, asking the wrong
// one would save over a file of the same name over there.
import { isLocalTab } from "../../shared/util.ts";
import { serverOf } from "./filetabs.ts";
import type { Or, Preview, Refused } from "../../../../types/ipc.ts";
import type { FileSource } from "../../../../types/state.ts";

// A look at `path`, from the place `source` came from. It is the source's own
// path, or that of something beside it. With a `width` a picture is made that
// small, and without one it comes as it is where it can, to be zoomed. Another
// device always makes it small, to fit the relay, and a server never can.
export async function previewFrom(source: FileSource, path: string, width?: number): Promise<Or<Preview> | Refused> {
  const { tab } = source, group = source.explorer?.group, server = serverOf(source);
  if (server) return window.owl.sftp.preview(server.id, path);
  if (group) return window.owl.files.previewIn(group, path, width);
  if (tab.device !== undefined) return window.owl.remote.preview(tab.device, tab.sid, path, 1200);
  return isLocalTab(tab) ? window.owl.files.preview(tab.sessionId, path, width)
    : { error: "Could not open that file." };   // an explorer names its group, so not seen
}

// Where the text is read from in full and saved to: the same places a preview
// comes from, but for another machine's.
export function onDisk(source: FileSource) {
  const { path } = source, server = serverOf(source)?.id, group = source.explorer?.group;
  if (server) return { read: () => window.owl.sftp.read(server, path),
                       save: (text: string, stamp: number | null) => window.owl.sftp.save(server, path, text, stamp) };
  if (group) return { read: () => window.owl.files.readIn(group, path),
                      save: (text: string, stamp: number | null) => window.owl.files.saveIn(group, path, text, stamp) };
  const id = isLocalTab(source.tab) ? source.tab.sessionId : "";
  return { read: () => window.owl.files.read(id, path),
           save: (text: string, stamp: number | null) => window.owl.files.save(id, path, text, stamp) };
}
