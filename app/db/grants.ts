// What SHOW GRANTS says on MariaDB and MySQL, and what comes of it: which rights
// somebody has on what, and through whom. Nothing here asks a server.
import type { DbWho, RightFrom, RightsOn } from "../types/db.ts";
import { whoName } from "./rules.ts";

type Word = { v: string; q: boolean };         // `q`: it was quoted, so it is a name
function wordsOf(line: string): Word[] {
  const out: Word[] = [];
  for (const m of line.matchAll(/`((?:[^`]|``)*)`|"((?:[^"]|"")*)"|'((?:[^'\\]|''|\\.)*)'|([\w$.-]*[\w$])|(\S)/gs)) {
    const name = m[1]?.replaceAll("``", "`") ?? m[2]?.replaceAll('""', '"') ?? m[3]?.replace(/\\(.)|''/gs, (_, c?: string) => c ?? "'");
    out.push(name !== undefined ? { v: name, q: true } : { v: m[4] ?? m[5], q: false });
  }
  return out;
}
export interface Grant {
  to: DbWho;
  roles?: DbWho[];                   // these, or rights on something
  rights?: { right: string; columns?: string[] }[];
  on?: { kind: "server" | "database" | "table" | "routine"; schema: string; name: string; what?: string };
  takes?: true;                      // REVOKE: a database that rights on all of them leave out. MySQL only
  more: boolean;                     // may be given on
}
// Null for what is not about rights. A password in the line, which MariaDB puts there, is left in it.
export function readGrant(line: string): Grant | { default: string } | null | "unknown" {
  const w = wordsOf(line), is = (n: number, ...v: string[]) => !!w[n] && !w[n].q && v.includes(w[n].v.toUpperCase());
  if (is(0, "SET") && is(1, "DEFAULT") && w[3]) return { default: w[3].v };
  if (!is(0, "GRANT", "REVOKE")) return "unknown";
  if (is(1, "PROXY")) return null;
  let n = 1;
  const who = (): DbWho => {
    const name = w[n++]?.v ?? "";
    if (!w[n] || w[n].q || w[n].v !== "@") return { name };
    n += 2;
    return { name, host: w[n - 1]?.v ?? "" };
  };
  const takes = is(0, "REVOKE"), end = w.findIndex((_, i) => i > 0 && is(i, takes ? "FROM" : "TO")), at = w.findIndex((_, i) => i > 0 && is(i, "ON"));
  if (end < 0) return "unknown";
  const tail = () => { n = end + 1; const to = who(); return { to, more: w.slice(n).some((x, i) => !x.q && /^(GRANT|ADMIN)$/i.test(x.v) && is(n + i + 1, "OPTION")), ...(takes ? { takes: true as const } : {}) }; };
  if (at < 0 || at > end) {
    const roles: DbWho[] = [];
    while (n < end) { roles.push(who()); if (n < end && w[n].v !== ",") return "unknown"; n++; }
    return takes ? "unknown" : { roles, ...tail() };
  }
  const rights: { right: string; columns?: string[] }[] = [];
  while (n < at) {
    const name: string[] = [];
    while (n < at && !is(n, ",", "(")) name.push(w[n++].v.toUpperCase());
    const right: (typeof rights)[number] = { right: name.join(" ") };
    if (n < at && is(n, "(")) { right.columns = []; for (n++; n < at && !is(n, ")"); n++) if (!is(n, ",")) right.columns.push(w[n].v); n++; }
    if (right.right && right.right !== "USAGE") rights.push(right);
    n++;
  }
  n = at + 1;
  const what: string[] = [];
  while (n < end && is(n, "TABLE", "PROCEDURE", "FUNCTION", "PACKAGE", "BODY", "LIBRARY")) what.push(w[n++].v.toLowerCase());
  const [a, dot, b] = [w[n], w[n + 1], w[n + 2]];
  if (!a || !dot || dot.q || dot.v !== "." || !b || n + 3 !== end) return "unknown";
  const every = (x: Word) => !x.q && x.v === "*", routine = what.length > 0 && what[0] !== "table";
  const on: Grant["on"] = every(a) ? { kind: "server", schema: "", name: "" } : every(b) ? { kind: "database", schema: "", name: a.v } : { kind: routine ? "routine" : "table", schema: a.v, name: b.v, ...(routine ? { what: what.join(" ") } : {}) };
  return { rights, on, ...tail() };
}

// ---- who gets what ---------------------------------------------------------
// `later`: a role that is only on after SET ROLE.
export interface Source { by: RightFrom["by"]; name?: string; later?: true; grants: Grant[] }
export interface World { fold: boolean; wild: boolean }       // names of tables in any case; % and _ in a database's name mean any
const same = (w: World, a: string, b: string) => (w.fold ? a.toLowerCase() === b.toLowerCase() : a === b);
const plainName = (p: string) => p.replace(/\\([\\_%])/g, "$1");
const firstWild = (p: string) => { const m = /^(?:[^\\_%]|\\.|\\$)*/s.exec(p)![0].length; return m === p.length ? Infinity : m; };
export function fits(pattern: string, name: string, w: World): boolean {
  if (!w.wild) return same(w, pattern, name) || same(w, plainName(pattern), name);
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\" && i + 1 < pattern.length) re += pattern[++i].replace(/[^\w]/g, "\\$&");
    else re += c === "%" ? ".*" : c === "_" ? "." : c.replace(/[^\w\u0080-\uffff]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, `s${w.fold ? "i" : ""}`).test(name);
}
export interface Thing { kind: RightsOn["kind"]; schema: string; name: string }
// What a database's rights were given for, by the one pattern that counts.
export function patternFor(grants: Grant[], database: string, w: World): { name: string; other: boolean } {
  const [g] = forDatabase(grants, database, w);
  // Without a \ in front, a _ would let them into others as well.
  return g ? { name: g.on!.name, other: !same(w, plainName(g.on!.name), database) } : { name: w.wild ? database.replace(/[\\_%]/g, "\\$&") : database, other: false };
}
// Of all the patterns that fit a database, the server only goes by the closest one.
function forDatabase(grants: Grant[], database: string, w: World): Grant[] {
  const all = grants.filter(g => g.on?.kind === "database" && !g.takes && fits(g.on.name, database, w));
  if (!all.length) return [];
  const best = all.reduce((a, b) => (firstWild(b.on!.name) > firstWild(a.on!.name) ? b : a)).on!.name;
  return all.filter(g => g.on!.name === best);
}
export function rightsOn(t: Thing, sources: Source[], every: string[], w: World): RightsOn {
  const from: Record<string, RightFrom[]> = {}, database = t.kind === "database" ? t.name : t.schema;
  for (const s of sources) {
    const taken = new Set(t.kind === "server" ? [] : s.grants.filter(g => g.takes && g.on?.kind === "database" && same(w, plainName(g.on.name), database)).flatMap(g => g.rights!.map(r => r.right)));
    const add = (g: Grant, over?: string) => {
      for (const r of g.rights || []) for (const right of /^ALL( PRIVILEGES)?$/.test(r.right) && t.kind !== "server" ? every : [r.right]) {
        if (t.kind !== "server" && (!every.includes(right) || (g.on!.kind === "server" && taken.has(right)))) continue;
        (from[right] ||= []).push({ by: s.by, ...(s.name ? { name: s.name } : {}), ...(over ? { over } : {}), ...(s.later ? { later: true } : {}), ...(r.columns ? { columns: r.columns } : {}), ...(g.more ? { more: true } : {}) });
      }
    };
    for (const g of s.grants) if (g.on?.kind === "table" && t.kind !== "server" && t.kind !== "database" && same(w, g.on.schema, t.schema) && same(w, g.on.name, t.name)) add(g);
    if (t.kind !== "server") for (const g of forDatabase(s.grants, database, w)) add(g, t.kind === "database" ? undefined : `all of ${database}`);
    for (const g of s.grants) if (g.on?.kind === "server" && !g.takes) add(g, t.kind === "server" ? undefined : "all databases");
  }
  const can = Object.keys(from).filter(r => from[r].some(f => !f.later && !f.columns));
  return { ...t, can: t.kind === "server" ? can : every.filter(r => can.includes(r)), from };
}
// All that `start` gets rights from. `on` says which of its own roles are on when it
// connects. What a role has through another one is on whenever the first is.
export function sourcesOf(start: DbWho, grants: Map<string, Grant[]>, on: (role: DbWho) => boolean, everyone: Grant[]): Source[] {
  const id = whoName(start), out: Source[] = [{ by: "own", grants: grants.get(id) || [] }], seen = new Set([id]);
  const rolesOf = (n: string) => (grants.get(n) || []).flatMap(g => g.roles || []);
  const walk = (roles: DbWho[], later: boolean) => {
    for (const r of roles) {
      const name = whoName(r);
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ by: "role", name, ...(later ? { later: true as const } : {}), grants: grants.get(name) || [] });
      walk(rolesOf(name), later);
    }
  };
  walk(rolesOf(id).filter(on), false);
  walk(rolesOf(id), true);
  if (everyone.length) out.push({ by: "everyone", grants: everyone });
  return out;
}
