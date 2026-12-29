// A part of the driver that it uses itself and does not write down. See db/docraw.ts.
declare module "mongodb/lib/cmap/commands.js" {
  export class DocumentSequence {
    constructor(field: string);
    push(document: object, bytes: Uint8Array): number;
    toBin(): Uint8Array;
  }
}
