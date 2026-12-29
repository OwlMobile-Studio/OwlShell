// Users and roles on real servers of both versions: npm run test:db. What OwlShell says
// somebody may do is tried by signing in as them. It needs both at once, so it is the same
// whichever set is asked for.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { MongoClient, MongoServerError, type Db } from "mongodb";
import type { DocAsk } from "../../app/db/link.ts";
import { DOC_RIGHTS } from "../../app/db/rules.ts";
import type { DocWho, DocWhoAnswer, DocWhoList, DocWhoPlan, DocWhoView, DocWhoWish } from "../../app/types/db.ts";
import { connections } from "../helpers/databases.ts";
import { MONGOS } from "../helpers/images.ts";

const docker = (...a: string[]) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64e6 }).trim();
type Which = keyof typeof MONGOS;
const PASS = "the root's own", user = (name: string, db = "admin"): DocWho => ({ kind: "user", name, db }), role = (name: string): DocWho => ({ kind: "role", name, db: "s" });
const wish = (who: DocWho, w: Partial<Extract<DocWhoWish, { make: boolean }>> = {}): DocWhoWish => ({ who, make: false, roles: [], rights: [], from: null, password: false, ...w });
const on = (name: string) => ({ name, give: true }), off = (name: string) => ({ name, give: false });
interface Server { name: string; port: number; own: MongoClient }
describe("users and roles of MongoDB", { skip: !process.env.OWL_DOCKER, concurrency: true }, () => {
  for (const which of Object.keys(MONGOS) as Which[]) describe(which, { concurrency: 1 }, () => {
    const at = {} as Server, open: { close(): void }[] = [];
    let s: Db, root: Awaited<ReturnType<typeof group>>;
    async function group(name: string, pass: string, authDb = "admin") {
      const c = connections({ engine: "mongodb", port: at.port, user: name, authDb });
      open.push({ close: () => c.links.closeAll() });
      assert.deepEqual(await c.links.connect("g", { password: pass, remember: false }), { ok: true }, `${name} signs in`);
      c.databases.choose("g", ["admin", "s"]);
      const ask = <T>(a: DocAsk, db = "s"): Promise<T> => c.links.docs<T>("g", db, a);
      return { c, ask, people: (db?: string) => ask<DocWhoList>({ what: "people" }, db), see: (who: DocWho, db?: string) => ask<DocWhoView>({ what: "person", who }, db),
        plan: (w: DocWhoWish, db?: string) => ask<DocWhoPlan>({ what: "whoPlan", tab: "t", wish: w }, db), run: (id: number, password = "", db?: string) => ask<DocWhoAnswer>({ what: "whoRun", tab: "t", id, password }, db) };
    }
    const signIn = async (name: string, pass: string, authSource = "admin"): Promise<MongoClient> => { const c = new MongoClient(`mongodb://127.0.0.1:${at.port}/`, { auth: { username: name, password: pass }, authSource, directConnection: true, serverSelectionTimeoutMS: 20000 }); open.push({ close: () => void c.close() }); return c.connect(); };
    const fill = async (): Promise<void> => { const have = new Set((await s.listCollections().toArray()).map(c => c.name)); for (const n of ["c", "d"]) if (!have.has(n)) await s.createCollection(n); if (!have.has("v")) await s.createCollection("v", { viewOn: "c", pipeline: [] }); };
    before(async () => {
      at.name = `owlshell-docwho-${which}-${process.pid}`;
      docker("run", "-d", "--rm", "--name", at.name, "-e", "GLIBC_TUNABLES=glibc.pthread.rseq=1", "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", `MONGO_INITDB_ROOT_PASSWORD=${PASS}`, "-p", "127.0.0.1:0:27017", MONGOS[which], "--wiredTigerCacheSizeGB", "0.25");
      at.port = Number(docker("port", at.name, "27017").split("\n")[0]!.split(":").pop());
      // It starts twice, and is only ready the second time.
      for (const end = Date.now() + 60000; ;) try { at.own = await signIn("root", PASS); break; } catch (err) { if (Date.now() > end) throw err; await new Promise(r => setTimeout(r, 300)); }
      s = at.own.db("s");
      root = await group("root", PASS);
    });
    beforeEach(async () => {
      await fill();
      for (const d of ["s", "admin", "other"]) { const { users } = await at.own.db(d).command({ usersInfo: 1 }); for (const u of users) if (u.user !== "root") await at.own.db(d).command({ dropUser: u.user }); for (const r of (await at.own.db(d).command({ rolesInfo: 1 })).roles) await at.own.db(d).command({ dropRole: r.role }); }      // all at once would take root from the root user
    });
    after(async () => { for (const o of open) o.close(); try { docker("rm", "-f", "-v", at.name); } catch { /* gone already */ } });

    test("what it says somebody may do is what they can do", async () => {
      const both = (collection: string, ...actions: string[]) => ({ resource: { db: "s", collection }, actions });
      await s.command({ createRole: "some", privileges: [both("c", "find", "update", "collStats"), both("d", "remove")], roles: [] });
      await s.command({ createRole: "wide", privileges: [both("", "insert"), both("gone", "find")], roles: ["some"] });
      await at.own.db("admin").command({ createRole: "far", privileges: [{ resource: { db: "", collection: "d" }, actions: ["find", "createIndex"] }], roles: [] });
      const in_ = (r: string, db = "s") => ({ role: r, db }), ALL: [string, string, { role: string; db: string }[]][] = [["u1", "admin", [in_("read")]], ["u2", "admin", [in_("readWrite")]], ["u3", "s", [in_("dbAdmin")]], ["u4", "admin", [in_("userAdmin")]], ["u5", "admin", [in_("dbOwner")]],
        ["u6", "s", [in_("some")]], ["u7", "admin", [in_("wide")]], ["u8", "admin", [in_("far", "admin"), in_("read", "other")]], ["u9", "admin", [in_("readAnyDatabase", "admin")]], ["u10", "admin", [in_("root", "admin")]], ["u11", "admin", []], ["u12", "admin", [in_("dbAdminAnyDatabase", "admin"), in_("some")]]];
      for (const [name, db, roles] of ALL) {
        await at.own.db(db).command({ createUser: name, pwd: "x", roles });
        const v = await root.see(user(name, db)), c = (await signIn(name, "x", db)).db("s"), can: Record<string, string[]> = {}, says: Record<string, string[]> = {};
        // The one that was not there says what goes for all of them.
        for (const n of ["c", "d", "v", "new"]) {
          can[n] = [];
          const x = c.collection(n), TRY: Record<string, () => Promise<unknown>> = { find: () => x.findOne({}), insert: () => x.insertOne({ a: 1 }), update: () => x.updateOne({ a: 1 }, { $set: { b: 1 } }), remove: () => x.deleteMany({}), createIndex: () => c.command({ createIndexes: n, indexes: [{ key: { a: 1 }, name: "a" }] }), dropCollection: () => c.command({ drop: n }) };
          for (const a of DOC_RIGHTS) try { await TRY[a]!(); can[n].push(a); } catch (err) { if (!(err instanceof MongoServerError)) throw err; if (err.code !== 13) can[n].push(a); }
          says[n] = Object.keys(v.rows.find(r => r.collection === (n === "new" ? "" : n))!.via);
          await fill();
        }
        await s.dropCollection("new").catch(() => {});
        assert.deepEqual(says, can, `${name}: ${JSON.stringify(roles)}`);
      }
      const w = await root.see(role("wide")), of = (n: string) => w.rows.find(r => r.collection === n)!;
      assert.deepEqual([of("").own, of("c").own, of("c").via, of("gone")], [["insert"], [], { find: ["some"], update: ["some"] }, { collection: "gone", own: ["find"], via: {}, gone: true }]);
      assert.deepEqual([w.holders, (await root.see(role("some"))).more, (await root.see(user("u8"))).others.sort()], [["u7"], ["collStats on c"], ["far in admin", "read in other"]]);
      assert.deepEqual((await root.see(user("u9"))).rows[1]!.via, { find: ["readAnyDatabase in admin"] });
    });

    test("making them, changing them and dropping them", async () => {
      const make = async (w: DocWhoWish, password = "") => { const p = await root.plan(w); const r = await root.run(p.id, password); assert.equal(r.failed ?? r.unsure, undefined, JSON.stringify(r)); return p; };
      const r = await make(wish(role("w"), { make: true, roles: [on("read")], rights: [{ collection: "c", action: "update", give: true }] }));
      assert.deepEqual(r.commands, ['db.createRole({ role: "w", privileges: [{ resource: { db: "s", collection: "c" }, actions: ["update"] }], roles: ["read"] });'].map(x => (r.commands[0]!.includes("\n") ? r.commands[0]! : x)));
      const secret = "a \"pass\" w\u00f6rd $1", u = await make(wish(user("anna"), { make: true, roles: [on("w")], password: true, from: "127.0.0.1, 172.16.0.0/12 192.168.0.0/16 10.0.0.0/8" }), secret);
      assert.ok(/^db\.getSiblingDB\("admin"\)\.createUser\(/.test(u.commands[0]!) && u.commands[0]!.includes("\u2022") && !u.commands[0]!.includes("pass"));
      const anna = (await signIn("anna", secret)).db("s");
      await anna.collection("c").findOne({}); await anna.collection("c").updateOne({}, { $set: { a: 1 } });
      await assert.rejects(anna.collection("c").insertOne({}), /not authorized/);
      const v = await root.see(user("anna"));
      assert.deepEqual([v.from!.text.split(", ").length, v.roles.filter(x => x.on).map(x => x.name), v.rows.find(x => x.collection === "c")!.via], [4, ["w"], { find: ["w"], update: ["w"] }]);
      // Only what differs, first what is given.
      await s.command({ grantPrivilegesToRole: "w", privileges: [{ resource: { db: "s", collection: "c" }, actions: ["collStats"] }] });
      const p = await make(wish(role("w"), { roles: [off("read"), off("dbAdmin")], rights: [{ collection: "c", action: "update", give: true }, { collection: "", action: "insert", give: true }, { collection: "c", action: "update", give: false }] }));
      assert.deepEqual(p.commands.map(x => /\.(\w+)\(/.exec(x)![1]), ["grantPrivilegesToRole", "revokeRolesFromRole", "revokePrivilegesFromRole"]);
      assert.ok(p.notes.includes("It changes at once for anna."), p.notes.join());
      await anna.collection("c").insertOne({}); await assert.rejects(anna.collection("c").findOne({}), /not authorized/);
      assert.deepEqual((await root.see(role("w"))).more, ["collStats on c"]);          // what has no column stays
      const q = await make(wish(user("anna"), { roles: [on("readWrite"), off("w")], password: true, from: "" }), "new one");
      assert.deepEqual(q.commands.map(x => /\)\.(\w+)\(/.exec(x)![1]), ["grantRolesToUser", "revokeRolesFromUser", "updateUser"]);
      await assert.rejects(signIn("anna", secret), /Authentication failed/); await signIn("anna", "new one");
      assert.equal((await root.see(user("anna"))).from!.text, "");
      assert.deepEqual((await root.plan(wish(user("anna"), { roles: [on("readWrite")], from: "" }))).commands, []);
      // Who has a role is said before it goes.
      await at.own.db("admin").command({ grantRolesToUser: "anna", roles: [{ role: "w", db: "s" }] });
      assert.match((await root.plan({ who: role("w"), drop: true })).notes[0]!, /^anna loses the rights/);
      await make({ who: role("w"), drop: true }); await make({ who: user("anna"), drop: true });
      assert.deepEqual([(await root.people()).users.map(x => x.name), (await root.people()).roles], [["root"], []]);
      const log = docker("logs", at.name);
      assert.ok(log.length > 1000 && !log.includes("new one") && !log.includes("w\u00f6rd"), "no password is in the log of the server");
    });

    test("what is refused, and what goes wrong", async () => {
      await assert.rejects(root.plan(wish(user("a"), { make: true })), /Give them a password/);
      await assert.rejects(root.plan(wish(user("a"), { make: true, password: true, from: "10.0.0.0/33" })), /is not an address/);
      await assert.rejects(root.plan({ who: user("root"), drop: true }), /connected as/);
      await assert.rejects(root.plan(wish(user("root"), { make: true, password: true })), /already/);
      assert.match((await root.plan(wish(user("root"), { password: true }))).notes.join(), /lock you out.*new password afterwards/);
      const p = await root.plan(wish(user("a"), { make: true, password: true, roles: [on("userAdmin")] }));
      assert.match(p.notes.join(), /give themselves every other right in s/);
      await assert.rejects(root.run(p.id + 1, "x"), /not what was shown/); await assert.rejects(root.run(p.id), /password/);
      assert.deepEqual(await root.run(p.id, "x"), { done: 1 }); await assert.rejects(root.run(p.id, "x"), /not what was shown/);
      // Somebody else was faster.
      const q = await root.plan(wish(user("a"), { roles: [on("read")] }));
      await at.own.db("admin").command({ grantRolesToUser: "a", roles: [{ role: "dbAdmin", db: "s" }] });
      await assert.rejects(root.run(q.id), /Somebody else changed this/);
      const again = await root.plan(wish(user("a"), { roles: [on("read")] }));
      await at.own.db("admin").command({ dropUser: "a" }); await at.own.db("admin").command({ createUser: "a", pwd: "y", roles: [{ role: "userAdmin", db: "s" }, { role: "dbAdmin", db: "s" }] });
      await assert.rejects(root.run(again.id), /Somebody else changed this/);          // another one of the same name
      // More than a list of addresses.
      await at.own.db("admin").command({ updateUser: "a", authenticationRestrictions: [{ clientSource: ["127.0.0.1"], serverAddress: ["127.0.0.1"] }] });
      assert.ok((await root.see(user("a"))).from!.no); await assert.rejects(root.plan(wish(user("a"), { from: "" })), /more to it/);
      // A step that fails leaves the ones before it, and says so.
      await s.command({ createRole: "giver", privileges: [{ resource: { db: "s", collection: "" }, actions: ["viewUser", "viewRole", "grantRole"] }], roles: [] });
      await at.own.db("admin").command({ createUser: "g", pwd: "x", roles: [{ role: "giver", db: "s" }] }); await s.command({ createUser: "loc", pwd: "x", roles: [] });
      const g = await group("g", "x"), f = await g.plan(wish(user("loc", "s"), { roles: [on("read")], password: true })), half = await g.run(f.id, "never said");
      assert.ok(half.failed && half.done === 1 && !JSON.stringify(half).includes("never said"), JSON.stringify(half));
      assert.deepEqual((await root.see(user("loc", "s"))).roles.filter(r => r.on).map(r => r.name), ["read"]);
      assert.deepEqual((await g.see(user("loc", "s"))).may, { roles: true, settings: false, drop: false });
      const form = { port: at.port, user: "root", authDb: "admin", engine: "mongodb" as const };
      root.c.save({ ...form, readOnly: true });
      await assert.rejects(root.plan({ who: user("a"), drop: true }), /read-only/);
      root.c.save({ ...form, readOnly: false });
    });

    test("somebody with fewer rights sees what they may, and no password is in an error", async () => {
      await s.command({ createRole: "w", privileges: [], roles: ["read"] });
      await at.own.db("admin").command({ createUser: "few", pwd: "x", roles: [{ role: "w", db: "s" }] }); await at.own.db("admin").command({ createUser: "half", pwd: "x", roles: [{ role: "userAdmin", db: "s" }] }); await s.command({ createUser: "loc", pwd: "x", roles: ["read"] });
      const few = await group("few", "x"), list = await few.people();
      assert.deepEqual([list.users, list.roles, list.makes], [[{ kind: "user", name: "few", db: "admin", me: true }], null, { user: false, role: false }]); assert.match(list.partial!, /userAdmin/);
      const v = await few.see(user("few"));
      assert.deepEqual([v.me, v.may, v.roles.find(r => r.name === "w")!.on, v.rows[0]!.via], [true, { roles: false, settings: false, drop: false }, true, { find: ["w"] }]);
      const secret = "do not say this", p = await few.plan(wish(user("more", "s"), { make: true, password: true }));
      const bad = await few.run(p.id, secret);
      assert.ok(bad.failed && bad.done === 0 && !JSON.stringify(bad).includes(secret), JSON.stringify(bad));
      const half = await group("half", "x"), h = await half.people();
      assert.deepEqual([h.users.map(u => u.name), h.roles!.map(r => r.name), h.makes], [["half", "loc"], ["w"], { user: true, role: true }]); assert.match(h.partial!, /not all/);
      assert.deepEqual((await half.see({ kind: "user", name: "", db: "" })).homes, ["s"]); assert.deepEqual((await root.see({ kind: "user", name: "", db: "" })).homes, ["admin", "s"]);
      const n = await half.plan(wish(user("new", "s"), { make: true, password: true, roles: [on("w")] })); assert.deepEqual(await half.run(n.id, secret), { done: 1 });
      await signIn("new", secret, "s");
      // Of the whole server, in admin.
      const all = await root.see(user("half"), "admin"); assert.ok(all.roles.some(r => r.name === "root" && !r.on) && all.others.includes("userAdmin in s"));
    });
  });
});
