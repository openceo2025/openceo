import { DomainError } from "../errors.ts";

/**
 * A key must be long enough that two unrelated retries cannot collide by
 * accident, and short enough to survive the header and column limits of the
 * providers that will eventually receive it.
 */
const MINIMUM_LENGTH = 16;
const MAXIMUM_LENGTH = 200;

/**
 * The separator between the parts of a derived key. It is excluded from the
 * part character set below, which is what makes the join injective: two
 * different part lists can never produce the same key, so two different
 * operations can never share a key.
 */
const PART_SEPARATOR = ":";

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const PART_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

declare const idempotencyKeyBrand: unique symbol;

/**
 * The stable name of one intended external effect.
 *
 * Retrying is the normal case rather than the exception: a workflow Activity is
 * re-run after a timeout, a crash, or a redeploy, and the provider on the other
 * side has no way to tell a retry from a second genuine request. The key is
 * what tells it, so the key must depend only on the intent and never on the
 * attempt. Deriving one from a clock, a counter, or a random source would make
 * every retry look new and charge, publish, or pay out twice.
 *
 * It is a distinct brand from both identifiers and digests. An event ID names
 * something that already happened; an idempotency key names something that is
 * meant to happen at most once.
 */
export type IdempotencyKey = string & {
  readonly [idempotencyKeyBrand]: "idempotency_key";
};

function reject(reason: string): never {
  throw new DomainError(
    "INVALID_IDEMPOTENCY_KEY",
    "An idempotency key is invalid.",
    { details: { reason } },
  );
}

/**
 * Validates key text. Use it for a key that was already derived elsewhere, such
 * as one read back from storage or received at a boundary.
 */
export function idempotencyKey(value: unknown): IdempotencyKey {
  if (typeof value !== "string") {
    reject("not_a_string");
  }
  if (value.length < MINIMUM_LENGTH) {
    reject("too_short");
  }
  if (value.length > MAXIMUM_LENGTH) {
    reject("too_long");
  }
  if (!KEY_PATTERN.test(value)) {
    reject("unsupported_characters");
  }
  return value as IdempotencyKey;
}

export function isIdempotencyKey(value: unknown): value is IdempotencyKey {
  return (
    typeof value === "string" &&
    value.length >= MINIMUM_LENGTH &&
    value.length <= MAXIMUM_LENGTH &&
    KEY_PATTERN.test(value)
  );
}

/**
 * Derives a key from the parts that identify one intended effect, for example
 * the operation kind, the run, and the target.
 *
 * Every part must already be stable. This function cannot check that, so it
 * enforces the property it can: parts may not contain the separator, which
 * keeps the mapping from part list to key one to one. Without that rule
 * `["a:b", "c"]` and `["a", "b:c"]` would name the same operation.
 */
export function idempotencyKeyFromParts(
  parts: readonly string[],
): IdempotencyKey {
  if (!Array.isArray(parts) || parts.length === 0) {
    reject("no_parts");
  }
  for (const part of parts) {
    if (typeof part !== "string") {
      reject("part_not_a_string");
    }
    if (part.length === 0) {
      reject("empty_part");
    }
    if (part.includes(PART_SEPARATOR)) {
      reject("part_contains_the_separator");
    }
    if (!PART_PATTERN.test(part)) {
      reject("part_has_unsupported_characters");
    }
  }
  return idempotencyKey(parts.join(PART_SEPARATOR));
}

/**
 * Splits a derived key back into its parts. A key built by
 * {@link idempotencyKeyFromParts} round-trips exactly; a key that came from
 * anywhere else simply splits on the separator and carries no such guarantee.
 */
export function idempotencyKeyParts(key: IdempotencyKey): readonly string[] {
  return Object.freeze(key.split(PART_SEPARATOR));
}
