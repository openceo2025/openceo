import assert from "node:assert/strict";
import test from "node:test";

import { parseLimitReset, restAfterLimit } from "./limit.ts";
import { isRestNote } from "./records.ts";

const EARLY = "2026-12-20T19:00:00.000Z"; // Dec 21, 04:00 in Tokyo.
const tokyo = (time: string) => `resets ${time} (Asia/Tokyo)`;
const newYork = (time: string) => `resets ${time} (America/New_York)`;

for (const [label, text, now, expected] of [
  ["an hour", `Warning: ${tokyo("5am")}.`, EARLY, "2026-12-20T20:00Z"],
  [
    "minutes, any case",
    "RESETS 11:50AM (aSiA/tOkYo)",
    EARLY,
    "2026-12-21T02:50Z",
  ],
  ["a date", `Plan ${tokyo("Dec 22, 11am")}.`, EARLY, "2026-12-22T02:00Z"],
  [
    "the notice as it comes",
    "You've hit your session limit · resets 6pm (Asia/Tokyo)",
    "2026-10-19T12:00Z",
    "2026-10-20T09:00Z",
  ],
  ["past today", tokyo("5am"), "2026-12-20T21:00Z", "2026-12-21T20:00Z"],
  ["exactly now", tokyo("5am"), "2026-12-20T20:00Z", "2026-12-21T20:00Z"],
  ["midnight", tokyo("12am"), EARLY, "2026-12-21T15:00Z"],
  ["noon", tokyo("12pm"), EARLY, "2026-12-21T03:00Z"],
  [
    "over the new year",
    tokyo("Jan 2, 5am"),
    "2026-12-30T00:00Z",
    "2027-01-01T20:00Z",
  ],
  ["a date gone by", tokyo("Dec 19, 11am"), EARLY, null],
  ["eight days off", tokyo("Dec 29, 4am"), EARLY, "2026-12-28T19:00Z"],
  ["over eight days off", tokyo("Dec 29, 4:01am"), EARLY, null],
  ["no such date", tokyo("Feb 30, 1pm"), "2027-02-26T00:00Z", null],
  ["no such month", tokyo("Foo 22, 1pm"), EARLY, null],
  ["13pm", tokyo("13pm"), EARLY, null],
  ["0am", tokyo("0am"), EARLY, null],
  ["no such minute", tokyo("10:60am"), EARLY, null],
  ["no such zone", "resets 5am (Never/Here)", EARLY, null],
  ["no zone", "resets 5am", EARLY, null],
  ["no time at all", "You've hit your session limit", EARLY, null],
  ["no valid now", tokyo("5am"), "not a time", null],
  [
    "before clocks go forward",
    newYork("5am"),
    "2026-03-07T06:00Z",
    "2026-03-07T10:00Z",
  ],
  [
    "after clocks go forward",
    newYork("5am"),
    "2026-03-08T06:00Z",
    "2026-03-08T09:00Z",
  ],
  [
    "a time skipped",
    newYork("2:30am"),
    "2026-03-08T06:00Z",
    "2026-03-08T07:30Z",
  ],
  [
    "a time read twice, first",
    newYork("1:30am"),
    "2026-11-01T04:00Z",
    "2026-11-01T05:30Z",
  ],
  [
    "a time read twice, second",
    newYork("1:30am"),
    "2026-11-01T05:45Z",
    "2026-11-01T06:30Z",
  ],
] as const) {
  test(`CO-226 a limit notice's reset time: ${label}`, () => {
    assert.equal(
      parseLimitReset(text, new Date(now)),
      expected && new Date(expected).toISOString(),
    );
  });
}

test("CO-226 a rest lasts until a time still to come, and otherwise a while that counts as a try", () => {
  const now = new Date(EARLY);
  const rest = (resetAt: string | null) =>
    restAfterLimit({ resetAt, now, fallbackMs: 5_000, marginMs: 1_234 });
  assert.deepEqual(rest("2026-12-20T20:00:00.000Z"), {
    until: "2026-12-20T20:00:01.234Z",
    countsAsTry: false,
  });
  for (const none of [null, "bad", "2026-12-20T18:00:00.000Z", EARLY]) {
    assert.deepEqual(rest(none), {
      until: "2026-12-20T19:00:05.000Z",
      countsAsTry: true,
    });
  }
});

test("CO-226 a rest note may say its time is known and which model stopped, or neither", () => {
  const old = { window: "plan-limit-hit", until: "", at: EARLY, checks: 0 };
  assert.equal(isRestNote(old), true);
  assert.equal(isRestNote({ ...old, known: true, model: "fable" }), true);
  assert.equal(isRestNote({ ...old, model: "" }), true);
  assert.equal(isRestNote({ ...old, known: "true" }), false);
  assert.equal(isRestNote({ ...old, model: 5 }), false);
  assert.equal(isRestNote({ ...old, checks: -1 }), false);
});
