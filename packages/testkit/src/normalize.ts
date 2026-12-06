/**
 * Comparison helpers for traces that should be equal in what they mean, but
 * differ in identity.
 *
 * A recorded fixture and a stream a fake runner just produced will not match
 * byte for byte: the identifiers and instants are assigned per run. Comparing
 * them raw either fails always or forces each test to write its own ad-hoc
 * field deletion, which is how an assertion quietly stops checking anything.
 *
 * Normalization replaces the per-run fields with stable placeholders and leaves
 * everything else alone. What survives is exactly what a projection reduces:
 * the type, the order, and the payload.
 */

/**
 * Envelope fields whose value is assigned per run.
 *
 * `sequence` is deliberately not here. Sequence is the reduction order, so
 * normalizing it away would hide the difference between a stream that arrived
 * in order and one that did not — which is the thing several of these fixtures
 * exist to test.
 */
const PER_RUN_FIELDS = [
  "eventId",
  "correlationId",
  "causationId",
  "traceId",
  "occurredAt",
  "recordedAt",
] as const;

/** What each normalized field is replaced with. */
const PLACEHOLDER = "<normalized>";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Replaces per-run envelope fields with a placeholder.
 *
 * A field that is absent stays absent. Adding it as a placeholder would make a
 * producer that forgot to emit `traceId` compare equal to one that emitted it,
 * and a missing correlation identifier is a real defect (INV-016).
 */
export function normalizeRuntimeEvent(event: unknown): unknown {
  if (!isPlainObject(event)) {
    return event;
  }
  const normalized: Record<string, unknown> = { ...event };
  for (const field of PER_RUN_FIELDS) {
    if (field in normalized) {
      normalized[field] = PLACEHOLDER;
    }
  }
  return normalized;
}

export function normalizeRuntimeEvents(
  events: readonly unknown[],
): readonly unknown[] {
  return events.map(normalizeRuntimeEvent);
}

/**
 * Serializes a value with object keys in sorted order.
 *
 * Two objects that differ only in key order are the same JSON value, but they
 * are different strings, so a byte comparison of the obvious serialization
 * reports a difference that does not exist. Arrays keep their order, because
 * for a trace the order is the content.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = sortKeys(value[key]);
  }
  return sorted;
}
