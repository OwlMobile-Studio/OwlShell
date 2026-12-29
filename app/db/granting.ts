// Giving and taking rights. As with rows (save.ts), what is shown is made once
// and kept, and that is what runs, on a connection to itself. Then the server is
// asked again: some of this it passes over without a word.
import type { DbWho, RightChange, RoleView, RoleWish, ShapeAnswer, ShapePlan } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import type { Link } from "./link.ts";
import { inWords } from "./plain.ts";
import { fromServer } from "./save.ts";
import { isDirect, rightPlace, whoName } from "./rules.ts";
import { mariadb, postgres } from "./sql.ts";

const listed = (all: string[]) => (all.length > 5 ? `${all.slice(0, 5).join(", ")} and ${all.length - 5} more` : all.join(", "));
const named = (w: DbWho) => `${mariadb.quote(w.name)}${w.host ? `@${mariadb.quote(w.host)}` : ""}`;
const said = (c: RightChange) => `${c.right} on ${rightPlace(c)}`;
const isNew = (c: { kind: RightChange["kind"] }) => c.kind === "newtable" || c.kind === "newsequence";
const thing = (v: RoleView, c: RightChange) => v.on.find(o => o.kind === c.kind && o.schema === c.schema && o.name === c.name);
// Whether a role is one of those that it was given itself.
const has = (v: RoleView, w: DbWho) => v.groups.some(g => whoName(g) === whoName(w));

// What there is still to do of a wish, and why it cannot be done. Names and
// rights are only ever those that the server has.
export function left(v: RoleView, wish: RoleWish): { rights: RightChange[]; groups: RoleWish["groups"]; no?: string } {
  const rights: RightChange[] = [];
  for (const c of wish.rights) {
    const o = thing(v, c);
    if (!o || o.kind === "server") return { rights: [], groups: [], no: isNew(c) ? `Rules for ${rightPlace(c)} cannot be made any more.` : `There is no ${c.kind} called ${c.name} any more.` };
    if (!v.rights[o.kind]?.includes(c.right)) return { rights: [], groups: [], no: `There is no right called ${c.right} on a ${c.kind}.` };
    if (o.from[c.right]?.some(f => f.by === "owner")) return { rights: [], groups: [], no: isNew(c) ? `${whoName(v.role)} owns what they make themselves, so those rights are not changed here.` : `${whoName(v.role)} owns ${o.name}, so its rights are not changed here.` };
    if (isDirect(o, c.right) !== c.give) rights.push(c);
  }
  return { rights, groups: wish.groups.filter(g => has(v, g) !== g.give) };
}

export function grantSql(product: SqlProduct, v: RoleView, wish: RoleWish): Omit<ShapePlan, "id"> {
  const { rights, groups, no } = left(v, wish), pg = product === "PostgreSQL", me = pg ? postgres.quote(v.role.name) : named(v.role), give: string[] = [], take: string[] = [], notes: string[] = [];
  if (no) return { sql: [], notes, no };
  if (groups.some(g => whoName(g) === whoName(v.role))) return { sql: [], notes, no: "Nobody can be in a group of their own." };

  // ---- whose rights they get
  for (const g of groups) (g.give ? give : take).push(`${g.give ? "GRANT" : "REVOKE"} ${pg ? postgres.quote(g.name) : named(g)} ${g.give ? "TO" : "FROM"} ${me}`);
  const added = groups.filter(g => g.give), gone = new Set(groups.filter(g => !g.give).map(whoName)), on = v.groups.filter(g => g.on && !gone.has(whoName(g)));
  if (v.starts === "one") {                        // MariaDB: one is on when they connect, and it does not go by itself
    if (v.groups.some(g => g.on && gone.has(whoName(g)))) take.unshift(`SET DEFAULT ROLE NONE FOR ${me}`);
    if (added.length && !on.length) {
      // Taken off first, or that would undo it.
      give.push(...take.splice(0, take[0]?.startsWith("SET DEFAULT") ? 1 : 0), `SET DEFAULT ROLE ${named(added[0])} FOR ${me}`);
      if (added.length > 1) notes.push(`MariaDB has one role on at a time. ${whoName(added[0])} is on when they connect, and the others only after SET ROLE.`);
    } else if (added.length) notes.push(`MariaDB has one role on at a time. ${whoName(on[0])} stays the one that is on when they connect, so ${listed(added.map(whoName))} only counts after SET ROLE.`);
  } else if (v.starts === "list" && added.length) give.push(`SET DEFAULT ROLE ${[...on, ...added].map(named).join(", ")} TO ${me}`);
  else if (v.starts === "unknown" && added.length) notes.push(`${listed(added.map(whoName))} may only count after SET ROLE. Which roles are on from the start may not be read.`);

  // ---- what they may do. On PostgreSQL, things that change alike share a statement
  const same = new Map<string, { give: boolean; on: string[]; kind: string; rights: string[]; maker?: string }>(), order = [...new Set(rights.map(c => JSON.stringify([c.kind, c.schema, c.name, c.give])))];
  for (const k of order) {
    const [kind, schema, name, giving] = JSON.parse(k) as [RightChange["kind"], string, string, boolean], list = rights.filter(c => c.kind === kind && c.schema === schema && c.name === name && c.give === giving).map(c => c.right);
    if (!pg && kind === "database") {
      // Only the closest pattern counts, so another one would put an end to what this one gives.
      if (v.pattern && v.pattern.other) return { sql: [], notes, no: `What ${whoName(v.role)} may do in ${name} was given for all databases that fit ${v.pattern.name}. Rights on ${name} alone would replace those, so they are not changed here.` };
      (giving ? give : take).push(`${giving ? "GRANT" : "REVOKE"} ${list.join(", ")} ON ${mariadb.quote(v.pattern?.name ?? name)}.* ${giving ? "TO" : "FROM"} ${me}`);
      continue;
    }
    if (!pg) { (giving ? give : take).push(`${giving ? "GRANT" : "REVOKE"} ${list.join(", ")} ON ${mariadb.quote(schema)}.${mariadb.quote(name)} ${giving ? "TO" : "FROM"} ${me}`); continue; }
    if (kind === "newtable" || kind === "newsequence") {
      const word = kind === "newtable" ? "TABLES" : "SEQUENCES", key = JSON.stringify([giving, word, name, list]);
      if (!same.has(key)) same.set(key, { give: giving, on: [], kind: word, rights: list, maker: name });
      same.get(key)!.on.push(postgres.quote(schema));
      continue;
    }
    const word = kind === "view" ? "TABLE" : kind.toUpperCase(), key = `${giving} ${word} ${list.join(", ")}`;
    if (!same.has(key)) same.set(key, { give: giving, on: [], kind: word, rights: list });
    same.get(key)!.on.push(`${schema ? `${postgres.quote(schema)}.` : ""}${postgres.quote(name)}`);
  }
  for (const s of same.values()) (s.give ? give : take).push(s.maker !== undefined ? `ALTER DEFAULT PRIVILEGES FOR ROLE ${postgres.quote(s.maker)} IN SCHEMA ${s.on.join(", ")} ${s.give ? "GRANT" : "REVOKE"} ${s.rights.join(", ")} ON ${s.kind} ${s.give ? "TO" : "FROM"} ${me}`
    : `${s.give ? "GRANT" : "REVOKE"} ${s.rights.join(", ")} ON ${s.kind} ${s.on.join(", ")} ${s.give ? "TO" : "FROM"} ${me}`);

  // ---- what to know before
  const sql = [...give, ...take], keeps: string[] = [], columns: string[] = [];
  if (!sql.length) return { sql, notes };
  if (v.role.me) notes.unshift(`This is who OwlShell is connected as. Taking away the wrong thing can lock you out.`);
  if (v.role.super) notes.push("A superuser can do everything, so rights make no difference to them.");
  for (const c of rights) if (!c.give) {
    const from = thing(v, c)!.from[c.right], other = from.find(f => !f.later && !f.columns && !(f.by === "own" && !f.over) && !(f.by === "role" && gone.has(f.name!)));
    if (other) keeps.push(`${said(c)} (${other.by === "everyone" ? "everyone has it" : other.over && other.by === "own" ? `given on ${other.over}` : `through ${other.name}`})`);
    if (pg && from.some(f => f.by === "own" && f.columns)) columns.push(said(c));
  }
  if (keeps.length) notes.push(`They keep ${listed(keeps)}.`);
  if (columns.length) notes.push(`What was given on some columns goes too: ${listed(columns)}.`);
  const makers = [...new Set(rights.filter(isNew).map(c => c.name))];
  if (makers.length) notes.push(`Rights on what is made later go for what ${listed(makers)} ${makers.length === 1 ? "makes" : "make"} from now on. What is there already, and what others make, stays as it is.`);
  if (pg && !v.role.super) {
    const inside = [...new Set(rights.filter(c => c.give && c.schema).map(c => c.schema))];
    const shut = inside.filter(s => { const o = v.on.find(x => x.kind === "schema" && x.name === s), c = rights.find(x => x.kind === "schema" && x.name === s && x.right === "USAGE"); return c ? !c.give : !o?.can.includes("USAGE"); });
    if (shut.length) notes.push(`Without USAGE on the schema ${listed(shut)}, the rights on what is in it do nothing.`);
  }
  if (!pg && sql.length > 1) notes.push(`${product} keeps each step as it runs, so if one fails those before it stay.`);
  return { sql, notes };
}

export class Granter {
  open: () => Promise<Link>;
  plans = new Map<string, { id: number; sql: string[]; wish: RoleWish }>();
  busy = new Set<string>();
  made = 0;
  constructor(open: () => Promise<Link>) { this.open = open; }

  async review(link: Link, tab: string, wish: RoleWish): Promise<ShapePlan> {
    const id = ++this.made, v = await link.role(wish.who);
    if (!v) throw new Error(`There is nobody called ${whoName(wish.who)} on the server any more.`);
    const plan = { id, ...grantSql(link.product, v, wish) };
    if ((this.plans.get(tab)?.id || 0) < id) this.plans.set(tab, { id, sql: plan.no ? [] : plan.sql, wish });
    return plan;
  }
  async apply(tab: string, id: number): Promise<ShapeAnswer> {
    const plan = this.plans.get(tab);
    if (!plan || plan.id !== id || !plan.sql.length) throw new Error("That is not what was shown. Look at it again.");
    if (this.busy.has(tab)) throw new Error("It is still running.");
    this.busy.add(tab);
    let link: Link | null = null, ending = false, done = 0;
    try {
      link = await this.open();
      await link.begin();
      for (const sql of plan.sql) { await link.change(sql, []); done++; }
      // PostgreSQL only takes back what the same role gave, and gives only what one may give. It does not fail on the rest.
      const v = await link.role(plan.wish.who), rest = v && left(v, plan.wish), not = rest ? [...rest.rights.map(said), ...rest.groups.map(whoName)] : [];
      if (not.length) {
        const error = `The server did not change ${listed(not)}. ${rest!.rights.some(c => !c.give) || rest!.groups.some(g => !g.give) ? "Somebody else gave that, and only they or the owner can take it back." : "The user OwlShell is connected as may not give that."}`;
        if (!link.finalEach) { await link.rollback(); return { failed: { error: `${error} So nothing was changed.` } }; }
        this.plans.delete(tab);
        return { failed: { error: `${error} The rest was done.`, partly: done } };
      }
      this.plans.delete(tab);
      ending = true;
      await link.commit();
      return { done: true };
    } catch (err) {
      if (!link) throw err;
      const say = inWords(err);
      if (!fromServer(err) && (ending || link.finalEach)) return { unsure: say.error };
      await link.rollback().catch(() => {});
      if (!link.finalEach || !done) return { failed: { ...say, error: `Nothing was changed. ${say.error}` } };
      this.plans.delete(tab);
      return { failed: { ...say, error: `${done} of ${plan.sql.length} steps ran and stay. ${say.error}`, partly: done } };
    } finally {
      this.busy.delete(tab);
      link?.close();
    }
  }
}
