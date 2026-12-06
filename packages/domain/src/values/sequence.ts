import { DomainError } from "../errors.ts";

/**
 * Sequence numbers start at one, matching the `sequence` definition in the
 * runtime event JSON Schema. Zero is not "the first event": it is reserved as
 * the cursor value meaning "nothing consumed yet", so a consumer that has read
 * nothing and a consumer that has read the first event stay distinguishable.
 */
const FIRST = 1;

declare const sequenceBrand: unique symbol;

/**
 * A per-aggregate position in an append-only event stream.
 *
 * A `number` is used rather than a `bigint` because the wire contract carries a
 * JSON integer, and `Number.MAX_SAFE_INTEGER` events for one aggregate is far
 * beyond anything a single company, project, or run can produce. The safe
 * integer bound is still enforced instead of assumed, because a value that
 * silently loses its low digits would break deduplication rather than fail.
 */
export type Sequence = number & {
  readonly [sequenceBrand]: "sequence";
};

/**
 * The position of the first event of any aggregate.
 */
export const FIRST_SEQUENCE = FIRST as Sequence;

function reject(reason: string): never {
  throw new DomainError("INVALID_SEQUENCE", "A sequence number is invalid.", {
    details: { reason },
  });
}

/**
 * Validates a stream position.
 *
 * Non-integers, negative values, and zero are rejected rather than rounded or
 * clamped. At-least-once delivery means a consumer decides whether an event is
 * new by comparing sequences, so a repaired value would turn a delivery bug
 * into silent data loss.
 */
export function sequence(value: unknown): Sequence {
  if (typeof value !== "number") {
    reject("not_a_number");
  }
  if (!Number.isFinite(value)) {
    reject("not_finite");
  }
  if (!Number.isInteger(value)) {
    reject("not_integer");
  }
  if (!Number.isSafeInteger(value)) {
    reject("outside_the_safe_range");
  }
  if (value < FIRST) {
    reject("below_the_first_sequence");
  }
  return value as Sequence;
}

export function isSequence(value: unknown): value is Sequence {
  return Number.isSafeInteger(value) && (value as number) >= FIRST;
}

/**
 * Returns the position that must follow `current`.
 *
 * Exhausting the safe integer range throws instead of returning a value that
 * would compare equal to its own predecessor.
 */
export function nextSequence(current: Sequence): Sequence {
  if (current >= Number.MAX_SAFE_INTEGER) {
    reject("outside_the_safe_range");
  }
  return (current + 1) as Sequence;
}

export function compareSequences(left: Sequence, right: Sequence): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Reports whether `candidate` is the immediate successor of `previous`.
 *
 * A stream reader uses this to tell a gap from a duplicate: a gap means events
 * are missing and reading must resume from the cursor, whereas a duplicate is
 * expected under at-least-once delivery and is simply dropped.
 */
export function isImmediatelyAfter(
  previous: Sequence,
  candidate: Sequence,
): boolean {
  return candidate - previous === 1;
}
