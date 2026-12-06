import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import {
  idempotencyKey,
  idempotencyKeyFromParts,
  idempotencyKeyParts,
  isIdempotencyKey,
} from "./idempotency-key.ts";

const SHORTEST = "abcdefghijklmnop";
const LONGEST = `a${"b".repeat(199)}`;

test("well-formed key text is accepted and returned unchanged", () => {
  for (const value of [
    SHORTEST,
    LONGEST,
    "publish:run-0001:artifact-0001",
    "charge.company-0001.2026-08",
  ]) {
    assert.equal(idempotencyKey(value), value);
  }
});

test("length boundaries are inclusive on both ends", () => {
  assert.equal(idempotencyKey(SHORTEST).length, 16);
  assert.equal(idempotencyKey(LONGEST).length, 200);
  assert.throws(
    () => idempotencyKey(SHORTEST.slice(1)),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, "INVALID_IDEMPOTENCY_KEY");
      assert.equal(error.details["reason"], "too_short");
      return true;
    },
  );
  assert.throws(
    () => idempotencyKey(`${LONGEST}c`),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "too_long");
      return true;
    },
  );
});

test("characters that would not survive a provider header are rejected", () => {
  for (const value of [
    "publish run-0001x",
    "publish/run-0001x",
    "publish\nrun-0001",
    ".leading-dot-key1",
    ":leading-colon-k1",
    "キー0123456789abcd",
  ]) {
    assert.throws(
      () => idempotencyKey(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "unsupported_characters");
        return true;
      },
      `expected ${JSON.stringify(value)} to be rejected`,
    );
  }
});

test("a non-string is rejected instead of being coerced", () => {
  for (const value of [undefined, null, 1234567890123456, {}, []]) {
    assert.throws(
      () => idempotencyKey(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_string");
        return true;
      },
    );
  }
});

test("detection agrees with the constructor", () => {
  assert.equal(isIdempotencyKey(SHORTEST), true);
  for (const value of ["too-short", "has space in it", null, 1]) {
    assert.equal(isIdempotencyKey(value), false);
  }
});

test("a derived key joins its parts with the separator", () => {
  assert.equal(
    idempotencyKeyFromParts(["publish", "run-0001", "artifact-0001"]),
    "publish:run-0001:artifact-0001",
  );
});

test("the same intent always derives the same key, however often it is retried", () => {
  const parts = ["publish", "run-0001", "artifact-0001"];
  const first = idempotencyKeyFromParts(parts);
  const retry = idempotencyKeyFromParts([...parts]);

  assert.equal(first, retry);
});

test("different intents never collide, because a part cannot contain the separator", () => {
  // Without that rule, ["a:b", "c"] and ["a", "b:c"] would name one operation.
  assert.throws(
    () => idempotencyKeyFromParts(["publish:run-0001", "artifact-0001x"]),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "part_contains_the_separator");
      return true;
    },
  );

  const left = idempotencyKeyFromParts(["publish", "run-0001", "artifact-01"]);
  const right = idempotencyKeyFromParts(["publish", "run-0001.artifact-01"]);
  assert.notEqual(left, right);
});

test("an empty, missing, or malformed part is rejected", () => {
  assert.throws(
    () => idempotencyKeyFromParts([]),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "no_parts");
      return true;
    },
  );
  assert.throws(
    () => idempotencyKeyFromParts(["publish", "", "artifact-0001x"]),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "empty_part");
      return true;
    },
  );
  assert.throws(
    () => idempotencyKeyFromParts(["publish", "run 0001", "artifact-0001"]),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "part_has_unsupported_characters");
      return true;
    },
  );
  assert.throws(
    () => idempotencyKeyFromParts([1 as unknown as string, "artifact-00001"]),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "part_not_a_string");
      return true;
    },
  );
  assert.throws(
    () => idempotencyKeyFromParts(undefined as unknown as string[]),
    DomainError,
  );
});

test("a derived key that is too short still fails the length rule", () => {
  assert.throws(() => idempotencyKeyFromParts(["a", "b"]), DomainError);
});

test("a derived key splits back into its parts", () => {
  const parts = ["publish", "run-0001", "artifact-0001"];
  const restored = idempotencyKeyParts(idempotencyKeyFromParts(parts));

  assert.deepEqual([...restored], parts);
  assert.ok(Object.isFrozen(restored));
});

test("a key is derived from intent, so it must not depend on the attempt", () => {
  // A clock or a counter would make every retry look like a new request and
  // would let the same effect happen twice. Nothing here reads either: the
  // caller supplies the parts, and identical parts give an identical key.
  const derive = (): string =>
    idempotencyKeyFromParts(["charge", "company-0001", "invoice-0001"]);

  assert.equal(derive(), derive());
  assert.equal(derive(), "charge:company-0001:invoice-0001");
});
