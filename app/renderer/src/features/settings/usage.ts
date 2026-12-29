// What a usage bar shows, apart from drawing it.
import type { UsageAccount } from "../../../../types/ipc.ts";

// The bar is for whichever limit is closest to running out.
export const fullest = (windows: UsageAccount["windows"]) => windows.reduce((a, b) => (b.used > a.used ? b : a));

export const level = (used: number): "full" | "warn" | "" => (used >= 90 ? "full" : used >= 75 ? "warn" : "");

const time = (at: number, now: number) => new Date(at).toLocaleString([], {
  ...(new Date(at).toDateString() === new Date(now).toDateString() ? {} : { weekday: "short", month: "short", day: "numeric" }),
  hour: "numeric", minute: "2-digit",
});

export function details(a: UsageAccount, now = Date.now()): string {
  return [a.name,
    ...a.windows.map(w => `${w.label}: ${w.used}% used${w.resets ? `, resets ${time(w.resets, now)}` : ""}`),
    `${a.failed ? "Could not refresh. From" : "As of"} ${time(a.at ?? now, now)}. Click to refresh.`].join("\n");
}
