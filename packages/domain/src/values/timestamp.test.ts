import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "../errors.ts";
import {
  addMilliseconds,
  compareUtcTimestamps,
  isBefore,
  isUtcTimestamp,
  toEpochMilliseconds,
  utcTimestamp,
  utcTimestampFromEpochMilliseconds,
} from "./timestamp.ts";

const INSTANT = "2026-08-10T04:05:06.789Z";

test("a canonical instant is accepted unchanged", () => {
  assert.equal(utcTimestamp(INSTANT), INSTANT);
  assert.equal(
    utcTimestamp("1970-01-01T00:00:00.000Z"),
    "1970-01-01T00:00:00.000Z",
  );
});

test("a second-precision instant is canonicalised to milliseconds", () => {
  assert.equal(
    utcTimestamp("2026-08-10T04:05:06Z"),
    "2026-08-10T04:05:06.000Z",
  );
});

test("both spellings of one instant produce the same canonical value", () => {
  assert.equal(
    utcTimestamp("2026-01-31T00:00:00Z"),
    utcTimestamp("2026-01-31T00:00:00.000Z"),
  );
});

test("a local time or a numeric offset is rejected rather than shifted", () => {
  for (const value of [
    "2026-08-10T04:05:06",
    "2026-08-10T04:05:06+09:00",
    "2026-08-10T04:05:06-05:00",
    "2026-08-10T04:05:06+00:00",
    "2026-08-10 04:05:06Z",
    "2026-08-10T04:05:06z",
    "2026-08-10",
    "Mon, 10 Aug 2026 04:05:06 GMT",
  ]) {
    assert.throws(
      () => utcTimestamp(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.code, "INVALID_UTC_TIMESTAMP");
        assert.equal(error.details["reason"], "not_canonical_utc_iso_8601");
        return true;
      },
      `expected ${JSON.stringify(value)} to be rejected`,
    );
  }
});

test("sub-millisecond precision is refused instead of truncated", () => {
  for (const value of [
    "2026-08-10T04:05:06.7Z",
    "2026-08-10T04:05:06.78Z",
    "2026-08-10T04:05:06.789123Z",
  ]) {
    assert.throws(() => utcTimestamp(value), DomainError);
  }
});

test("a date that does not exist is rejected, not rolled over", () => {
  // Date.parse happily turns these into the following day or month, which is
  // the reason the constructor round-trips through toISOString.
  for (const value of [
    "2026-02-30T00:00:00.000Z",
    "2026-13-01T00:00:00.000Z",
    "2026-01-01T24:00:00.000Z",
    "2026-01-01T00:60:00.000Z",
    "2025-02-29T00:00:00.000Z",
  ]) {
    assert.throws(
      () => utcTimestamp(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_real_instant");
        return true;
      },
      `expected ${JSON.stringify(value)} to be rejected`,
    );
  }
});

test("a real leap day is accepted", () => {
  assert.equal(
    utcTimestamp("2024-02-29T00:00:00.000Z"),
    "2024-02-29T00:00:00.000Z",
  );
});

test("a non-string is rejected instead of being coerced", () => {
  for (const value of [undefined, null, 0, new Date(0), {}]) {
    assert.throws(
      () => utcTimestamp(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(error.details["reason"], "not_a_string");
        return true;
      },
    );
  }
});

test("detection accepts only the canonical spelling", () => {
  assert.equal(isUtcTimestamp(INSTANT), true);
  // A real instant, but not in canonical form: the constructor would rewrite
  // it, so it is not already a UtcTimestamp.
  assert.equal(isUtcTimestamp("2026-08-10T04:05:06Z"), false);
  for (const value of ["2026-02-30T00:00:00.000Z", "not a time", 0, null]) {
    assert.equal(isUtcTimestamp(value), false);
  }
});

test("the epoch bridge round-trips in both directions", () => {
  const epochMilliseconds = 1786636800000;
  const timestamp = utcTimestampFromEpochMilliseconds(epochMilliseconds);

  assert.equal(toEpochMilliseconds(timestamp), epochMilliseconds);
  assert.equal(utcTimestamp(timestamp), timestamp);
});

test("the epoch bridge rejects non-integer and unrepresentable inputs", () => {
  for (const value of [1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => utcTimestampFromEpochMilliseconds(value),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal(
          error.details["reason"],
          "not_an_integer_millisecond_count",
        );
        return true;
      },
    );
  }
  assert.throws(
    () => utcTimestampFromEpochMilliseconds(8640000000000001),
    (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.details["reason"], "outside_the_representable_range");
      return true;
    },
  );
});

test("comparison orders instants and reports equality", () => {
  const earlier = utcTimestamp("2026-08-10T04:05:06.000Z");
  const later = utcTimestamp("2026-08-10T04:05:06.001Z");

  assert.equal(compareUtcTimestamps(earlier, later), -1);
  assert.equal(compareUtcTimestamps(later, earlier), 1);
  assert.equal(compareUtcTimestamps(later, later), 0);
  assert.equal(isBefore(earlier, later), true);
  assert.equal(isBefore(later, earlier), false);
  assert.equal(isBefore(later, later), false);
});

test("canonical form makes lexicographic order agree with chronological order", () => {
  const instants = [
    utcTimestamp("2026-08-10T04:05:06.000Z"),
    utcTimestamp("2026-08-10T04:05:06.001Z"),
    utcTimestamp("2026-12-01T00:00:00.000Z"),
    utcTimestamp("2027-01-01T00:00:00.000Z"),
  ];

  for (let index = 1; index < instants.length; index += 1) {
    const previous = instants[index - 1] as (typeof instants)[number];
    const current = instants[index] as (typeof instants)[number];
    assert.equal(compareUtcTimestamps(previous, current), -1);
    assert.ok(previous < current);
  }
});

test("offsetting produces a canonical instant and crosses boundaries correctly", () => {
  const midnight = utcTimestamp("2026-01-01T00:00:00.000Z");

  assert.equal(addMilliseconds(midnight, -1), "2025-12-31T23:59:59.999Z");
  assert.equal(addMilliseconds(midnight, 0), midnight);
  assert.equal(addMilliseconds(midnight, 86400000), "2026-01-02T00:00:00.000Z");
  assert.throws(() => addMilliseconds(midnight, 0.5), DomainError);
});
