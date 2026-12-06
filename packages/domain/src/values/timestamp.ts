import { DomainError } from "../errors.ts";

/**
 * The only accepted instant format.
 *
 * A local time, a numeric offset such as `+09:00`, a space separator, or a
 * lowercase `z` is rejected rather than repaired. Repairing would silently pick
 * a time zone, and an approval expiry or a ledger posting date that shifts by
 * nine hours is a correctness problem, not a formatting problem.
 *
 * Fractional seconds are either absent or exactly three digits. Higher
 * precision is refused instead of truncated, so a value never loses information
 * on its way to epoch milliseconds.
 */
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{3})?Z$/;

declare const utcTimestampBrand: unique symbol;

/**
 * An instant in UTC, canonicalised to `YYYY-MM-DDTHH:MM:SS.mmmZ`.
 *
 * Canonical form matters beyond tidiness: fixtures, digests, and idempotency
 * keys are compared byte for byte, so two spellings of the same instant must
 * not exist inside the system.
 */
export type UtcTimestamp = string & {
  readonly [utcTimestampBrand]: "utc_timestamp";
};

function reject(reason: string): never {
  throw new DomainError(
    "INVALID_UTC_TIMESTAMP",
    "A UTC timestamp is invalid.",
    {
      // The rejected text is not echoed. It arrives from untrusted input and the
      // shape is enough to locate the producer.
      details: { reason },
    },
  );
}

/**
 * Validates an instant and returns its canonical spelling.
 *
 * `2026-01-31T00:00:00Z` and `2026-01-31T00:00:00.000Z` denote the same instant
 * and both return the second form. Round-tripping through `Date` also rejects
 * impossible civil dates such as `2026-02-30` or `2026-01-01T24:00:00Z`, which
 * the pattern alone accepts.
 */
export function utcTimestamp(value: unknown): UtcTimestamp {
  if (typeof value !== "string") {
    reject("not_a_string");
  }
  const match = TIMESTAMP_PATTERN.exec(value);
  if (match === null) {
    reject("not_canonical_utc_iso_8601");
  }
  const canonical =
    match[7] === undefined ? `${value.slice(0, -1)}.000Z` : value;
  const epochMilliseconds = Date.parse(canonical);
  if (!Number.isFinite(epochMilliseconds)) {
    reject("not_a_real_instant");
  }
  if (new Date(epochMilliseconds).toISOString() !== canonical) {
    reject("not_a_real_instant");
  }
  return canonical as UtcTimestamp;
}

export function isUtcTimestamp(value: unknown): value is UtcTimestamp {
  if (typeof value !== "string" || !TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  try {
    return utcTimestamp(value) === value;
  } catch {
    return false;
  }
}

/**
 * Builds a timestamp from epoch milliseconds. This is the only intended bridge
 * from a clock, and the clock itself is injected rather than read here, so
 * domain code stays deterministic.
 */
export function utcTimestampFromEpochMilliseconds(
  epochMilliseconds: number,
): UtcTimestamp {
  if (!Number.isSafeInteger(epochMilliseconds)) {
    reject("not_an_integer_millisecond_count");
  }
  let isoText: string;
  try {
    isoText = new Date(epochMilliseconds).toISOString();
  } catch {
    reject("outside_the_representable_range");
  }
  return isoText as UtcTimestamp;
}

export function toEpochMilliseconds(timestamp: UtcTimestamp): number {
  return Date.parse(timestamp);
}

/**
 * Orders two instants. Canonical form makes lexicographic order agree with
 * chronological order, but comparing numbers keeps that fact from becoming a
 * hidden requirement of every caller.
 */
export function compareUtcTimestamps(
  left: UtcTimestamp,
  right: UtcTimestamp,
): number {
  const difference = toEpochMilliseconds(left) - toEpochMilliseconds(right);
  if (difference < 0) {
    return -1;
  }
  return difference > 0 ? 1 : 0;
}

export function isBefore(left: UtcTimestamp, right: UtcTimestamp): boolean {
  return compareUtcTimestamps(left, right) < 0;
}

export function addMilliseconds(
  timestamp: UtcTimestamp,
  milliseconds: number,
): UtcTimestamp {
  if (!Number.isSafeInteger(milliseconds)) {
    reject("not_an_integer_millisecond_count");
  }
  return utcTimestampFromEpochMilliseconds(
    toEpochMilliseconds(timestamp) + milliseconds,
  );
}
