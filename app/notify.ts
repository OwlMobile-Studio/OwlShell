// Desktop notifications: an agent in a tab you are not looking at finished.
// See docs/notifications.md.
//
// The renderer decides when, since only it knows which tab is on screen.
// This decides how: plain short text, at most one per tab every few seconds,
// and a click that does nothing but bring that tab forward.

import type { Notification } from "electron";
import type { Toast } from "./types/ipc.ts";

const EVERY_MS = 5000;
const MAX = 100;

// No control characters, no markup, one line, and short. A tab's name can be
// set by the program in it, so it is text from outside like any other.
export const clean = (s: unknown): string => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
  .replace(/[<>&]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX);

interface Options {
  Notification?: typeof Notification;
  onClick: (key: string) => void;
  onToast?: (toast: Toast) => void;
  now?: () => number;
}

export class Notifier {
  Notification: Options["Notification"];
  onClick: (key: string) => void;
  onToast: (toast: Toast) => void;
  now: () => number;
  last = new Map<string, number>();            // tab key -> when its last one was shown
  shown = new Map<string, Notification>();     // tab key -> the one on screen, replaced by the next

  constructor({ Notification, onClick, onToast = () => {}, now = Date.now }: Options) {
    this.onToast = onToast;
    this.Notification = Notification;
    this.onClick = onClick;
    this.now = now;
  }

  // { key, title, body } from the renderer. Returns whether the desktop
  // was given one.
  // With the window in front the toast is enough. Locked, the desktop is told
  // that something finished and not what: the toast waits behind the lock.
  show(job: Partial<Record<keyof Toast, unknown>> | null | undefined, inFront = false, locked = false, whenLocked = "Task complete!"): boolean {
    const key = clean(job?.key);
    if (!key) return false;
    const at = this.now();
    if (at - (this.last.get(key) ?? -Infinity) < EVERY_MS) return false;
    this.last.set(key, at);
    const title = clean(job?.title) || "OwlShell", body = clean(job?.body);

    this.onToast({ key, title, body });
    this.shown.get(key)?.close();
    if ((inFront && !locked) || !this.Notification?.isSupported?.()) return false;
    const n = new this.Notification({ title: locked ? `OwlShell: ${whenLocked}` : title,
                                      body: locked ? "" : body, silent: false });
    n.on("click", () => this.onClick(key));
    n.on("close", () => { if (this.shown.get(key) === n) this.shown.delete(key); });
    this.shown.set(key, n);
    n.show();
    return true;
  }

  forget(key: string): void { this.last.delete(key); this.shown.get(key)?.close(); this.shown.delete(key); }
}
