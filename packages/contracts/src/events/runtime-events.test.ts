import assert from "node:assert/strict";
import test from "node:test";
import { isContractError } from "../errors.ts";
import {
  decodeRuntimeEvent,
  isRuntimeEventOf,
  parseRuntimeEvent,
} from "./decode.ts";
import {
  RUNTIME_EVENT_EXAMPLES,
  missingExampleEventTypes,
} from "./examples.ts";
import type { RuntimeEventExample } from "./examples.ts";
import { RUNTIME_EVENT_TYPES } from "./payloads.ts";
import type { RuntimeEventType } from "./payloads.ts";

/**
 * Looks an example up by type and fails loudly when it is missing, rather than
 * leaving every case below to fail on a confusing `undefined`.
 */
function exampleOf(eventType: RuntimeEventType): RuntimeEventExample {
  const entry = RUNTIME_EVENT_EXAMPLES.find(
    (candidate) => candidate.eventType === eventType,
  );
  if (entry === undefined) {
    throw new Error(`the ${eventType} example is required by these tests`);
  }
  return entry;
}

const FILE_WRITTEN = exampleOf("file.written");

function fileWritten(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { ...FILE_WRITTEN.event, ...overrides };
}

test("every event type has an example and every example decodes", () => {
  assert.deepEqual([...missingExampleEventTypes()], []);
  assert.equal(RUNTIME_EVENT_EXAMPLES.length, RUNTIME_EVENT_TYPES.length);
  for (const entry of RUNTIME_EVENT_EXAMPLES) {
    const decoded = decodeRuntimeEvent(entry.event);
    assert.equal(
      decoded.kind,
      "event",
      `${entry.eventType}: ${JSON.stringify(decoded)}`,
    );
  }
});

test("an event survives a JSON round trip unchanged", () => {
  for (const entry of RUNTIME_EVENT_EXAMPLES) {
    const roundTripped: unknown = JSON.parse(JSON.stringify(entry.event));
    assert.deepEqual(roundTripped, entry.event);
    assert.equal(decodeRuntimeEvent(roundTripped).kind, "event");
  }
});

test("the payload type follows from the event type without a cast", () => {
  const decoded = decodeRuntimeEvent(FILE_WRITTEN.event);
  assert.equal(decoded.kind, "event");
  if (decoded.kind !== "event") {
    return;
  }
  assert.equal(isRuntimeEventOf(decoded.event, "file.written"), true);
  assert.equal(isRuntimeEventOf(decoded.event, "run.failed"), false);
  if (isRuntimeEventOf(decoded.event, "file.written")) {
    // Reading a payload field the compiler resolved from the discriminant is
    // the point of deriving the static type from the runtime schema.
    assert.equal(decoded.event.payload.operation, "updated");
  }
});

test("a non-object is refused before any field is inspected", () => {
  for (const value of [null, undefined, 1, "event", [], true]) {
    const decoded = decodeRuntimeEvent(value);
    assert.equal(decoded.kind, "invalid");
    if (decoded.kind === "invalid") {
      assert.equal(decoded.diagnostic.reason, "not_an_object");
    }
  }
});

test("an unsupported major version fails as a version problem, not a field problem", () => {
  // Reporting a list of v1 fields a v2 event does not match would send the
  // reader looking for a producer bug that is not there.
  const decoded = decodeRuntimeEvent(fileWritten({ schemaVersion: 2 }));
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.diagnostic.reason, "unsupported_schema_version");
    assert.deepEqual([...decoded.diagnostic.paths], ["/schemaVersion"]);
  }
});

test("an unknown property is refused rather than carried through", () => {
  const decoded = decodeRuntimeEvent(fileWritten({ secret: "must-not-pass" }));
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.diagnostic.reason, "invalid_envelope");
  }
});

test("envelope field rules are enforced", () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ["sequence", 0],
    ["sequence", 1.5],
    ["occurredAt", "2026-08-09T09:00:04+09:00"],
    ["recordedAt", "2026-08-09T00:00:04Z"],
    ["traceId", "0123456789ABCDEF0123456789ABCDEF"],
    ["source", "browser"],
    ["visibility", "public"],
    ["eventId", "short"],
    ["aggregateType", "Run"],
    ["eventType", "notnamespaced"],
    ["payload", "not-an-object"],
  ];
  for (const [field, value] of cases) {
    const decoded = decodeRuntimeEvent(fileWritten({ [field]: value }));
    assert.equal(decoded.kind, "invalid", `${field} should have been refused`);
    if (decoded.kind === "invalid") {
      assert.equal(decoded.diagnostic.reason, "invalid_envelope");
      assert.ok(
        decoded.diagnostic.paths.includes(`/${field}`),
        `${field}: reported ${decoded.diagnostic.paths.join(",")}`,
      );
    }
  }
});

test("a missing required field is refused", () => {
  const withoutTrace: Record<string, unknown> = fileWritten();
  delete withoutTrace["traceId"];
  const decoded = decodeRuntimeEvent(withoutTrace);
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.diagnostic.reason, "invalid_envelope");
  }
});

test("an unknown event type keeps its envelope and produces a safe diagnostic", () => {
  // The office must render a neutral unknown activity from envelope fields
  // alone. Failing the whole event would let one unrecognised producer stop the
  // projection of every other event in the stream.
  const decoded = decodeRuntimeEvent(
    fileWritten({ eventType: "telepathy.happened", payload: {} }),
  );
  assert.equal(decoded.kind, "unknown_event_type");
  if (decoded.kind !== "unknown_event_type") {
    return;
  }
  assert.equal(decoded.envelope.eventType, "telepathy.happened");
  assert.equal(decoded.envelope.sequence, 4);
  assert.equal(decoded.envelope.aggregateId, "run_demo_0001");
  assert.equal(decoded.diagnostic.reason, "unknown_event_type");
});

test("a known event type with a wrong payload is invalid, not unknown", () => {
  const decoded = decodeRuntimeEvent(
    fileWritten({ payload: { projectRelativePath: "src/example.ts" } }),
  );
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.diagnostic.reason, "invalid_payload");
    assert.ok(
      decoded.diagnostic.paths.every((path) => path.startsWith("/payload")),
    );
  }
});

test("an extra payload property is refused", () => {
  const decoded = decodeRuntimeEvent(
    fileWritten({
      payload: { ...(FILE_WRITTEN.event["payload"] as object), extra: 1 },
    }),
  );
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.diagnostic.reason, "invalid_payload");
  }
});

test("a diagnostic never carries the rejected value", () => {
  // The sentinel is deliberately not shaped like a real credential. The
  // repository secret scan reads literals, not intent, so a realistic token
  // prefix here would be a finding no reviewer could tell from a true leak.
  const sentinel = "rejected-value-that-must-not-be-echoed";
  const decoded = decodeRuntimeEvent(fileWritten({ traceId: sentinel }));
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind !== "invalid") {
    return;
  }
  const serialized = JSON.stringify(decoded.diagnostic);
  assert.equal(serialized.includes(sentinel), false);
  assert.deepEqual(Object.keys(decoded.diagnostic).sort(), ["paths", "reason"]);
});

test("decoding never throws, whatever it is given", () => {
  const hostile: readonly unknown[] = [
    Object.create(null),
    { schemaVersion: 1, payload: { toString: null } },
    {
      schemaVersion: 1,
      get eventId() {
        return "run_demo_0001";
      },
    },
    new Map(),
  ];
  for (const value of hostile) {
    assert.doesNotThrow(() => decodeRuntimeEvent(value));
  }
});

test("parsing throws for a caller that cannot continue", () => {
  assert.deepEqual(parseRuntimeEvent(FILE_WRITTEN.event), FILE_WRITTEN.event);
  assert.throws(
    () => parseRuntimeEvent(fileWritten({ sequence: 0 })),
    (error: unknown) =>
      isContractError(error) && error.code === "INVALID_RUNTIME_EVENT",
  );
  assert.throws(
    () => parseRuntimeEvent(fileWritten({ schemaVersion: 99 })),
    (error: unknown) =>
      isContractError(error) && error.code === "UNSUPPORTED_SCHEMA_VERSION",
  );
});

test("delivery anomalies are visible to a consumer but are not schema errors", () => {
  // At-least-once delivery makes a duplicate and a gap normal traffic, not
  // malformed data. The envelope has to carry what a consumer needs to detect
  // them: eventId for deduplication, aggregateId and sequence for ordering.
  const first = fileWritten({ eventId: "evt_demo_0004", sequence: 4 });
  const duplicate = fileWritten({ eventId: "evt_demo_0004", sequence: 4 });
  const afterGap = fileWritten({ eventId: "evt_demo_0007", sequence: 7 });

  for (const event of [first, duplicate, afterGap]) {
    assert.equal(decodeRuntimeEvent(event).kind, "event");
  }
  assert.equal(first["eventId"], duplicate["eventId"]);
  assert.equal(first["aggregateId"], afterGap["aggregateId"]);
  assert.equal(
    (afterGap["sequence"] as number) - (first["sequence"] as number),
    3,
  );
});
