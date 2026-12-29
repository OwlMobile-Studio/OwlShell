// db.users.find({ … }).sort({ … }), as mongosh has it, made into what a find takes.
// It is read and never run. What we do not know is refused by its name.
import { stepsOf } from "./mongoagg.ts";
import { Mistyped, readQuery } from "./mongofind.ts";
import { readCommand, readValue, Unread, type Call } from "./mongosh.ts";
import type { Translated } from "./mongosql.ts";

const no = (message: string, at: number): never => { throw new Mistyped("sql", message, at); };
const WRITES = /^(insert|update|delete|remove|replace|findOneAnd|findAndModify|bulkWrite|drop|create|rename|save)/;
const COUNTS = new Set(["count", "countDocuments", "estimatedDocumentCount", "size"]);
const PLAIN = new Set(["toArray", "pretty"]);        // only about how mongosh shows it

function steps(text: string, collection: string, call: Call, after: Call[]): Translated {
  const [list, options] = call.args;
  for (const x of after) if (!PLAIN.has(x.name) || x.args.length) no(`${x.name} does not work after aggregate. Make it a step, such as { $limit: 10 }.`, x.at);
  if (!list) return no("aggregate takes a list of steps: [{ $match: { \u2026 } }].", call.at);
  if (options) no("aggregate takes only the steps here, and no options.", options.from);
  try { return { collection, filter: "", fields: "", sort: "", skip: 0, limit: null, names: [], asksId: false, nulls: false, notes: [], steps: stepsOf(readValue(text.slice(list.from, list.to))) }; }
  catch (err) { return no(err instanceof Error ? err.message : String(err), list.from); }
}
export function readFind(text: string): Translated {
  if (text.length > 1e6) no("That is too long.", -1);
  let c: ReturnType<typeof readCommand>;
  try { c = readCommand(text); } catch (err) { return no(err instanceof Error ? err.message : String(err), err instanceof Unread ? err.at : -1); }
  const [find, ...after] = c.calls as [Call, ...Call[]];
  if (find.name === "aggregate") return steps(text, c.collection, find, after);
  if (find.name !== "find" && find.name !== "findOne") {
    no(WRITES.test(find.name) ? `${find.name} changes something. Only find and aggregate work here.` : COUNTS.has(find.name) ? `${find.name} does not work here. Use find, and then Count below the documents.` : `${find.name} does not work here. There are find, findOne and aggregate.`, find.at);
  }
  if (find.args.length > 2) no(`${find.name} takes a filter and which fields to show, and nothing more here.`, find.args[2]!.from);
  const parts: Record<"filter" | "fields" | "sort", { from: number; to: number } | undefined> = { filter: find.args[0], fields: find.args[1], sort: undefined };
  let skip = 0, limit: number | null = find.name === "findOne" ? 1 : null;
  const seen = new Set<string>();
  for (const x of after) {
    const name = x.name === "project" ? "projection" : x.name;
    if (find.name === "findOne") no(`Nothing comes after findOne. Use find for ${x.name}.`, x.at);
    if (PLAIN.has(name)) { if (x.args.length) no(`${x.name} takes nothing here.`, x.args[0]!.from); continue; }
    if (!["sort", "skip", "limit", "projection"].includes(name)) no(COUNTS.has(name) ? `${x.name} does not work here. Use Count below the documents.` : `${x.name} does not work here. After find there are sort, skip, limit and projection.`, x.at);
    if (seen.has(name) || (name === "projection" && parts.fields)) no(`${x.name} is here twice.`, x.at);
    seen.add(name);
    if (x.args.length !== 1) no(`${x.name} takes one value.`, x.at);
    const arg = x.args[0]!;
    if (name === "sort") parts.sort = arg;
    else if (name === "projection") parts.fields = arg;
    else {
      const v = readValue(text.slice(arg.from, arg.to)), n = v.t === "int" ? v.v : -1;
      if (n < 0) no(`${x.name} takes a whole number.`, arg.from);
      if (name === "skip") skip = n; else limit = n || null;      // 0 is no limit there
    }
  }
  const of = (p: { from: number; to: number } | undefined): string => (p ? text.slice(p.from, p.to) : "");
  const t = { collection: c.collection, filter: of(parts.filter), fields: of(parts.fields), sort: of(parts.sort) };
  try {
    const q = readQuery({ ...t, page: 0, size: 100 }, false);
    // With nothing in it, it is as good as not there.
    for (const k of ["filter", "fields", "sort"] as const) if (!q[k].length) t[k] = "";
  } catch (err) { if (err instanceof Mistyped && (err.part === "filter" || err.part === "fields" || err.part === "sort")) no(err.message, parts[err.part]!.from + err.at); throw err; }
  return { ...t, skip, limit, names: [], asksId: false, nulls: false, notes: [] };
}
