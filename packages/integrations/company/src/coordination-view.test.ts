import assert from "node:assert/strict";
import test from "node:test";
import { scheduleProgress } from "./coordination-view.ts";
import type { TurnView } from "./types.ts";
test("scheduler engine endings and unknown business results remain distinct", () => {
  const result = {
    reason: "need evidence",
    state: "blocked",
    ownerAction: false,
    outcome: "outcome_unknown",
    current: { x: null },
    daily: { x: null },
    date: "2026-11-10",
    timeZone: "Asia/Tokyo",
    observedAt: "2026-11-10T00:00:00Z",
    evidence: "fixture only",
  };
  const make = (id: string): TurnView => ({
    id,
    employeeId: "worker",
    status: "completed",
    said: "fixture",
    reply: "ended",
    error: "",
    startedAt: `2026-11-10T00:0${id}:00Z`,
    finishedAt: `2026-11-10T00:0${id}:30Z`,
    runId: `run-${id}`,
    source: { origin: "schedule", scheduleId: "hourly", occurrenceId: id },
    scheduleResult: result,
  });
  const rows = scheduleProgress([make("1"), make("2")]);
  assert.equal(rows[0]?.ended, 2);
  assert.equal(rows[0]?.unchanged, 2);
  assert.equal(rows[0]?.result?.current["x"], null);
  assert.equal(rows[0]?.result?.outcome, "outcome_unknown");
});
