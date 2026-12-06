import { FormatRegistry } from "@sinclair/typebox";

/**
 * The `format` assertions this package relies on.
 *
 * TypeBox fails closed on a `format` it does not know: an unregistered format
 * makes every value fail rather than pass. That is the right direction, but it
 * means a schema that carries `format` has to register it, which is what this
 * module does. Importing it is a side effect, so it is imported exactly once,
 * by `primitives.ts`, before any schema that uses a format is built.
 *
 * Registration is global to the process. Each entry is therefore written to be
 * the standard reading of its format name, never an OpenCEO-specific variant, so
 * that another package registering the same name would be registering the same
 * rule.
 */

const CANONICAL_UTC =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

/**
 * A real instant in canonical UTC.
 *
 * The pattern beside this format already fixes the spelling. What it cannot fix
 * is whether the spelling denotes a date that exists: `2026-02-30T00:00:00.000Z`
 * and `2026-01-01T24:00:00.000Z` both match the pattern, and `Date.parse` rolls
 * both forward into the next day rather than refusing them. Comparing the
 * round-trip is what rejects them, and it is the same check
 * `packages/domain/src/values/timestamp.ts` performs, so a value that crosses
 * the wire also survives the domain constructor.
 */
function isCanonicalUtcInstant(value: string): boolean {
  if (!CANONICAL_UTC.test(value)) {
    return false;
  }
  const epochMilliseconds = Date.parse(value);
  if (!Number.isFinite(epochMilliseconds)) {
    return false;
  }
  return new Date(epochMilliseconds).toISOString() === value;
}

if (!FormatRegistry.Has("date-time")) {
  FormatRegistry.Set("date-time", isCanonicalUtcInstant);
}

export { isCanonicalUtcInstant };
