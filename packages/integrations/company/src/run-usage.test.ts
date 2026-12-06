import assert from "node:assert/strict";
import test from "node:test";

import { runTokens, threadTotalsOf } from "./run-usage.ts";

test("a Claude run counts its uncached input, its cache reads and writes, and its output once", () => {
  // カイ's recording request of 2026-11-05 (token audit, run 013716bb).
  const run = runTokens(
    "claude",
    {
      scope: "provider_session",
      inputTokens: 14,
      cachedInputTokens: 313_922,
      cacheWriteInputTokens: 34_161,
      outputTokens: 2_644,
      totalTokens: 350_741,
      numTurns: 6,
      costUsd: 3.067438,
    },
    null,
  );
  assert.equal(run.inputTokens, 348_097);
  assert.equal(run.outputTokens, 2_644);
  assert.equal(run.totalTokens, 350_741);
  assert.equal(run.cacheReadTokens, 313_922);
  assert.equal(run.cacheWriteTokens, 34_161);
  assert.equal(run.calls, 6);
  assert.equal(run.measured, "complete");
});

test("a Codex run is its thread's growth, never its last call alone", () => {
  // アオイ's conversation fb040449: thread 614,896 before, 1,003,984 after;
  // its last call alone was 81,376.
  const before = {
    inputTokens: 600_000,
    outputTokens: 14_896,
    totalTokens: 614_896,
  };
  const run = runTokens(
    "codex",
    {
      scope: "provider_session",
      inputTokens: 986_698,
      outputTokens: 17_286,
      totalTokens: 1_003_984,
      lastTurnTokens: 81_376,
    },
    before,
  );
  assert.equal(run.totalTokens, 389_088);
  assert.equal(run.inputTokens, 386_698);
  assert.equal(run.outputTokens, 2_390);
  assert.equal(run.measured, "complete");

  // A thread the run began: all of it.
  assert.equal(
    runTokens("codex", { totalTokens: 9000, lastTurnTokens: 450 }, null)
      .totalTokens,
    9000,
  );
});

test("what cannot be known is unmeasured, not zero", () => {
  // Nothing reported.
  assert.equal(runTokens("claude", null, null).measured, "missing");
  assert.equal(runTokens("claude", null, null).totalTokens, null);
  // A continued Codex thread whose totals were not kept.
  const unknown = runTokens(
    "codex",
    { totalTokens: 9000, inputTokens: 8000, outputTokens: 1000 },
    "unknown",
  );
  assert.equal(unknown.measured, "missing");
  assert.equal(unknown.totalTokens, null);
  // The thread shrank (compacted, or begun again): not a negative, not zero.
  const shrank = runTokens(
    "codex",
    { totalTokens: 100, inputTokens: 90, outputTokens: 10 },
    { totalTokens: 9000, inputTokens: 8000, outputTokens: 1000 },
  );
  assert.equal(shrank.measured, "missing");
  // Only a thinking estimate's kind of figure: nothing countable.
  assert.equal(
    runTokens("claude", { scope: "turn", estimatedTokens: 40 }, null).measured,
    "missing",
  );
});

test("a thread's totals are kept only when it reported some", () => {
  assert.equal(threadTotalsOf(null), null);
  assert.equal(threadTotalsOf({ lastTurnTokens: 4 }), null);
  assert.deepEqual(threadTotalsOf({ totalTokens: 10, inputTokens: 8 }), {
    totalTokens: 10,
    inputTokens: 8,
    outputTokens: null,
  });
});
