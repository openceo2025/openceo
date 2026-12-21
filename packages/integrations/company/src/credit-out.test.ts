import assert from "node:assert/strict";
import test from "node:test";

import {
  creditOutReason,
  failedForCredit,
  noCredit,
  outOfCredit,
} from "./credit-out.ts";
import type { TurnView } from "./types.ts";

/**
 * An agency's money running out, told apart from a plan's limit (ADR 0178).
 */

function turn(over: Partial<TurnView> = {}): TurnView {
  return {
    id: "t1",
    employeeId: "e1",
    status: "failed",
    said: "おはよう",
    reply: "",
    error: creditOutReason("DeepSeek", "deepseek-flash"),
    startedAt: "2026-12-17T00:00:00.000Z",
    finishedAt: "2026-12-17T00:00:02.000Z",
    runId: "run-1",
    ...over,
  };
}

test("what each endpoint says when the money ran out is told apart", () => {
  for (const said of [
    "API Error: 402 Insufficient Balance (request_id: b577)",
    '{"error":{"message":"Insufficient Balance","type":"unknown_error"}}',
    "Your credit balance is too low to access the Anthropic API.",
    "You exceeded your current quota (insufficient_quota).",
    "残高不足です",
  ])
    assert.equal(noCredit(said), true, said);
});

test("a plan's limit, a lost sign-in and other failures are not the money", () => {
  for (const said of [
    "You've hit your usage limit. Resets at 5pm.",
    "API Error: 429 rate_limit_error",
    "Failed to authenticate. API Error: 401 OAuth access token has been revoked.",
    "API Error: 400 invalid_request_error messages[3]",
    "API Error: 500 Internal Server Error",
    "",
  ])
    assert.equal(noCredit(said), false, said);
});

test("out of credit lasts while the agency and the model are the same", () => {
  assert.equal(outOfCredit(turn(), "DeepSeek", "deepseek-flash"), true);
  // Another model, or another agency: they may answer now.
  assert.equal(outOfCredit(turn(), "DeepSeek", "deepseek-pro"), false);
  assert.equal(outOfCredit(turn(), "DeepSeek", ""), false);
  assert.equal(
    outOfCredit(turn(), "Anthropic（API）", "deepseek-flash"),
    false,
  );
  // A turn since that did not fail for it ends it.
  assert.equal(
    outOfCredit(
      turn({ status: "completed", error: "", reply: "はい" }),
      "DeepSeek",
      "deepseek-flash",
    ),
    false,
  );
  assert.equal(outOfCredit(null, "DeepSeek", "deepseek-flash"), false);
});

test("a turn the owner stopped is not a failure for credit", () => {
  assert.equal(failedForCredit(turn()), true);
  assert.equal(failedForCredit(turn({ stopped: true })), false);
  assert.equal(
    failedForCredit(turn({ error: "うまく答えられませんでした（x）" })),
    false,
  );
});

test("the reason says what to do, and names an empty model as the default", () => {
  const reason = creditOutReason("DeepSeek", "");
  assert.match(
    reason,
    /^派遣元の残高が切れています（DeepSeek・既定のモデル）/u,
  );
  assert.match(reason, /入金するか/u);
  assert.match(reason, /話しかけると戻ります/u);
});
