// What was thrown can be anything at all, so its parts are asked for here.
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const codeOf = (e: unknown): unknown => (e instanceof Error && "code" in e ? e.code : undefined);

// The code of a transfer stopped by whoever started it, whatever
// its message goes on to say. It is what crosses from the worker, and what ipc/servers.ts tells it by.
export const STOPPED = "STOPPED";
