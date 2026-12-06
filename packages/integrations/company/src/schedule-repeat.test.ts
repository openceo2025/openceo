import assert from "node:assert/strict";
import test from "node:test";
import {
  catchUpMs,
  clockIn,
  dayIn,
  isRepeat,
  nextAt,
  readRepeat,
  repeatText,
} from "./schedule-repeat.ts";

test("reads how often as people write it in a table or a request (ADR 0109)", () => {
  const read = (words: string) => {
    const repeat = readRepeat(words);
    return repeat ? repeatText(repeat) : null;
  };
  assert.equal(read("毎日 21:00"), "毎日 21:00");
  assert.equal(read("毎日21時"), "毎日 21:00");
  assert.equal(read("毎日 ２１：００ に最大20本"), "毎日 21:00");
  assert.equal(read("毎晩9時"), "毎日 21:00");
  assert.equal(read("毎朝7時半"), "毎日 07:30");
  assert.equal(read("毎日 午後9時15分"), "毎日 21:15");
  assert.equal(read("平日 9:00"), "平日 09:00");
  assert.equal(read("土日 10時"), "土日 10:00");
  assert.equal(read("毎週月曜 9:00"), "毎週 月 09:00");
  assert.equal(read("毎週月曜日 9:00"), "毎週 月 09:00");
  assert.equal(read("毎週日曜 10時"), "毎週 日 10:00");
  assert.equal(read("毎週月・水・金 9時"), "毎週 月・水・金 09:00");
  assert.equal(read("月曜と木曜の21時"), "毎週 月・木 21:00");
  assert.equal(read("月水金 8:30"), "毎週 月・水・金 08:30");
  assert.equal(read("3時間ごと"), "3時間ごと");
  assert.equal(read("6時間おき"), "6時間ごと");
  assert.equal(read("毎時"), "1時間ごと");
  assert.equal(read("every day 21:00"), "毎日 21:00");
  assert.equal(read("daily 9:00 pm"), "毎日 21:00");
});

test("words it cannot tell are not read, and two times are never cut to one", () => {
  for (const words of [
    "",
    "毎日",
    "毎日最大20本",
    "週1回くらい",
    "毎週 21:00",
    "毎日 9:00 と 21:00",
    "2026-11-05 21:00",
    "必要なとき",
    "毎日 24時",
    "200時間ごと",
  ])
    assert.equal(readRepeat(words), null, words);
});

test("only well-formed repeats are kept", () => {
  assert.ok(isRepeat({ every: "day", time: "21:00" }));
  assert.ok(isRepeat({ every: "week", days: [1, 3], time: "09:00" }));
  assert.ok(isRepeat({ every: "hours", hours: 3 }));
  for (const bad of [
    null,
    { every: "day", time: "9:00" },
    { every: "day", time: "25:00" },
    { every: "week", days: [], time: "09:00" },
    { every: "week", days: [7], time: "09:00" },
    { every: "week", days: [1, 1], time: "09:00" },
    { every: "hours", hours: 0 },
    { every: "hours", hours: 1.5 },
    { every: "minutes", minutes: 1 },
  ])
    assert.equal(isRepeat(bad), false, JSON.stringify(bad));
});

test("the next time is on the owner's clock, whatever the server's is", () => {
  const zone = "Asia/Tokyo";
  // 2026-11-05 10:00 in Japan is 01:00 UTC.
  const morning = new Date("2026-11-05T01:00:00.000Z");
  assert.equal(
    nextAt({ every: "day", time: "21:00" }, morning, zone).toISOString(),
    "2026-11-05T12:00:00.000Z",
  );
  // Just after 21:00 in Japan, it is tomorrow's.
  assert.equal(
    nextAt(
      { every: "day", time: "21:00" },
      new Date("2026-11-05T12:00:00.000Z"),
      zone,
    ).toISOString(),
    "2026-11-06T12:00:00.000Z",
  );
  // 2026-11-05 is a Thursday: the next Monday 9:00 is the 9th.
  assert.equal(
    nextAt(
      { every: "week", days: [1], time: "09:00" },
      morning,
      zone,
    ).toISOString(),
    "2026-11-09T00:00:00.000Z",
  );
  // Weekdays after Friday evening skip to Monday.
  assert.equal(
    nextAt(
      { every: "week", days: [1, 2, 3, 4, 5], time: "09:00" },
      new Date("2026-11-06T12:00:00.000Z"),
      zone,
    ).toISOString(),
    "2026-11-09T00:00:00.000Z",
  );
  // A zone with summer time keeps the wall clock.
  assert.equal(
    nextAt(
      { every: "day", time: "09:00" },
      new Date("2026-03-07T20:00:00.000Z"),
      "America/New_York",
    ).toISOString(),
    "2026-03-08T13:00:00.000Z",
  );
  // Every few hours keeps its beat from when it was set.
  const set = new Date("2026-11-05T01:00:00.000Z");
  assert.equal(
    nextAt(
      { every: "hours", hours: 3 },
      new Date("2026-11-05T05:30:00.000Z"),
      zone,
      set,
    ).toISOString(),
    "2026-11-05T07:00:00.000Z",
  );
});

test("a missed time is worth doing late for half a day at most", () => {
  assert.equal(catchUpMs({ every: "day", time: "21:00" }), 12 * 3600_000);
  assert.equal(
    catchUpMs({ every: "week", days: [1], time: "09:00" }),
    12 * 3600_000,
  );
  assert.equal(catchUpMs({ every: "hours", hours: 3 }), 1.5 * 3600_000);
  assert.equal(catchUpMs({ every: "hours", hours: 48 }), 12 * 3600_000);
});

test("days and clocks are read in the owner's zone", () => {
  const late = new Date("2026-11-05T16:30:00.000Z");
  assert.equal(dayIn(late, "Asia/Tokyo"), "2026-11-06");
  assert.equal(dayIn(late, "UTC"), "2026-11-05");
  assert.equal(clockIn(late, "Asia/Tokyo"), "11/06 01:30");
});
