import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import {
  FIRST_SEQUENCE,
  compareSequences,
  isImmediatelyAfter,
  isSequence,
  nextSequence,
  sequence,
} from "./sequence.ts";

test("the first sequence is one, matching the event contract", () => {
  assert.equal(FIRST_SEQUENCE, 1);
  assert.equal(sequence(1), FIRST_SEQUENCE);
});

test("positive safe integers are accepted", () => {
  for (const value of [1, 2, 1000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(sequence(value), value);
  }
});

test("zero and negative positions are rejected rather than clamped", () => {
  for (const value of [0, -1, -Number.MAX_SAFE_INTEGER]) {
    assert.throws(
      () => sequence(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.code, "INVALID_SEQUENCE");
        assert.equal(error.details["reason"], "below_the_first_sequence");
        return true;
      },
    );
  }
});

test("a fractional position is rejected rather than rounded", () => {
  assert.throws(
    () => sequence(1.5),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "not_integer");
      return true;
    },
  );
});

test("values beyond the safe integer range are rejected", () => {
  for (const value of [Number.MAX_SAFE_INTEGER + 2, 1e308]) {
    assert.throws(
      () => sequence(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "outside_the_safe_range");
        return true;
      },
    );
  }
});

test("non-finite values are rejected before any range comparison", () => {
  for (const value of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ]) {
    assert.throws(
      () => sequence(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_finite");
        return true;
      },
    );
  }
});

test("a non-number is rejected instead of being coerced", () => {
  for (const value of [undefined, null, "1", {}, [], 1n]) {
    assert.throws(
      () => sequence(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_number");
        return true;
      },
    );
  }
});

test("detection agrees with the constructor", () => {
  for (const value of [1, 7, Number.MAX_SAFE_INTEGER]) {
    assert.equal(isSequence(value), true);
  }
  for (const value of [0, -1, 1.5, "1", null, Number.NaN]) {
    assert.equal(isSequence(value), false);
  }
});

test("the successor advances by exactly one", () => {
  assert.equal(nextSequence(FIRST_SEQUENCE), 2);
  assert.equal(nextSequence(sequence(41)), 42);
});

test("the successor of the last representable position fails instead of repeating", () => {
  assert.throws(
    () => nextSequence(sequence(Number.MAX_SAFE_INTEGER)),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "outside_the_safe_range");
      return true;
    },
  );
});

test("comparison orders positions and reports equality", () => {
  assert.equal(compareSequences(sequence(1), sequence(2)), -1);
  assert.equal(compareSequences(sequence(2), sequence(1)), 1);
  assert.equal(compareSequences(sequence(2), sequence(2)), 0);
});

test("a gap and a duplicate are distinguishable from a contiguous event", () => {
  const cursor = sequence(10);

  assert.equal(isImmediatelyAfter(cursor, sequence(11)), true);
  // A gap: events 11 and 12 have not been seen, so reading must resume.
  assert.equal(isImmediatelyAfter(cursor, sequence(13)), false);
  // A duplicate, which at-least-once delivery makes normal.
  assert.equal(isImmediatelyAfter(cursor, sequence(10)), false);
  assert.equal(isImmediatelyAfter(cursor, sequence(9)), false);
});

test("a position survives JSON serialization as a plain integer", () => {
  const original = sequence(4321);
  const restored = sequence(
    JSON.parse(JSON.stringify({ sequence: original })).sequence,
  );

  assert.equal(restored, original);
});
