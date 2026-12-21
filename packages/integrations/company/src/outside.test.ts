import assert from "node:assert/strict";
import test from "node:test";
import { placing, settleOutside, sensitive } from "./outside.ts";
test("a request settles once and expires at exactly one day", () => {
  const now = new Date(0);
  const request = {
    ...placing("a", "b", "main", now),
    state: "placed" as const,
  };
  assert.equal(settleOutside(request, now, false), request);
  const answer = settleOutside(request, now, true);
  assert.equal(answer.state, "answered");
  const later = new Date(86400000);
  assert.equal(settleOutside(answer, later, true), answer);
  assert.equal(settleOutside(request, later, true).state, "expired");
  assert.ok(sensitive("パスワードです"));
  assert.ok(sensitive("Authorization: example"));
  assert.ok(sensitive("sk-" + "x".repeat(24)));
});
