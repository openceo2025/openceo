import assert from "node:assert/strict";
import test from "node:test";
import { decodeRuntimeEvent } from "@openceo/contracts";
import { fixedClock } from "./clock.ts";
import { GENERATED_FIXTURE_FILES, SYNTHETIC_NOTICE } from "./fixtures.ts";
import {
  sequentialIds,
  syntheticCommit,
  syntheticDigest,
  syntheticTraceId,
} from "./identifiers.ts";
import {
  canonicalJson,
  normalizeRuntimeEvent,
  normalizeRuntimeEvents,
} from "./normalize.ts";
import {
  buildRuntimeEventTraces,
  RUNTIME_EVENT_TRACES,
  traceNamed,
} from "./traces.ts";

function envelope(event: unknown): Record<string, unknown> {
  return event as Record<string, unknown>;
}

function firstEvent(traceName: string): Record<string, unknown> {
  const event = traceNamed(traceName).events[0];
  assert.ok(event, `${traceName} must have at least one event`);
  return envelope(event);
}

test("a fixed clock moves only when it is told to", () => {
  const clock = fixedClock("2026-08-09T00:00:00.000Z", 250);
  assert.equal(clock.now(), "2026-08-09T00:00:00.000Z");
  assert.equal(clock.now(), "2026-08-09T00:00:00.000Z");
  assert.equal(clock.tick(), "2026-08-09T00:00:00.000Z");
  assert.equal(clock.tick(), "2026-08-09T00:00:00.250Z");
  assert.equal(clock.advance(1500), "2026-08-09T00:00:02.000Z");
  clock.reset();
  assert.equal(clock.now(), "2026-08-09T00:00:00.000Z");
});

test("a fixed clock produces the canonical UTC spelling the wire requires", () => {
  const clock = fixedClock("2026-08-09T23:59:59.750Z", 250);
  assert.equal(clock.tick(), "2026-08-09T23:59:59.750Z");
  // Rolls the date rather than producing an hour of 24.
  assert.equal(clock.tick(), "2026-08-10T00:00:00.000Z");
});

test("a fixed clock refuses a start it cannot spell back", () => {
  for (const start of [
    "2026-08-09T00:00:00Z",
    "2026-08-09T09:00:00.000+09:00",
    "2026-02-30T00:00:00.000Z",
    "yesterday",
  ]) {
    assert.throws(() => fixedClock(start), /canonical UTC instant/);
  }
  assert.throws(() => fixedClock("2026-08-09T00:00:00.000Z", 0.5));
  assert.throws(() => fixedClock("2026-08-09T00:00:00.000Z", -1));
});

test("identifiers are a counter, so two runs agree", () => {
  const first = sequentialIds("evt");
  const second = sequentialIds("evt");
  const produced = [first.next(), first.next(), first.next()];
  assert.deepEqual(produced, ["evt_0001", "evt_0002", "evt_0003"]);
  first.reset();
  assert.equal(first.next(), "evt_0001");
  assert.deepEqual(
    [second.next(), second.next(), second.next()],
    produced,
    "an independently created sequence must produce the same identifiers",
  );
});

test("identifiers satisfy the opaque identifier bounds", () => {
  const shortest = sequentialIds("run").next();
  assert.equal(shortest.length >= 8, true, shortest);
  assert.match(shortest, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
  assert.throws(() => sequentialIds("Run"));
  assert.throws(() => sequentialIds("run-id"));
  assert.throws(() => sequentialIds("run", 0));
});

test("synthetic digests, commits, and trace ids match their wire shapes", () => {
  assert.match(syntheticDigest(2), /^sha256:[0-9a-f]{64}$/);
  assert.match(syntheticCommit(1), /^[0-9a-f]{40}$/);
  assert.match(syntheticTraceId(1), /^[0-9a-f]{32}$/);
  // Different seeds must not collide, or a fixture could correlate two things
  // that have nothing to do with each other.
  assert.notEqual(syntheticDigest(2), syntheticDigest(3));
  // An all-zero trace id is invalid in W3C trace context.
  assert.throws(() => syntheticTraceId(0));
});

test("building the traces twice produces the same bytes", () => {
  // The property the committed fixtures depend on. `pnpm run fixtures:check`
  // proves it across processes; this proves it inside one, where a failure
  // points straight at the builder that read something it should not have.
  assert.equal(
    canonicalJson(buildRuntimeEventTraces()),
    canonicalJson(buildRuntimeEventTraces()),
  );
  assert.equal(
    canonicalJson(RUNTIME_EVENT_TRACES),
    canonicalJson(buildRuntimeEventTraces()),
  );
});

test("the happy path is a contiguous stream of valid events", () => {
  const trace = traceNamed("happy-path");
  trace.events.forEach((event, index) => {
    const decoded = decodeRuntimeEvent(event);
    assert.equal(decoded.kind, "event", `${index}: ${JSON.stringify(decoded)}`);
    assert.equal(envelope(event)["sequence"], index + 1);
  });
  const ids = trace.events.map((event) => envelope(event)["eventId"]);
  assert.equal(new Set(ids).size, ids.length, "no event may repeat");
});

test("the approval trace binds its resolution to the requested fingerprint", () => {
  const trace = traceNamed("approval-required");
  const requested = trace.events.find(
    (event) => envelope(event)["eventType"] === "approval.requested",
  );
  const resolved = trace.events.find(
    (event) => envelope(event)["eventType"] === "approval.resolved",
  );
  assert.ok(requested !== undefined && resolved !== undefined);
  const requestedPayload = envelope(requested)["payload"] as Record<
    string,
    unknown
  >;
  const resolvedPayload = envelope(resolved)["payload"] as Record<
    string,
    unknown
  >;
  assert.equal(
    resolvedPayload["argumentsFingerprint"],
    requestedPayload["argumentsFingerprint"],
    "an approval that resolved a different fingerprint approves something else",
  );
  assert.equal(resolvedPayload["approvalId"], requestedPayload["approvalId"]);
});

test("the duplicate trace repeats one event byte for byte", () => {
  const happy = traceNamed("happy-path");
  const duplicate = traceNamed("duplicate-delivery");
  assert.equal(duplicate.events.length, happy.events.length + 1);

  const ids = duplicate.events.map((event) => envelope(event)["eventId"]);
  const unique = new Set(ids);
  assert.equal(unique.size, happy.events.length);

  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  assert.ok(repeated !== undefined, "one event id must appear twice");
  const copies = duplicate.events.filter(
    (event) => envelope(event)["eventId"] === repeated,
  );
  assert.equal(copies.length, 2);
  assert.equal(canonicalJson(copies[0]), canonicalJson(copies[1]));

  // A duplicate is normal at-least-once traffic, not malformed data.
  for (const event of duplicate.events) {
    assert.equal(decodeRuntimeEvent(event).kind, "event");
  }
});

test("the gap trace is missing a sequence and says so by jumping", () => {
  const happy = traceNamed("happy-path");
  const gap = traceNamed("sequence-gap");
  assert.equal(gap.events.length, happy.events.length - 1);

  const sequences = gap.events.map(
    (event) => envelope(event)["sequence"] as number,
  );
  const jumps = sequences.filter(
    (sequence, index) =>
      index > 0 && sequence !== (sequences[index - 1] ?? 0) + 1,
  );
  assert.equal(jumps.length, 1, `sequences: ${sequences.join(",")}`);

  // Every delivered event is still valid: a gap is a delivery fact, not a
  // schema failure, so it cannot be detected by validation alone.
  for (const event of gap.events) {
    assert.equal(decodeRuntimeEvent(event).kind, "event");
  }
});

test("the unsupported-version trace fails exactly one event", () => {
  const trace = traceNamed("unsupported-version");
  const decodings = trace.events.map((event) => decodeRuntimeEvent(event));
  const failures = decodings.filter((decoded) => decoded.kind === "invalid");
  assert.equal(failures.length, 1);
  for (const failure of failures) {
    if (failure.kind === "invalid") {
      assert.equal(failure.diagnostic.reason, "unsupported_schema_version");
    }
  }
  assert.equal(
    decodings.filter((decoded) => decoded.kind === "event").length,
    trace.events.length - 1,
    "one unreadable event must not stop the rest of the stream",
  );
});

test("normalization hides per-run identity and keeps reduction order", () => {
  const event = firstEvent("happy-path");
  const normalized = normalizeRuntimeEvent(event) as Record<string, unknown>;

  for (const field of [
    "eventId",
    "correlationId",
    "causationId",
    "traceId",
    "occurredAt",
    "recordedAt",
  ]) {
    assert.equal(normalized[field], "<normalized>", field);
  }
  assert.equal(normalized["sequence"], event["sequence"]);
  assert.equal(normalized["eventType"], event["eventType"]);
  assert.deepEqual(normalized["payload"], event["payload"]);
  // Normalization returns a new object; the trace itself is untouched.
  assert.deepEqual(event, firstEvent("happy-path"));
});

test("normalization does not invent a field a producer omitted", () => {
  const normalized = normalizeRuntimeEvent({
    eventType: "file.written",
    sequence: 1,
  }) as Record<string, unknown>;
  assert.equal("traceId" in normalized, false);
  assert.equal("correlationId" in normalized, false);
});

test("two streams that differ only in identity normalize to the same value", () => {
  const original = traceNamed("happy-path").events;
  const reissued = original.map((event, index) => ({
    ...envelope(event),
    eventId: `evt_reissued_${index}`,
    traceId: syntheticTraceId(9),
    occurredAt: "2027-01-01T00:00:00.000Z",
  }));
  assert.equal(
    canonicalJson(normalizeRuntimeEvents(original)),
    canonicalJson(normalizeRuntimeEvents(reissued)),
  );
});

test("canonical JSON ignores key order but never array order", () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
  assert.equal(canonicalJson({ a: { d: 1, c: 2 } }), '{"a":{"c":2,"d":1}}');
});

test("every fixture file says it is synthetic and names its trace", () => {
  assert.equal(GENERATED_FIXTURE_FILES.length, RUNTIME_EVENT_TRACES.length);
  const paths = GENERATED_FIXTURE_FILES.map((file) => file.path);
  assert.equal(new Set(paths).size, paths.length);

  for (const file of GENERATED_FIXTURE_FILES) {
    assert.match(file.path, /^fixtures\/traces\/v1\/[a-z-]+\.json$/);
    const value = file.value as Record<string, unknown>;
    assert.equal(value["notice"], SYNTHETIC_NOTICE);
    assert.equal(typeof value["description"], "string");
    assert.ok(Array.isArray(value["events"]));
  }
  assert.match(SYNTHETIC_NOTICE, /Synthetic/);
});

test("no fixture carries a value shaped like a credential", () => {
  // The repository secret scan covers committed files. This covers the source
  // that writes them, so a leak is caught before it reaches a commit.
  const serialized = canonicalJson(GENERATED_FIXTURE_FILES);
  for (const pattern of [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /\bsk-[A-Za-z0-9_-]{20,}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\b[a-z]+:\/\/[^:\s"]+:[^@\s"]+@/,
  ]) {
    assert.equal(pattern.test(serialized), false, String(pattern));
  }
});
