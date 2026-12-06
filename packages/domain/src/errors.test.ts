import assert from "node:assert/strict";
import test from "node:test";
import { DomainError, isDomainError } from "./errors.ts";

test("a domain error keeps its code, message, and frozen details", () => {
  const error = new DomainError(
    "WORK_ITEM_NOT_READY",
    "The work item is not ready.",
    {
      details: { workItemState: "draft" },
    },
  );

  assert.equal(error.name, "DomainError");
  assert.equal(error.code, "WORK_ITEM_NOT_READY");
  assert.equal(error.message, "The work item is not ready.");
  assert.deepEqual({ ...error.details }, { workItemState: "draft" });
  assert.ok(error instanceof Error);
  assert.equal(isDomainError(error), true);
});

test("details are copied so a later caller mutation cannot change the error", () => {
  const details: Record<string, string> = { attempt: "1" };
  const error = new DomainError("EXAMPLE_CODE", "Example.", { details });

  details["attempt"] = "2";

  assert.equal(error.details["attempt"], "1");
  assert.throws(() => {
    (error.details as Record<string, string>)["attempt"] = "3";
  }, TypeError);
});

test("a cause is preserved without being merged into the message", () => {
  const cause = new Error("underlying");
  const error = new DomainError("EXAMPLE_CODE", "Example.", { cause });

  assert.equal(error.cause, cause);
  assert.equal(error.message, "Example.");
});

test("details default to an empty object rather than undefined", () => {
  const error = new DomainError("EXAMPLE_CODE", "Example.");

  assert.deepEqual({ ...error.details }, {});
});

test("a malformed error code is rejected at construction", () => {
  for (const code of [
    "lower_case",
    "Mixed_Case",
    "TRAILING_",
    "_LEADING",
    "WITH SPACE",
    "",
  ]) {
    assert.throws(
      () => new DomainError(code, "Example."),
      TypeError,
      `expected ${JSON.stringify(code)} to be rejected`,
    );
  }
});

test("a subclass reports its own name while staying a domain error", () => {
  class LedgerError extends DomainError {}
  const error = new LedgerError(
    "LEDGER_UNBALANCED",
    "The entry is unbalanced.",
  );

  assert.equal(error.name, "LedgerError");
  assert.equal(isDomainError(error), true);
});

test("an unrelated value is not treated as a domain error", () => {
  const values: unknown[] = [
    new Error("plain"),
    { code: "LOOKS_LIKE_ONE", message: "not one" },
    null,
    "DOMAIN_ERROR",
  ];
  for (const value of values) {
    assert.equal(isDomainError(value), false);
  }
});
