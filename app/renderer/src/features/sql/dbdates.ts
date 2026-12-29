// Dates and times as a database writes them, for the picker. The text is what
// counts: only the part that was picked changes, and the rest of it, such as
// millionths of a second and the time zone, stays letter for letter.
import type { DbColumn } from "../../../../types/db.ts";

export type DateKind = "date" | "time" | "datetime";
export function dateKind(c: Pick<DbColumn, "type" | "kind">): DateKind | null {
  if (c.kind !== "other") return null;
  const m = /^(date|datetime|timestamp|time)( ?\(\d\))?( with(out)? time zone)?$/i.exec(c.type)?.[1].toLowerCase();
  return !m ? null : m === "date" || m === "time" ? m : "datetime";
}
const zoned = (type: string): boolean => /with time zone/i.test(type);

export interface Day { y: number; m: number; d: number }
export interface Clock { h: number; mi: number; s: number }
export interface Moment { day: Day | null; clock: Clock | null; frac: string; zone: string; between: string }
const DAY = /^(\d{4,6})-(\d\d)-(\d\d)/, CLOCK = /^(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?/, ZONE = /^ ?(?:Z|[+-]\d\d(?::?\d\d(?::\d\d)?)?)$/i;
const daysIn = (y: number, m: number): number => { const d = new Date(0); d.setUTCFullYear(y, m, 0); return d.getUTCDate(); };

// Or null: infinity, a year before Christ, 0000-00-00, 300 hours, half a date.
export function readMoment(text: string): Moment | null {
  let rest = text.trim(), day: Day | null = null, clock: Clock | null = null, frac = "", between = " ";
  const d = DAY.exec(rest);
  if (d) {
    day = { y: Number(d[1]), m: Number(d[2]), d: Number(d[3]) };
    if (day.m < 1 || day.m > 12 || day.d < 1 || day.d > daysIn(day.y, day.m)) return null;
    rest = rest.slice(d[0].length);
    if (!rest) return { day, clock, frac, zone: "", between };
    if (!/^[ T]\d/.test(rest)) return null;
    between = rest[0];
    rest = rest.slice(1);
  }
  const c = CLOCK.exec(rest);
  if (!c) return null;
  clock = { h: Number(c[1]), mi: Number(c[2]), s: Number(c[3] || 0) };
  frac = c[4] || "";
  if (clock.h > 23 || clock.mi > 59 || clock.s > 59) return null;
  const zone = rest.slice(c[0].length);
  return zone && !ZONE.test(zone) ? null : { day, clock, frac, zone, between };
}
const two = (n: number): string => String(n).padStart(2, "0");
const sayDay = ({ y, m, d }: Day): string => `${String(y).padStart(4, "0")}-${two(m)}-${two(d)}`;
const sayClock = ({ h, mi, s }: Clock): string => `${two(h)}:${two(mi)}:${two(s)}`;
export const dayOf = (now: Date): Day => ({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });

function write(kind: DateKind, day: Day, clock: Clock, had: Moment | null): string {
  if (kind === "date") return sayDay(day);
  const time = `${sayClock(clock)}${had?.frac || ""}${had?.zone || ""}`;
  return kind === "time" ? time : `${sayDay(day)}${had?.between || " "}${time}`;
}
const MIDNIGHT: Clock = { h: 0, mi: 0, s: 0 };
export const withDay = (text: string, kind: DateKind, day: Day): string => { const had = readMoment(text); return write(kind, day, had?.clock || MIDNIGHT, had); };
export const withClock = (text: string, kind: DateKind, clock: Clock, now = new Date()): string => { const had = readMoment(text); return write(kind, had?.day || dayOf(now), clock, had); };
// By the clock of this computer, which only a type with a zone can be told.
export function nowAs(kind: DateKind, type: string, now = new Date()): string {
  const off = -now.getTimezoneOffset(), zone = zoned(type) ? `${off < 0 ? "-" : "+"}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}` : "";
  return write(kind, dayOf(now), { h: now.getHours(), mi: now.getMinutes(), s: now.getSeconds() }, zone ? { day: null, clock: null, frac: "", zone, between: " " } : null);
}

// Six weeks from a Monday, so the picker is as high in every month.
export function monthOf(y: number, m: number): Day[] {
  const first = new Date(0);
  first.setUTCFullYear(y, m - 1, 1);
  const back = (first.getUTCDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => { const d = new Date(first); d.setUTCDate(1 - back + i); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; });
}
export function moved(y: number, m: number, by: number): { y: number; m: number } {
  const n = Math.max(12, Math.min(y * 12 + m - 1 + by, 9999 * 12 + 11));
  return { y: Math.floor(n / 12), m: n % 12 + 1 };
}

// ---- one of a few ------------------------------------------------------------
// What a column can hold, when that is few. tinyint(1) is how MySQL and MariaDB
// write a boolean, but it takes other numbers too, so any can still be typed.
export function choicesOf(c: DbColumn): (string | null)[] | null {
  const all = c.values?.length ? c.values : /^bool(ean)?$/i.test(c.type) ? ["true", "false"] : /^tinyint\(1\)( unsigned)?$/i.test(c.type) ? ["1", "0"] : null;
  return all && (c.nullable ? [...all, null] : all);
}
// All of them until you type, and then the ones that have it. The first that
// begins with it goes first.
export function fitting(all: (string | null)[], typed: string | null): (string | null)[] {
  if (!typed) return all;
  const t = typed.toLowerCase(), has = all.filter((v): v is string => !!v && v.toLowerCase().includes(t));
  const rank = (v: string) => (v === typed ? 0 : v.toLowerCase() === t ? 1 : v.toLowerCase().startsWith(t) ? 2 : 3);
  return has.sort((a, b) => rank(a) - rank(b));
}
