// The steps of an aggregation, as the window has them: what there is to choose, and
// the text they are kept as.
import type { DocNode, DocSql, DocStep, DocSteps } from "../../../../types/db.ts";
import { keyText } from "./docs.ts";

// What it does, and what a new one begins with.
export const STAGES: Record<string, [note: string, text: string]> = {
  $match: ["Keep only some documents", "{  }"],
  $group: ["Put together, and count or add up", '{\n  _id: "$",\n  count: { $sum: 1 }\n}'],
  $sort: ["Put in order", "{ count: -1 }"],
  $project: ["Choose and make fields", "{ name: 1 }"],
  $addFields: ["Add fields, and keep the rest", "{  }"],
  $lookup: ["Bring in documents of another collection", '{\n  from: "",\n  localField: "",\n  foreignField: "_id",\n  as: "found"\n}'],
  $unwind: ["One document for each item of a list", '"$"'],
  $limit: ["Only the first few", "10"],
  $skip: ["Leave out the first few", "10"],
  $count: ["Only how many there are", '"total"'],
  $out: ["Write it to a collection, in place of what is there", '""'],
  $merge: ["Write it into a collection, beside what is there", '{\n  into: "",\n  whenMatched: "merge",\n  whenNotMatched: "insert"\n}'],
};
// These do not get a button of their own.
export const MORE: Record<string, [note: string, text: string]> = {
  $set: ["Add fields, and keep the rest", "{  }"], $unset: ["Leave out fields", '""'], $replaceWith: ["Make something in it the document", '"$"'], $sortByCount: ["Count each value, the most first", '"$"'],
  $sample: ["Some by chance", "{ size: 10 }"], $bucket: ["Put together by ranges", '{\n  groupBy: "$",\n  boundaries: [0, 100],\n  default: "other"\n}'], $bucketAuto: ["Put together in so many ranges", '{ groupBy: "$", buckets: 4 }'],
  $facet: ["Several ways at once", "{\n  one: [{ $count: \"n\" }]\n}"], $unionWith: ["Add the documents of another collection", '{ coll: "" }'], $graphLookup: ["Follow from one to the next", '{\n  from: "",\n  startWith: "$",\n  connectFromField: "",\n  connectToField: "_id",\n  as: "found"\n}'],
};
export const isWrite = (op: string): boolean => op === "$out" || op === "$merge";
export const noteOf = (op: string): string => (STAGES[op] || MORE[op])?.[0] || "";
const begins = (op: string): string => (STAGES[op] || MORE[op])?.[1] ?? "{  }";
export const newStep = (op: string): DocStep => ({ op, text: begins(op) });
// What you typed stays, unless it is what the other one began with.
export const changeOp = (s: DocStep, op: string): DocStep => ({ ...s, op, text: !s.text.trim() || s.text === begins(s.op) ? begins(op) : s.text });

export function readBody(text: string): DocSteps {
  try {
    const x = JSON.parse(text) as Partial<DocSteps> | null, all = Array.isArray(x?.steps) ? x.steps : [];
    return { collection: typeof x?.collection === "string" ? x.collection : "", steps: all.filter(s => typeof s?.op === "string" && typeof s.text === "string").map(s => ({ op: s.op, text: s.text, ...(s.off ? { off: true as const } : {}) })) };
  } catch { return { collection: "", steps: [] }; }
}
export const bodyText = (b: DocSteps): string => JSON.stringify({ collection: b.collection, steps: b.steps });

// A document of a sample on a few lines, as you would type it.
export function nodeText(v: DocNode, deep = 0): string {
  if (!v.kids) return v.t === "string" ? `${JSON.stringify(v.text)}${v.cut ? "\u2026" : ""}` : `${v.text}${v.cut ? "\u2026" : ""}`;
  const more = v.kids.length < (v.size || 0) ? ["\u2026"] : [], list = v.t === "array", parts = [...v.kids.map(k => `${list ? "" : `${keyText(k.name)}: `}${nodeText(k.value, deep + 1)}`), ...more];
  if (!parts.length) return list ? "[]" : "{}";
  return deep || list ? `${list ? "[" : "{ "}${parts.join(", ")}${list ? "]" : " }"}` : `{\n  ${parts.join(",\n  ")}\n}`;
}

// For an agent, also when one of them cannot be read.
export const shownSteps = (b: DocSteps): string => [`Collection: ${b.collection || "none yet"}`, ...b.steps.map((s, i) => `Step ${i + 1}${s.off ? ", switched off" : ""}: { ${s.op}: ${s.text} }`), ...(b.steps.length ? [] : ["No steps yet."])].join("\n");
// A find as steps.
export const stepsFrom = (d: DocSql): DocStep[] => d.steps || [["$match", d.filter], ["$sort", d.sort], ["$skip", d.skip ? String(d.skip) : ""], ["$limit", d.limit === null ? "" : String(d.limit)], ["$project", d.fields]]
  .flatMap(([op, text]) => (text!.trim() && !/^\{\s*\}$/.test(text!) ? [{ op: op!, text: text! }] : []));
