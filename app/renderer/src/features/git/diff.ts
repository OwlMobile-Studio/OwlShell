// Turning git's unified diff into something readable: a list of files, each a
// list of hunks, each a list of rows that line up old against new.
//
// git speaks unified diff because that is what applies cleanly, not because
// it is what anyone wants to read. Reviewing someone else's work means
// looking at before and after together, with the line numbers that let you
// find the place in the file.

export interface Line { t: "add" | "del" | "ctx"; text: string }
export interface Side extends Line { n: number }
export interface Row { left: Side | null; right: Side | null }
export interface Hunk { header: string; oldN: number; newN: number; note: string; lines: Line[]; rows: Row[] }
export interface FileDiff {
  path: string;
  old: string | null;
  binary: boolean;
  created?: boolean;
  deleted?: boolean;
  hunks: Hunk[];
  added: number;
  removed: number;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function parseDiff(text: string | null | undefined): FileDiff[] {
  const files: FileDiff[] = [];
  let f: FileDiff | null = null, hunk: Hunk | null = null;

  for (const line of (text || "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      f = { path: m ? m[2] : line.slice(11), old: null, binary: false, hunks: [], added: 0, removed: 0 };
      files.push(f); hunk = null;
      continue;
    }
    if (!f) continue;                       // commit header, before any file

    if (line.startsWith("--- ")) { f.old = line.slice(4); continue; }
    if (line.startsWith("+++ ")) {
      const p = line.slice(4);
      if (p !== "/dev/null") f.path = p.replace(/^b\//, "");
      continue;
    }
    if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) {
      f.binary = true; continue;
    }
    if (line.startsWith("new file")) { f.created = true; continue; }
    if (line.startsWith("deleted file")) { f.deleted = true; continue; }

    const m = line.match(HUNK);
    if (m) {
      hunk = { header: line, oldN: +m[1], newN: +m[3], note: (m[5] || "").trim(), lines: [], rows: [] };
      f.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;                    // index lines, mode lines, rename lines

    // "\ No newline at end of file" belongs to the line before it.
    if (line.startsWith("\\")) continue;
    // A blank line inside a diff is " ", not "": an empty string is the tail
    // of the trailing newline, and counting it added a phantom row per file.
    if (line === "") continue;
    if (line.startsWith("+")) { hunk.lines.push({ t: "add", text: line.slice(1) }); f.added++; }
    else if (line.startsWith("-")) { hunk.lines.push({ t: "del", text: line.slice(1) }); f.removed++; }
    else hunk.lines.push({ t: "ctx", text: line.startsWith(" ") ? line.slice(1) : line });
  }

  for (const file of files) for (const h of file.hunks) h.rows = rowsOf(h);
  return files;
}

// Pairing a run of removals with the run of additions that replaced it is what
// puts a changed line opposite its own earlier self. Where the runs are
// uneven, the shorter side gets blanks, so nothing below it slips out of line.
function rowsOf(hunk: Hunk): Row[] {
  const rows: Row[] = [];
  let oldN = hunk.oldN, newN = hunk.newN;
  let dels: Line[] = [], adds: Line[] = [];

  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      rows.push({
        left: dels[i] ? { n: oldN++, text: dels[i].text, t: "del" } : null,
        right: adds[i] ? { n: newN++, text: adds[i].text, t: "add" } : null,
      });
    }
    dels = []; adds = [];
  };

  for (const l of hunk.lines) {
    if (l.t === "del") { dels.push(l); continue; }
    if (l.t === "add") { adds.push(l); continue; }
    flush();
    rows.push({ left: { n: oldN++, text: l.text, t: "ctx" },
                right: { n: newN++, text: l.text, t: "ctx" } });
  }
  flush();
  return rows;
}

// The same hunk as one column, for when side by side is too narrow.
export interface UnifiedRow extends Line { n: number | null; m: number | null }
export function unifiedRows(hunk: Hunk): UnifiedRow[] {
  const rows: UnifiedRow[] = [];
  let oldN = hunk.oldN, newN = hunk.newN;
  for (const l of hunk.lines) {
    if (l.t === "add") rows.push({ t: "add", n: null, m: newN++, text: l.text });
    else if (l.t === "del") rows.push({ t: "del", n: oldN++, m: null, text: l.text });
    else rows.push({ t: "ctx", n: oldN++, m: newN++, text: l.text });
  }
  return rows;
}
