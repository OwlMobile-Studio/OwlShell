// SQL that somebody typed: where one statement ends, and whether it would take
// something away. For the window and the process of a connection, so nothing of
// Node's belongs here. It never changes what is run.
import type { SqlEngine } from "../types/settings.ts";

interface Piece { text: string; from: number; bare: string }

// Walks over it once. `bare` is the same without comments and with what is in
// quotes left out, so that a word in a text is not taken for a command.
function walk(sql: string, engine: SqlEngine): Piece[] {
  const my = engine === "mariadb", out: Piece[] = [];
  let i = 0, from = 0, bare = "";
  const end = (to: number) => {
    const text = sql.slice(from, to);
    if (bare.trim()) out.push({ text: text.trim(), from: from + (text.length - text.trimStart().length), bare: bare.replace(/\s+/g, " ").trim() });
    from = to + 1; bare = "";
  };
  const past = (mark: string, start: number) => { const at = sql.indexOf(mark, start); return at < 0 ? sql.length : at + mark.length; };
  while (i < sql.length) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if ((two === "--" && (!my || /^(\s|$)/.test(sql.slice(i + 2, i + 3)))) || (my && c === "#")) { i = past("\n", i); bare += " "; continue; }
    if (two === "/*") {
      // MySQL runs what is in one of these, so it counts.
      const run = my && /^\/\*M?!\d*/.exec(sql.slice(i, i + 12))?.[0];
      if (run) { i += run.length; bare += " "; continue; }
      let deep = 1;
      i += 2;
      while (i < sql.length && deep) {
        if (sql.startsWith("*/", i)) { deep--; i += 2; }
        else if (!my && sql.startsWith("/*", i)) { deep++; i += 2; }
        else i++;
      }
      bare += " ";
      continue;
    }
    if (c === "'" || c === '"' || (my && c === "`")) {
      const slash = my ? c !== "`" : c === "'" && /(^|[^\w$])e$/i.test(sql.slice(Math.max(0, i - 2), i));
      i++;
      while (i < sql.length) {
        if (slash && sql[i] === "\\") i += 2;
        else if (sql[i] === c && sql[i + 1] === c) i += 2;
        else if (sql[i] === c) { i++; break; }
        else i++;
      }
      bare += c === "'" ? "''" : '""';
      continue;
    }
    if (!my && c === "$" && !/[\w$]/.test(sql[i - 1] || "")) {
      const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 70))?.[0];
      if (tag) { i = past(tag, i + tag.length); bare += "''"; continue; }
    }
    // The body of a routine has ends of its own in it. What is after one that
    // begins like this is taken for all of a piece.
    if (c === ";" && !(my ? /^\s*create\b.*\b(procedure|function|trigger|event)\b/is : /^\s*create\b.*\b(procedure|function)\b.*\bbegin\s+atomic\b(?!.*\bend\s*$)/is).test(bare)) { end(i); i++; continue; }
    bare += c;
    i++;
  }
  end(sql.length);
  return out;
}

export const split = (sql: string, engine: SqlEngine): string[] => walk(sql, engine).map(p => p.text);
// The word a statement begins with, whatever was written before it.
export const wordOf = (sql: string, engine: SqlEngine): string => /^\W*(\w+)/.exec(walk(sql, engine)[0]?.bare || "")?.[1].toUpperCase() || "";

// "all" for a change to every row, "gone" for what cannot be brought back.
export type Danger = "all" | "gone";
export function danger(sql: string, engine: SqlEngine): { what: Danger; text: string } | null {
  for (const { text, bare } of walk(sql, engine)) {
    if (/^(drop|truncate)\b/i.test(bare) || /^alter\b.*\bdrop\b/i.test(bare)) return { what: "gone", text };
    if ((/^(update|delete)\b/i.test(bare) || /^with\b.*\b(delete\s+from|update)\b/i.test(bare)) && !/\bwhere\b/i.test(bare)) return { what: "all", text };
  }
  return null;
}

// Whether it can have changed which tables there are, or what they have.
export const shapes = (sql: string, engine: SqlEngine): boolean => walk(sql, engine).some(p => /^(create|alter|drop|rename)\b/i.test(p.bare));

// Why this may not be run for an agent, or null. What keeps it from writing is
// the transaction it runs in; this is for what such a transaction lets through.
const READS = /^(select|with|show|explain|describe|desc|values|table)\b/i;
export function notReading(sql: string, engine: SqlEngine): string | null {
  const all = walk(sql, engine);
  if (all.length !== 1) return all.length ? "Only one statement at a time." : "There is nothing to run.";
  if (!READS.test(all[0].bare)) return "Only a query that reads: SELECT, WITH, SHOW or EXPLAIN.";
  if (/\binto\s+(outfile|dumpfile)\b/i.test(all[0].bare)) return "That would write a file on the server.";
  return null;
}
