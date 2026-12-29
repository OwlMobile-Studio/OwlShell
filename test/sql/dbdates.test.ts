import { test } from "node:test";
import assert from "node:assert/strict";
import { choicesOf, dateKind, fitting, monthOf, moved, nowAs, readMoment, withClock, withDay } from "../../app/renderer/src/features/sql/dbdates.ts";
import type { ColumnKind, DbColumn } from "../../app/types/db.ts";

const col = (type: string, over: Partial<DbColumn> = {}): DbColumn => ({ name: "c", type, kind: "other" as ColumnKind, key: false, nullable: false, ...over });
const DAY = { y: 2024, m: 2, d: 29 };

test("which columns have a date or a time", () => {
  const of = (...t: string[]) => t.map(x => dateKind(col(x)));
  assert.deepEqual(of("date", "datetime", "datetime(6)", "timestamp", "timestamp(3) without time zone", "timestamp with time zone"), ["date", ...Array(5).fill("datetime")]);
  assert.deepEqual(of("time", "time(6)", "time without time zone", "time(3) with time zone"), Array(4).fill("time"));
  assert.deepEqual(of("date[]", "daterange", "interval", "year", "tstzrange", "timestamp with time zone[]"), Array(6).fill(null));
  assert.equal(dateKind(col("date", { kind: "text" })), null);
});
test("only what was picked changes", () => {
  assert.equal(withDay("2026-12-26 14:05:09.123456+05:30", "datetime", DAY), "2024-02-29 14:05:09.123456+05:30");
  assert.equal(withDay("2026-12-26T14:05Z", "datetime", DAY), "2024-02-29T14:05:00Z");
  assert.equal(withClock("2026-12-26 14:05:09.5+00", "datetime", { h: 7, mi: 0, s: 1 }), "2026-12-26 07:00:01.5+00");
  assert.equal(withClock("10:00:00.25-08", "time", { h: 23, mi: 59, s: 0 }), "23:59:00.25-08");
  assert.equal(withDay("2026-12-26", "date", DAY), "2024-02-29");
  assert.equal(withDay("", "datetime", DAY), "2024-02-29 00:00:00");
  assert.equal(withClock("", "datetime", { h: 1, mi: 2, s: 3 }, new Date(2026, 11, 26)), "2026-12-26 01:02:03");
  assert.equal(withDay("0044-03-15", "date", { y: 44, m: 3, d: 16 }), "0044-03-16");
});
test("what it cannot read is not guessed", () => {
  for (const t of ["", "infinity", "-infinity", "0044-03-15 BC", "0000-00-00 00:00:00", "2026-02-29", "2026-13-01", "-12:00:00", "300:00:00", "24:00:00", "2026-12-26 ", "2026-12-26 14", "2026-12-26x", "2026-12-26 14:05 nonsense"].filter(t => t.trim() !== "2026-12-26"))
    assert.equal(readMoment(t), null, t);
  assert.deepEqual(readMoment("2024-02-29")?.day, DAY);
});
test("now, with a zone only where there is one", () => {
  const now = new Date(2026, 11, 6, 4, 5, 9, 700);
  assert.equal(nowAs("date", "date", now), "2026-12-06");
  assert.equal(nowAs("datetime", "datetime(6)", now), "2026-12-06 04:05:09");
  assert.equal(nowAs("time", "time without time zone", now), "04:05:09");
  const z = nowAs("datetime", "timestamp with time zone", now);
  assert.match(z, /^2026-12-06 04:05:09[+-]\d\d:\d\d$/);
  assert.equal(new Date(z.replace(" ", "T")).getTime(), now.getTime() - 700);
});
test("a month is six weeks from a Monday", () => {
  const feb = monthOf(2024, 2);
  assert.deepEqual([feb.length, feb[0], feb[3], feb[31], feb[32]], [42, { y: 2024, m: 1, d: 29 }, { y: 2024, m: 2, d: 1 }, DAY, { y: 2024, m: 3, d: 1 }]);
  assert.deepEqual(monthOf(2026, 6)[0], { y: 2026, m: 6, d: 1 });             // begins on one
  assert.deepEqual([moved(2026, 12, 1), moved(2026, 1, -1), moved(2026, 5, 12), moved(1, 1, -1)], [{ y: 2027, m: 1 }, { y: 2025, m: 12 }, { y: 2027, m: 5 }, { y: 1, m: 1 }]);
});
test("the few values there are", () => {
  assert.deepEqual(choicesOf(col("boolean", { nullable: true })), ["true", "false", null]);
  assert.deepEqual(choicesOf(col("tinyint(1)", { kind: "number" })), ["1", "0"]);
  assert.deepEqual(choicesOf(col("mood", { values: ["ok", ""] })), ["ok", ""]);
  assert.deepEqual([col("tinyint(4)"), col("boolean[]"), col("text"), col("set('a')")].map(choicesOf), [null, null, null, null]);
  const all = ["reopened", "open", "Opening", "paid", null];
  assert.equal(fitting(all, null), all);
  assert.deepEqual(fitting(all, "open"), ["open", "Opening", "reopened"]);
  assert.deepEqual(fitting(all, "2"), []);
});
