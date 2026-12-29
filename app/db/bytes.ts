// The bytes of a value, on their way to the window: all of them for a picture,
// or as many as anybody reads as numbers.
export const PEEK = 4096;
export const bytesAs = (b: Buffer, whole: boolean): { data: string } => ({ data: (whole ? b : b.subarray(0, PEEK)).toString("base64") });
