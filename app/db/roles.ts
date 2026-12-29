// Who there is on a server, and what each of them may do in one database. Only
// ever read. PostgreSQL says itself what somebody can do, and the rest is where
// that comes from. MariaDB and MySQL only say what was given.
import type { DbRole, DbWho, RightFrom, RightsOn, RoleList, RoleView } from "../types/db.ts";
import type { SqlProduct } from "../types/ipc.ts";
import { patternFor, readGrant, rightsOn, sourcesOf, type Grant, type Thing, type World } from "./grants.ts";
import type { Link } from "./link.ts";
import { whoName } from "./rules.ts";
import { mariadb } from "./sql.ts";

type Rows = Link["rows"];
const yes = (v: string | null | undefined) => (v === "true" || v === "t" || v === "Y" || v === "1");
const word = (v: boolean) => (v ? "yes" : "no");
const listed = (names: string[]) => (names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", "));

// ---- PostgreSQL ------------------------------------------------------------
const PG_ROLES = `SELECT rolname, rolcanlogin::text, rolsuper::text, (rolname = current_user)::text FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY rolname`;
const PG_ROLE = `SELECT rolname, rolcanlogin::text, rolsuper::text, (rolname = current_user)::text, rolcreatedb::text, rolcreaterole::text, rolreplication::text, rolbypassrls::text, rolinherit::text,
    rolconnlimit::text, CASE WHEN rolvaliduntil <> 'infinity' THEN rolvaliduntil::text END, (rolvaliduntil < now())::text, shobj_description(oid, 'pg_authid'), current_database() FROM pg_roles WHERE rolname = $1`;
const PG_GROUPS = `SELECT 'of', r.rolname, bool_or(m.admin_option)::text, pg_has_role(me.oid, r.oid, 'USAGE')::text FROM pg_roles me JOIN pg_auth_members m ON m.member = me.oid JOIN pg_roles r ON r.oid = m.roleid WHERE me.rolname = $1 GROUP BY me.oid, r.oid, r.rolname
  UNION ALL SELECT 'to', r.rolname, bool_or(m.admin_option)::text, 'true' FROM pg_roles me JOIN pg_auth_members m ON m.roleid = me.oid JOIN pg_roles r ON r.oid = m.member WHERE me.rolname = $1 GROUP BY r.rolname ORDER BY 1, 2`;
// All that it gets rights from: those whose rights it has, and those it can only
// become. A superuser is in every one of them, which says nothing.
const src = (v: number) => `me AS (SELECT oid, rolsuper FROM pg_roles WHERE rolname = $1),
  src AS (SELECT r.oid, r.rolname, r.oid = me.oid AS own, r.oid = me.oid OR pg_has_role(me.oid, r.oid, 'USAGE') AS live FROM pg_roles r, me
    WHERE r.oid = me.oid OR (NOT me.rolsuper AND (pg_has_role(me.oid, r.oid, 'USAGE') OR pg_has_role(me.oid, r.oid, '${v >= 16 ? "SET" : "MEMBER"}')))
    UNION ALL SELECT 0, NULL, false, true)`;
// The rights there are on a kind of thing are those its owner starts with, whatever the version.
const pgThings = (v: number) => `WITH ${src(v)},
  things AS (SELECT 'database' AS kind, '' AS schema, datname AS name, oid, datdba AS owner, datacl AS acl, 'd' AS k, false AS rls FROM pg_database WHERE datname = current_database()
    UNION ALL SELECT 'schema', '', nspname, oid, nspowner, nspacl, 'n', false FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
    UNION ALL SELECT CASE c.relkind WHEN 'S' THEN 'sequence' WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END, n.nspname, c.relname, c.oid, c.relowner, c.relacl, CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','f','v','m','S') AND NOT c.relispartition AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema')
  SELECT t.kind, t.schema, t.name, t.rls::text,
    (SELECT json_agg(json_build_array(p.r, CASE t.k WHEN 'd' THEN has_database_privilege(me.oid, t.oid, p.r) WHEN 'n' THEN has_schema_privilege(me.oid, t.oid, p.r) WHEN 's' THEN has_sequence_privilege(me.oid, t.oid, p.r) ELSE has_table_privilege(me.oid, t.oid, p.r) END) ORDER BY p.o)::text
      FROM (SELECT privilege_type AS r, min(o) AS o FROM aclexplode(acldefault(t.k::"char", t.owner)) WITH ORDINALITY x(grantor, grantee, privilege_type, is_grantable, o) GROUP BY 1) p),
    (SELECT json_agg(json_build_array(x.privilege_type, s.rolname, s.own, s.oid = t.owner, s.live, x.is_grantable))::text
      FROM aclexplode(coalesce(t.acl, acldefault(t.k::"char", t.owner))) x JOIN src s ON s.oid = x.grantee)
  FROM things t, me ORDER BY t.kind, t.schema, t.name`;
const pgColumns = (v: number) => `WITH ${src(v)} SELECT n.nspname, c.relname, x.privilege_type, s.rolname, s.own::text, s.live::text, json_agg(a.attname ORDER BY a.attnum)::text
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(a.attacl) x JOIN src s ON s.oid = x.grantee
  WHERE a.attacl IS NOT NULL AND NOT a.attisdropped AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' GROUP BY 1, 2, 3, 4, s.own, s.live`;
const pgLater = (v: number) => `WITH ${src(v)} SELECT d.defaclobjtype::text, m.rolname, n.nspname, s.rolname, s.own::text, s.live::text, json_agg(x.privilege_type ORDER BY x.privilege_type)::text
  FROM pg_default_acl d JOIN pg_roles m ON m.oid = d.defaclrole LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace CROSS JOIN LATERAL aclexplode(d.defaclacl) x JOIN src s ON s.oid = x.grantee
  WHERE x.grantee <> d.defaclrole GROUP BY 1, 2, 3, 4, s.own, s.live ORDER BY 1, 2, 3, 4`;
// Tables and sequences that are not there yet. Each user has their own rules for what they make,
// so there is one for each who makes any here, if whoever is connected may change theirs. What
// goes for all schemas is added to what goes for one.
const pgNew = (v: number) => `WITH ${src(v)},
  makers AS (SELECT r.oid, r.rolname FROM pg_roles r WHERE r.rolname !~ '^pg_' AND pg_has_role(current_user, r.oid, 'USAGE') AND (r.rolname = current_user OR r.oid IN (SELECT defaclrole FROM pg_default_acl)
    OR r.oid IN (SELECT c.relowner FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p','f','v','m','S') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'))),
  kinds (kind, t, o) AS (VALUES ('newtable', 'r', 'r'), ('newsequence', 's', 'S'))
  SELECT k.kind, n.nspname, m.rolname,
    (SELECT json_agg(p.r ORDER BY p.o)::text FROM (SELECT privilege_type AS r, min(o) AS o FROM aclexplode(acldefault(k.t::"char", m.oid)) WITH ORDINALITY x(grantor, grantee, privilege_type, is_grantable, o) GROUP BY 1) p),
    (SELECT json_agg(json_build_array(a.privilege_type, s.rolname, s.own, s.oid = m.oid, s.live, a.is_grantable, a.wide))::text FROM (
      SELECT x.*, true AS wide FROM aclexplode(coalesce((SELECT defaclacl FROM pg_default_acl WHERE defaclrole = m.oid AND defaclnamespace = 0 AND defaclobjtype = k.o::"char"), acldefault(k.t::"char", m.oid))) x
      UNION ALL SELECT x.*, false FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) x WHERE d.defaclrole = m.oid AND d.defaclnamespace = n.oid AND d.defaclobjtype = k.o::"char") a JOIN src s ON s.oid = a.grantee)
  FROM pg_namespace n CROSS JOIN makers m CROSS JOIN kinds k WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    AND (has_schema_privilege(m.oid, n.oid, 'CREATE') OR EXISTS (SELECT 1 FROM pg_default_acl d WHERE d.defaclrole = m.oid AND d.defaclnamespace = n.oid AND d.defaclobjtype = k.o::"char"))
  ORDER BY k.kind DESC, n.nspname, m.rolname <> current_user, m.rolname`;
const PG_SRC = (v: number) => `WITH ${src(v)} SELECT rolname FROM src WHERE live AND rolname LIKE 'pg\\_%'`;
const MADE: Record<string, string> = { r: "tables", S: "sequences", f: "functions", T: "types", n: "schemas", L: "large objects" };
// Roles of the server's own, whose rights are written nowhere.
const BUILT_IN: [string, string[]][] = [["pg_read_all_data", ["SELECT", "USAGE"]], ["pg_write_all_data", ["INSERT", "UPDATE", "DELETE", "USAGE"]], ["pg_maintain", ["MAINTAIN"]]];

export async function postgresRoles(rows: Rows): Promise<RoleList> {
  return { roles: (await rows(PG_ROLES, [])).map(([name, login, sup, me]): DbRole => ({ name: name!, login: yes(login), super: yes(sup), me: yes(me) })) };
}
export async function postgresRole(rows: Rows, version: string, who: DbWho): Promise<RoleView | null> {
  const v = parseInt(version, 10), at = [who.name], [r] = await rows(PG_ROLE, at);
  if (!r) return null;
  const [name, login, sup, me, createdb, createrole, replication, bypass, inherit, limit, until, over, comment, database] = r;
  const role: DbRole = { name: name!, login: yes(login), super: yes(sup), me: yes(me) };
  const groups = await rows(PG_GROUPS, at), things = await rows(pgThings(v), at), columns = await rows(pgColumns(v), at), later = await rows(pgLater(v), at), made = await rows(pgNew(v), at), builtIn = (await rows(PG_SRC(v), at)).map(x => x[0]!);
  const from = (by: string | null, own: boolean, live: boolean): RightFrom => ({ by: by === null ? "everyone" : own ? "own" : "role", ...(by !== null && !own ? { name: by } : {}), ...(live ? {} : { later: true as const }) });
  const rights: RoleView["rights"] = {}, limited: string[] = [];
  const on = things.map(([kind, schema, thing, rls, every, gives]): RightsOn => {
    const all = JSON.parse(every || "[]") as [string, boolean][], out: RightsOn = { kind: kind as RightsOn["kind"], schema: schema!, name: thing!, can: all.filter(x => x[1]).map(x => x[0]), from: {} };
    const known = rights[out.kind] ||= [];
    for (const [x] of all) if (!known.includes(x)) { if (x === "SELECT") known.unshift(x); else known.push(x); }
    for (const [right, by, own, owner, live, more] of JSON.parse(gives || "[]") as [string, string | null, boolean, boolean, boolean, boolean][])
      (out.from[right] ||= []).push({ ...from(by, own, live), ...(own && owner ? { by: "owner" as const } : {}), ...(more && !owner ? { more: true as const } : {}) });
    for (const x of role.super ? [] : out.can) if (!out.from[x]?.some(f => !f.later)) for (const [b, can] of BUILT_IN) if (builtIn.includes(b) && can.includes(x)) (out.from[x] ||= []).push({ by: "role", name: b });
    if (yes(rls) && !role.super && !yes(bypass) && out.can.length) limited.push(`${schema}.${thing}`);
    return out;
  });
  // Nobody can be asked what somebody could do with what is not there, so that is worked out.
  for (const [k, schema, maker, every, gives] of made) {
    const kind = k as RightsOn["kind"], all = (JSON.parse(every || "[]") as string[]).sort((a, b) => Number(b === "SELECT") - Number(a === "SELECT")), o: RightsOn = { kind, schema: schema!, name: maker!, can: [], from: {} };
    rights[kind] ||= all;
    for (const [right, by, own, owner, live, more, wide] of JSON.parse(gives || "[]") as [string, string | null, boolean, boolean, boolean, boolean, boolean][])
      (o.from[right] ||= []).push({ ...from(by, own, live), ...(own && owner ? { by: "owner" as const } : wide && !owner ? { over: "all schemas" } : {}), ...(more && !owner ? { more: true as const } : {}) });
    if (!role.super) for (const [b, can] of BUILT_IN) if (builtIn.includes(b)) for (const x of all) if (can.includes(x)) (o.from[x] ||= []).push({ by: "role", name: b });
    o.can = role.super ? all : all.filter(x => o.from[x]?.some(f => !f.later));
    on.push(o);
  }
  const shown = new Set(made.map(([k, , maker]) => `${k === "newtable" ? "r" : "S"} ${maker}`));
  const find = new Map(on.filter(o => o.kind === "table" || o.kind === "view").map(o => [JSON.stringify([o.schema, o.name]), o]));
  for (const [schema, table, right, by, own, live, names] of columns) {
    const o = find.get(JSON.stringify([schema, table]));
    if (o) (o.from[right!] ||= []).push({ ...from(by, yes(own), yes(live)), columns: JSON.parse(names || "[]") as string[] });
  }
  const through = (by: string | null, own: string | null, live: string | null) => (by === null ? ", as everyone has" : yes(own) ? "" : `, through ${by}${yes(live) ? "" : " after SET ROLE"}`);
  const notes: string[] = [];
  if (role.super) notes.push("A superuser can do everything on the whole server, whatever is given here.");
  const shut = on.filter(o => o.kind === "schema" && !o.can.includes("USAGE")).map(o => o.name).filter(s => on.some(o => o.schema === s && o.can.length && !o.kind.startsWith("new")));
  if (shut.length) notes.push(`Without USAGE on the schema ${listed(shut)}, the rights on what is in it do nothing.`);
  if (limited.length) notes.push(`Row security can hide some of the rows of ${listed(limited)}.`);
  return { role, database: database!, on, rights, notes, account: { login: role.login, super: role.super, createdb: yes(createdb), createrole: yes(createrole), limit: limit === "-1" ? "" : limit!, until: until || "" },
    facts: [["Can log in", word(role.login)], ["Superuser", word(role.super)], ["Can create databases", word(role.super || yes(createdb))], ["Can create roles", word(role.super || yes(createrole))], ["Can replicate", word(role.super || yes(replication))],
      ["Ignores row security", word(role.super || yes(bypass))], ["Uses the rights of its groups at once", v >= 16 ? `${word(yes(inherit))}, unless a group says otherwise` : word(yes(inherit))], ["Connections at once", limit === "-1" ? "no limit" : limit!], ["Password works until", until ? `${until}${yes(over) ? " (over)" : ""}` : "no end"], ...(comment ? [["Comment", comment] as [string, string]] : [])],
    groups: groups.filter(g => g[0] === "of").map(g => ({ name: g[1]!, on: yes(g[3]), more: yes(g[2]) })), members: groups.filter(g => g[0] === "to").map(g => ({ name: g[1]! })),
    others: later.filter(([type, maker]) => !shown.has(`${type} ${maker}`)).map(([type, maker, schema, by, own, live, list]) => `${(JSON.parse(list!) as string[]).join(", ")} on ${MADE[type!] || "things"} that ${maker} makes later${schema ? ` in ${schema}` : ""}${through(by, own, live)}`) };
}

// ---- MariaDB and MySQL -----------------------------------------------------
// Those of the server itself, which nobody signs in with.
const HIDDEN = ["mysql.sys", "mysql.session", "mysql.infoschema", "mariadb.sys", "PUBLIC"];
const TABLE_RIGHTS = ["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "INDEX", "REFERENCES", "TRIGGER", "CREATE VIEW", "SHOW VIEW"];
const DATABASE_RIGHTS = ["CREATE TEMPORARY TABLES", "LOCK TABLES", "EXECUTE", "CREATE ROUTINE", "ALTER ROUTINE", "EVENT"];
// Not allowed to look, or there is none: both are answers.
const REFUSED = [1044, 1142, 1143, 1227, 1370], NONE = [1141, 1959];
async function unless<T>(codes: number[], p: Promise<T>): Promise<T | null> {
  try { return await p; } catch (err) { if (codes.includes((err as { errno?: number }).errno ?? 0)) return null; throw err; }
}
const splitWho = (s: string): DbWho => { const at = s.lastIndexOf("@"); return { name: s.slice(0, at), host: s.slice(at + 1) }; };
const named = (w: DbWho) => (w.name === "PUBLIC" && !w.host ? "PUBLIC" : `${mariadb.quote(w.name)}${w.host ? `@${mariadb.quote(w.host)}` : ""}`);

const mine = async (rows: Rows) => splitWho((await rows("SELECT CURRENT_USER()", []))[0][0]!);
// MySQL has no word for a role. It makes one locked and with no password, or it was given to somebody.
const usersOf = (p: SqlProduct) => (p === "MariaDB" ? "SELECT User, Host, is_role FROM mysql.user ORDER BY User, Host"
  : "SELECT User, Host, IF((account_locked = 'Y' AND password_expired = 'Y' AND authentication_string = '') OR EXISTS (SELECT 1 FROM mysql.role_edges e WHERE e.FROM_USER = u.User AND e.FROM_HOST = u.Host), 'Y', 'N') FROM mysql.user u ORDER BY User, Host");
async function grantsOf(rows: Rows, who: DbWho): Promise<{ grants: Grant[]; first: string | null; odd: number }> {
  let first: string | null = null, odd = 0;
  const grants: Grant[] = [];
  for (const [line] of await rows(`SHOW GRANTS FOR ${named(who)}`, [])) {
    const g = readGrant(line || "");
    if (g === "unknown") odd++;
    else if (g && "default" in g) first = g.default;
    // Of a role MariaDB adds what it has through others, under their names.
    else if (g && whoName(g.to) === whoName(who)) grants.push(g);
  }
  return { grants, first, odd };
}
export async function mariadbRoles(rows: Rows, product: SqlProduct): Promise<RoleList> {
  const me = await mine(rows), all = await unless(REFUSED, rows(usersOf(product), []));
  const role = (w: DbWho, login: boolean): DbRole => ({ ...w, login, super: false, me: whoName(w) === whoName(me) });
  if (all) return { roles: all.map(([name, host, is]) => role({ name: name!, ...(host ? { host } : {}) }, !yes(is))).filter(r => !HIDDEN.includes(r.name)) };
  const own = (await grantsOf(rows, me)).grants.flatMap(g => g.roles || []);
  return { roles: [role(me, true), ...own.map(w => role(w, false))], partial: `${whoName(me)} may not see the other users. That needs SELECT on the database mysql.` };
}
export async function mariadbRole(rows: Rows, product: SqlProduct, who: DbWho): Promise<RoleView | null> {
  const maria = product === "MariaDB", me = await mine(rows), isMe = whoName(me) === whoName(who), notes: string[] = [];
  const grants = new Map<string, Grant[]>(), unread: string[] = [];
  const start = await unless(NONE, grantsOf(rows, who));
  if (!start) return null;
  let odd = start.odd;
  const [[fold, database]] = await rows("SELECT @@lower_case_table_names, DATABASE()", []);
  const [[must, every, partial]] = maria ? [["", "0", "0"]] : await rows("SELECT @@mandatory_roles, @@activate_all_roles_on_login, @@partial_revokes", []);
  const world: World = { fold: fold !== "0", wild: !yes(partial) };
  if (must) { const g = readGrant(`GRANT ${must} TO ${named(who)}`); if (g && g !== "unknown" && "roles" in g && g.roles) start.grants.push({ ...g, roles: g.roles.map(r => ({ ...r, host: r.host ?? "%" })) }); }
  grants.set(whoName(who), start.grants);
  for (const todo = start.grants.flatMap(g => g.roles || []); todo.length;) {
    const r = todo.shift()!, id = whoName(r);
    if (grants.has(id)) continue;
    const got = await unless([...REFUSED, ...NONE], grantsOf(rows, r));
    if (!got) unread.push(id);
    odd += got?.odd || 0;
    grants.set(id, got?.grants || []);
    todo.push(...(got?.grants || []).flatMap(g => g.roles || []));
  }
  const everyone = maria ? (await unless([...REFUSED, ...NONE], grantsOf(rows, { name: "PUBLIC" })))?.grants || [] : [];

  // ---- how it signs in
  const at = [who.name, who.host || ""], facts: RoleView["facts"] = [];
  const [user] = await unless(REFUSED, rows(`SELECT ssl_type, max_user_connections, plugin, password_expired, ${maria ? "is_role" : "account_locked"} FROM mysql.user WHERE User = ? AND Host = ?`, at)) || [];
  const seen = await unless(REFUSED, rows(usersOf(product), [])), found = seen?.find(x => whoName({ name: x[0]!, ...(x[1] ? { host: x[1] } : {}) }) === whoName(who));
  const login = found ? !yes(found[2]) : isMe;
  const lock = maria ? (await unless([...REFUSED, 1146, 1305], rows("SELECT JSON_VALUE(Priv, '$.account_locked') FROM mysql.global_priv WHERE User = ? AND Host = ?", at)))?.[0]?.[0] : user?.[4];
  facts.push(["Kind", login ? "user" : "role"]);
  if (login) facts.push(["Connects from", who.host === "%" ? "anywhere" : who.host || "anywhere"]);
  if (login && user) facts.push(["Locked", word(yes(lock))], ["Needs TLS", !user[0] ? "no" : user[0] === "ANY" ? "yes" : "yes, with a certificate"], ["Connections at once", user[1] === "0" ? "no limit of its own" : user[1]!], ["Signs in with", user[2] || "a password"], ["Password has expired", word(yes(user[3]))]);
  if (!user) notes.push(`How ${whoName(who)} signs in is not shown: ${whoName(me)} may not read it.`);

  // ---- which of its roles are on from the start. A role has all of its own.
  let on = (_: DbWho) => true, starts: RoleView["starts"];
  if (login && !yes(every)) {
    const told = maria ? null : (await unless(REFUSED, rows("SELECT DEFAULT_ROLE_USER, DEFAULT_ROLE_HOST FROM mysql.default_roles WHERE USER = ? AND HOST = ?", at)))?.map(x => whoName({ name: x[0]!, host: x[1]! }));
    starts = maria ? "one" : told ? "list" : "unknown";
    const first = maria ? (start.first === null ? [] : [start.first]) : told
      ?? (isMe ? (r => (r && r !== "NONE" ? readGrant(`GRANT ${r} TO x`) : null))((await rows("SELECT CURRENT_ROLE()", []))[0][0]) : null);
    const names = Array.isArray(first) ? first : first && first !== "unknown" && "roles" in first ? (first.roles || []).map(whoName) : [];
    on = r => names.includes(whoName(r));
  }
  const sources = sourcesOf(who, grants, on, everyone);
  const members = maria ? await unless(REFUSED, rows("SELECT User, Host FROM mysql.roles_mapping WHERE Role = ? AND ? = '' ORDER BY 1, 2", at)) : await unless(REFUSED, rows("SELECT TO_USER, TO_HOST FROM mysql.role_edges WHERE FROM_USER = ? AND FROM_HOST = ? ORDER BY 1, 2", at));

  // ---- and what comes of it
  const tables = database ? await rows("SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name", [database]) : [];
  const extra = maria && sources.some(s => s.grants.some(g => g.rights?.some(r => r.right === "DELETE HISTORY"))) ? ["DELETE HISTORY"] : [], forTables = [...TABLE_RIGHTS, ...extra], forDatabase = [...forTables, ...DATABASE_RIGHTS];
  const things: Thing[] = [{ kind: "server", schema: "", name: "" }, ...(database ? [{ kind: "database" as const, schema: "", name: database }] : []),
    ...tables.map(([name, type]): Thing => ({ kind: /VIEW/i.test(type!) ? "view" : /SEQUENCE/i.test(type!) ? "sequence" : "table", schema: database!, name: name! }))];
  if (unread.length) notes.push(`What ${listed(unread)} may do could not be read, so rights that come from there are missing here.`);
  if (odd) notes.push(`${odd === 1 ? "One thing" : `${odd} things`} the server said about these rights could not be read, and ${odd === 1 ? "is" : "are"} left out.`);
  if (login && who.host === "%") notes.push("The host % lets this user connect from anywhere.");
  const twins = seen?.filter(x => login && x[0] === who.name && x[1] !== who.host && !yes(x[2])).map(x => whoName({ name: x[0]!, host: x[1] || "" })) || [];
  if (twins.length) notes.push(`Rights on databases and tables that ${listed(twins)} ${twins.length === 1 ? "has" : "have"} can count here too. It depends on where this user connects from.`);
  if (!seen && !isMe) notes.push(`Only the tables that ${whoName(me)} may see are listed.`);
  const result = things.map(t => rightsOn(t, sources, t.kind === "database" ? forDatabase : forTables, world)), inside = result.filter(o => o.kind !== "server");
  // MariaDB opens a database for those who have something in it. Tables that everyone was given do not count.
  if (login && inside.some(o => o.can.length) && inside.every(o => (o.kind !== "database" || !o.can.length) && Object.values(o.from).flat().every(f => f.later || (f.by === "everyone" && !f.over))))
    notes.push(`The server does not let this user open ${database}, as all they have in it are tables that everyone was given. Naming a table in full, such as ${database}.${inside.find(o => o.can.length)!.name}, does work.`);
  return { role: { ...who, login, super: false, me: isMe }, database: database || "", facts, notes, ...(database ? { pattern: patternFor(start.grants, database, world) } : {}), ...(starts ? { starts } : {}), ...(user || !login ? { account: { login, limit: !user || user[1] === "0" ? "" : user[1]!, lock: yes(lock), tls: !!user?.[0] } } : {}),
    on: result, rights: { table: forTables, view: forTables, sequence: forTables, database: forDatabase },
    groups: start.grants.flatMap(g => (g.roles || []).map(r => ({ ...r, on: on(r), more: g.more }))), members: members && members.map(([name, host]) => ({ name: name!, ...(host ? { host } : {}) })),
    others: sources.flatMap(s => s.grants.filter(g => g.on?.kind === "routine" && g.rights!.length).map(g => `${g.rights!.map(r => r.right).join(", ")} on the ${g.on!.what} ${g.on!.schema}.${g.on!.name}${s.by === "own" ? "" : s.by === "everyone" ? ", as everyone has" : `, through ${s.name}${s.later ? " after SET ROLE" : ""}`}`)) };
}
