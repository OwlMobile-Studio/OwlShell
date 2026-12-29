// Documents as their bytes, to be sent on without taking them apart. What the driver
// makes of a document cannot hold everything: two fields with the same name, or text
// that is not UTF-8, would be lost. So they go in the way the driver sends its own large
// writes, a list of documents behind the command. It has no public name for that, which
// is why nothing but this file uses it, and test/mongodb/doccopy.test.ts looks at what it sends.
/// <reference path="../types/mongodb-inside.d.ts" />
import { DocumentSequence } from "mongodb/lib/cmap/commands.js";
import { BSON } from "mongodb";

const INT = 4;
// Many as one, for the way between two processes. Each says its own length.
export function join(docs: Uint8Array[]): Uint8Array { return Uint8Array.from(Buffer.concat(docs)); }
export function split(all: Uint8Array): Buffer[] {
  const b = Buffer.from(all.buffer, all.byteOffset, all.byteLength), out: Buffer[] = [];
  for (let at = 0; at < b.length;) {
    const n = at + INT <= b.length ? b.readInt32LE(at) : 0;
    if (n < 5 || at + n > b.length || b[at + n - 1] !== 0) throw new Error("The documents did not arrive whole.");
    out.push(b.subarray(at, at += n));
  }
  return out;
}
// A command can be given this in the place of a list. Once: the driver takes it out.
export function listOf(field: "documents" | "updates", docs: Uint8Array[]): DocumentSequence {
  const s = new DocumentSequence(field);
  for (const d of docs) s.push({}, d);
  return s;
}

const element = (type: number, name: string, value: Uint8Array): Buffer => Buffer.concat([Buffer.from([type]), Buffer.from(`${name}\0`), value]);
function doc(...parts: Uint8Array[]): Buffer {
  const b = Buffer.concat([Buffer.alloc(INT), ...parts, Buffer.alloc(1)]);
  b.writeInt32LE(b.length);
  return b;
}
// { q: { _id }, u: the document, upsert: true }
export function putInPlace(d: Buffer): Buffer {
  for (const [type, at, long, from, size] of BSON.onDemand.parseToElements(d)) {
    if (d.toString("latin1", at, at + long) === "_id") return doc(element(3, "q", doc(element(type, "_id", d.subarray(from, from + size)))), element(3, "u", d), element(8, "upsert", Buffer.from([1])));
  }
  throw new Error("A document has no _id, so there is nothing to find it by.");
}
