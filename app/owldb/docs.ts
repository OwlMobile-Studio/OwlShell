// The same tools for MongoDB: what each gives for collections, fields and documents.
// Pure. Who may do what is decided in index.ts.
import type { DocField, DocFields, DocIndex, DocObject, DocSql, Typed } from "../types/db.ts";

const MOST = 500;
export const WAYS = `What to write, one of these:
  SELECT in SQL, from one collection: WHERE, GROUP BY, HAVING, ORDER BY, LIMIT. No joins, no subqueries.
  db.orders.find({ total: { $gt: 50 } }, { name: 1 }).sort({ total: -1 }).limit(20)
  db.orders.aggregate([{ $match: { ... } }, { $group: { ... } }]), with $lookup for another collection
Dates are ISODate("2026-01-31"), keys are often ObjectId("..."). There is no $$NOW in a filter without $expr. JavaScript does not run.`;

export const collections = (all: DocObject[]): string => (all.length ? all.map(c => `${c.name}${c.kind === "view" ? " (view)" : c.kind === "timeseries" ? " (time series)" : ""}`).join("\n") : "There are no collections.");
const nameOf = (f: DocField): string => { const p = f.path.join("."); return f.path.some(x => /[.\s"]/.test(x)) ? JSON.stringify(f.path) : p; };
// Never the values that were seen: with write alone, none leaves this computer.
export function describe(o: DocObject, f: DocFields, indexes: DocIndex[]): string {
  const share = (x: DocField): string => (x.n >= x.of ? "in all" : `in ${Math.max(1, Math.min(99, Math.round(x.n / x.of * 100)))}%`);
  return [`${o.kind === "view" ? "View" : o.kind === "timeseries" ? "Time series" : "Collection"} ${o.name}`,
    f.docs ? `Fields, as ${f.docs} documents have them. One below another is in ${f.docs === 1 ? "it" : "a share of those that have the one above"}.` : "It is empty.",
    ...f.fields.slice(0, MOST).map(x => `  ${nameOf(x)}  ${x.types.map(t => t.t).join(" or ")}  ${share(x)}`),
    ...(f.more || f.fields.length > MOST ? ["  and more"] : []),
    ...(indexes.length ? ["Indexes", ...indexes.map(i => `  ${i.name}  (${i.keys.map(k => `${k.name}: ${k.way}`).join(", ")})${i.unique ? "  unique" : ""}${i.partial ? "  only for some documents" : ""}`)] : [])].join("\n");
}
// A mistake with its place, so that it can be put right.
export function place(sql: string, t: Typed | undefined): string {
  if (!t) return "";
  if (t.part === "step") return `Step ${(t.step || 0) + 1}: `;
  if (t.part !== "sql" || t.at < 0) return "";
  const b = sql.slice(0, t.at).split("\n");
  return `Line ${b.length}, character ${b.at(-1)!.length + 1}: `;
}
export const notes = (t: Pick<DocSql, "notes">): string => t.notes.map(n => `\nNote: ${n}`).join("");
