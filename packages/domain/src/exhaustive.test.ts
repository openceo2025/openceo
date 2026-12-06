import assert from "node:assert/strict";
import test from "node:test";
import type { DomainError } from "./errors.ts";
import { isDomainError } from "./errors.ts";
import { assertNever } from "./exhaustive.ts";

type RunState = "queued" | "running";

function describeRun(state: RunState): string {
  switch (state) {
    case "queued":
      return "waiting";
    case "running":
      return "working";
    default:
      return assertNever(state);
  }
}

test("a handled variant returns normally", () => {
  assert.equal(describeRun("queued"), "waiting");
  assert.equal(describeRun("running"), "working");
});

test("an unvalidated variant that crosses the boundary fails closed", () => {
  // A value that arrived from outside the type system, such as a stored row or
  // an event payload that was never validated.
  const externalState: string = "cancelled";
  let caught: unknown;
  try {
    describeRun(externalState as RunState);
  } catch (error) {
    caught = error;
  }

  assert.ok(isDomainError(caught));
  const error = caught as DomainError;
  assert.equal(error.code, "UNHANDLED_VARIANT");
  assert.equal(error.message, "Unhandled variant");
  assert.equal(error.details["variant"], "cancelled");
});

test("the caller can supply a specific message", () => {
  let caught: unknown;
  try {
    assertNever("unknown-source" as never, "Unhandled event source");
  } catch (error) {
    caught = error;
  }

  assert.ok(isDomainError(caught));
  assert.equal((caught as DomainError).message, "Unhandled event source");
});

test("a non-string variant is stringified instead of throwing again", () => {
  let caught: unknown;
  try {
    assertNever(42 as never);
  } catch (error) {
    caught = error;
  }

  assert.ok(isDomainError(caught));
  assert.equal((caught as DomainError).details["variant"], "42");
});
