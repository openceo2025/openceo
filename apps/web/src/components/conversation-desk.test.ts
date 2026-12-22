import assert from "node:assert/strict";
import test from "node:test";
import {
  activityRows,
  cents,
  usage,
  futureCandidate,
} from "./conversation-desk.ts";
test("owner parses just the Duet credit line and never assumes a date or amount", () => {
  assert.deepEqual(
    usage(
      "Claude Duet クレジット\n11:00にリセットされます\n$12.34 / $500 USD 使用済み",
    ),
    { used: 1234, limit: 50000, reset: "11:00" },
  );
  assert.equal(cents("1,000.05"), 100005);
  assert.equal(cents("0"), 0);
  for (const s of ["", "0.001", "-2", "1e2", "1,2"])
    assert.throws(() => cents(s));
  assert.throws(() => usage("$10 / $20 USD 使用済み"));
});
test("owner activity paste retains unknown models, stopped rows and exact IDs", () => {
  assert.equal(activityRows(""), null);
  assert.deepEqual(activityRows("0"), []);
  assert.deepEqual(activityRows("稼働中｜設計｜不明\n完了|確認|model|id"), [
    { state: "running", theme: "設計", model: null, requestId: null },
    { state: "completed", theme: "確認", model: "model", requestId: "id" },
  ]);
  assert.throws(() => activityRows("社長が承認"));
});

test("only future confirmed weekly and offer dates are local-time candidates", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  for (const value of [
    undefined,
    "invalid",
    "2026-01-01T00:00:00Z",
    "2025-01-01T00:00:00Z",
  ])
    assert.equal(futureCandidate(value, now), "");
  const later = "2026-01-02T01:00:00Z";
  assert.equal(Date.parse(futureCandidate(later, now)), Date.parse(later));
});
