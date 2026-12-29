// What could come next in a step of an aggregation: its own words, "$field", what
// works something out, and the names of collections.
import { fit, type Suggestion, type Suggestions } from "../database/sqlsuggest.ts";
import { keyText } from "./docs.ts";
import { EXPR, spotAt, suggestMongo, typeName, type KnownField, type Op } from "./mongosuggest.ts";

const WORDS: Record<string, [name: string, note: string, after: string, back?: number][]> = {
  $group: [["_id", "what to group by", '"$"', 1]],
  $lookup: [["from", "the other collection", '""', 1], ["localField", "the field here", '""', 1], ["foreignField", "the field there", '""', 1], ["as", "the name of the list it makes", '""', 1], ["let", "values for the pipeline", "{  }", 2], ["pipeline", "steps for the other one", "[]", 1]],
  $graphLookup: [["from", "the other collection", '""', 1], ["startWith", "", '"$"', 1], ["connectFromField", "", '""', 1], ["connectToField", "", '""', 1], ["as", "", '""', 1], ["maxDepth", "", ""], ["depthField", "", '""', 1]],
  $unwind: [["path", "the list", '"$"', 1], ["includeArrayIndex", "a field for the place in it", '""', 1], ["preserveNullAndEmptyArrays", "keep those without items", "true"]],
  $merge: [["into", "the collection", '""', 1], ["on", "what tells them apart, or _id", '""', 1], ["whenMatched", "if it is there", '""', 1], ["whenNotMatched", "if it is not", '""', 1]],
  $unionWith: [["coll", "the other collection", '""', 1], ["pipeline", "steps for the other one", "[]", 1]],
  $bucket: [["groupBy", "", '"$"', 1], ["boundaries", "", "[]", 1], ["default", "for the rest", '""', 1], ["output", "", "{  }", 2]],
  $bucketAuto: [["groupBy", "", '"$"', 1], ["buckets", "how many", ""], ["output", "", "{  }", 2]],
  $sample: [["size", "how many", ""]],
};
const TOTALS: Op[] = [["$sum", "the sum, and with 1 how many", ""], ["$avg", "the average", '"$"', 1], ["$min", "the smallest", '"$"', 1], ["$max", "the largest", '"$"', 1], ["$first", "of the first document", '"$"', 1], ["$last", "of the last document", '"$"', 1], ["$push", "all of them, in a list", '"$"', 1], ["$addToSet", "each once, in a list", '"$"', 1]];
const CHOICES: Record<string, string[]> = { whenMatched: ["merge", "replace", "keepExisting", "fail"], whenNotMatched: ["insert", "discard", "fail"] };
const PLACES = new Set(["from", "coll", "into"]), NAMES = new Set(["localField", "connectFromField"]);

export function suggestStep(op: string, text: string, at: number, known: KnownField[], collections: { name: string; kind: string }[], asked: boolean): Suggestions | null {
  if (op === "$match") return suggestMongo(text, at, "filter", known, asked);
  if (op === "$sort") return suggestMongo(text, at, "sort", known, asked);
  if (text.length > 64 * 1024) return null;
  const s = spotAt(text, at);
  if (!s) return null;
  const { token, frames, name } = s, quoted = token?.kind === "text", typed = token ? text.slice(token.from + (quoted ? 1 : 0), at) : "";
  if (!asked && !typed) return null;
  const from = token?.from ?? at, to = token?.to ?? at, colon = s.next?.kind === "mark" && s.next.text === ":", key = frames.at(-1)?.open === "{" ? frames.at(-1)!.key : frames.findLast(f => f.open === "{")?.key ?? null;
  const out: { s: Suggestion; rank: number; order: number }[] = [];
  const add = (label: string, insert: string, note: string, back = 0, kind: Suggestion["kind"] = "keyword"): void => { const rank = fit(label, typed.toLowerCase()); if (rank >= 0) out.push({ s: { label, insert, note, kind, ...(back ? { back } : {}) }, rank, order: out.length }); };
  const plain = known.filter(f => f.path.every(p => !!p && !p.includes(".") && !p.startsWith("$")));
  const fields = (): void => { for (const f of plain) add(`$${f.path.join(".")}`, JSON.stringify(`$${f.path.join(".")}`), f.types.map(typeName).join(" or "), 0, "column"); };
  const places = (): void => { for (const c of collections) if (!(op === "$out" || op === "$merge") || c.kind === "collection") add(c.name, JSON.stringify(c.name), c.kind, 0, c.kind === "view" ? "view" : "table"); };
  if (name) {
    const put = ([n, note, after, back]: Op): void => add(n, colon ? n : `${n}: ${after}`, note, colon ? 0 : back || 0);
    if (frames.length === 1) {
      (WORDS[op] || []).forEach(put);
      if (op === "$project" || op === "$addFields" || op === "$set") for (const f of plain) { const k = keyText(f.path.join(".")); add(f.path.join("."), colon ? k : `${k}: `, f.types.map(typeName).join(" or "), 0, "column"); }
    } else if (!(op === "$lookup" || op === "$facet")) { if (op === "$group" && frames.length === 2 && frames[0]!.key !== "_id") TOTALS.forEach(put); EXPR.forEach(put); }
  } else if (frames.at(-1)?.open !== "(") {
    if (!frames.length) { if (op === "$out" || op === "$merge" || op === "$unionWith") places(); else if (op === "$unset") for (const f of plain) add(f.path.join("."), JSON.stringify(f.path.join(".")), "", 0, "column"); else if (["$unwind", "$replaceWith", "$sortByCount"].includes(op)) fields(); }
    else if (frames.length === 1 && key && PLACES.has(key)) places();
    else if (frames.length === 1 && key && CHOICES[key]) for (const c of CHOICES[key]!) add(c, JSON.stringify(c), "");
    else if (frames.length === 1 && key && NAMES.has(key)) for (const f of plain) add(f.path.join("."), JSON.stringify(f.path.join(".")), f.types.map(typeName).join(" or "), 0, "column");
    else if (key !== "as" && key !== "foreignField" && key !== "connectToField") fields();
  }
  const list = out.sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, 100).map(x => x.s);
  return list.length && !(list.length === 1 && list[0]!.insert === text.slice(from, to)) ? { from, to, list } : null;
}
