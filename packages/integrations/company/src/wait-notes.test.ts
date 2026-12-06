import assert from "node:assert/strict";
import test from "node:test";

import type { TurnView } from "./types.ts";
import {
  WAIT_KEPT_MS,
  WAIT_OVERDUE_MS,
  expiredWaitNotes,
  waitStaleness,
} from "./wait-notes.ts";

/** When what somebody said they wait for may be out of date (CO-108). */

const NOTED = "2026-11-07T11:33:53.000Z";

const turn = (over: Partial<TurnView>): TurnView =>
  ({
    id: "t1",
    employeeId: "e1",
    status: "completed",
    said: "状況は？",
    reply: "進めています。",
    error: "",
    startedAt: "2026-11-07T15:14:00.000Z",
    finishedAt: "2026-11-07T15:15:00.000Z",
    runId: null,
    ...over,
  }) as TurnView;

const now = new Date("2026-11-08T00:00:00.000Z");

test("a talk or work of theirs that ended after the wait was written makes it out of date", () => {
  const note = { at: NOTED, nextCheck: "" };
  assert.equal(waitStaleness(note, [turn({})], now), "later");
  assert.equal(
    waitStaleness(note, [turn({ from: "e9", projectId: "p1" })], now),
    "later",
    "work a leader gave them is their own work",
  );
  assert.equal(waitStaleness(note, [turn({ status: "failed" })], now), "later");
});

test("the talk that wrote it, one still running, and a colleague's question leave it as it was", () => {
  const note = { at: NOTED, nextCheck: "" };
  assert.equal(
    waitStaleness(
      note,
      [turn({ startedAt: "2026-11-07T11:30:00.000Z" }), null],
      now,
    ),
    null,
    "written during that talk",
  );
  assert.equal(
    waitStaleness(note, [turn({ status: "running", finishedAt: null })], now),
    null,
  );
  assert.equal(waitStaleness(note, [turn({ from: "e9" })], now), null);
  assert.equal(
    waitStaleness({ at: "not a time", nextCheck: "" }, [turn({})], now),
    null,
  );
});

test("a next check more than an hour past makes it out of date", () => {
  const next = "2026-11-07T22:00:00.000Z";
  const note = { at: NOTED, nextCheck: next };
  const at = (ms: number) => new Date(Date.parse(next) + ms);
  assert.equal(waitStaleness(note, [], at(WAIT_OVERDUE_MS)), null);
  assert.equal(waitStaleness(note, [], at(WAIT_OVERDUE_MS + 1)), "overdue");
  assert.equal(
    waitStaleness(
      { at: NOTED, nextCheck: "2026-11-07T10:00:00.000Z" },
      [],
      now,
    ),
    null,
    "a next check before it was written says nothing",
  );
});

test("a month is 30 days: a note written exactly 30 days ago stays, a moment more is removed", () => {
  const notes = { e1: { at: NOTED } };
  const after = (ms: number) => new Date(Date.parse(NOTED) + ms);
  assert.equal(WAIT_KEPT_MS, 30 * 24 * 60 * 60 * 1000);
  assert.deepEqual(expiredWaitNotes(notes, after(WAIT_KEPT_MS)), []);
  assert.deepEqual(expiredWaitNotes(notes, after(WAIT_KEPT_MS + 1)), ["e1"]);
  assert.deepEqual(
    expiredWaitNotes(notes, after(29 * 24 * 60 * 60 * 1000)),
    [],
  );
});

test("only the notes over a month old are removed; others and a time that does not read stay", () => {
  const now = new Date(Date.parse(NOTED) + WAIT_KEPT_MS + 1);
  assert.deepEqual(
    expiredWaitNotes(
      {
        old: { at: NOTED },
        // Written again a day later: the count starts from then.
        again: { at: new Date(Date.parse(NOTED) + 86_400_000).toISOString() },
        broken: { at: "いつか" },
      },
      now,
    ),
    ["old"],
  );
});
