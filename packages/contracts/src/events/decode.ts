import { Value } from "@sinclair/typebox/value";
import type { Static } from "@sinclair/typebox";
import { ContractError } from "../errors.ts";
import { assertSupportedSchemaVersion } from "../schema-version.ts";
import { RuntimeEventEnvelopeSchema } from "./envelope.ts";
import type { RuntimeEventEnvelope } from "./envelope.ts";
import {
  RUNTIME_EVENT_PAYLOAD_SCHEMAS,
  isRuntimeEventType,
} from "./payloads.ts";
import type { RuntimeEventType } from "./payloads.ts";

/**
 * A decoded event of a known type. The payload type follows from `eventType`,
 * so a consumer that narrows on the discriminant gets the right payload without
 * a cast.
 */
export type RuntimeEventOf<TType extends RuntimeEventType> =
  RuntimeEventEnvelope & {
    readonly eventType: TType;
    readonly payload: Static<(typeof RUNTIME_EVENT_PAYLOAD_SCHEMAS)[TType]>;
  };

export type RuntimeEvent = {
  [TType in RuntimeEventType]: RuntimeEventOf<TType>;
}[RuntimeEventType];

/**
 * Why a value could not be decoded, in a form that is safe to log, render, and
 * send to telemetry.
 *
 * It deliberately carries no value, no property name from the input, and no
 * validator message. A rejected event arrives from a producer that may be
 * confused or hostile, and the whole point of rejecting it is not to propagate
 * its content (INV-016). `paths` are JSON pointers into the schema-shaped
 * document, which name expected fields, not received data.
 */
export interface RuntimeEventDiagnostic {
  readonly reason:
    | "not_an_object"
    | "unsupported_schema_version"
    | "invalid_envelope"
    | "unknown_event_type"
    | "invalid_payload";
  /** Up to a few JSON pointers that failed, for locating the producer bug. */
  readonly paths: readonly string[];
}

export type RuntimeEventDecoding =
  | { readonly kind: "event"; readonly event: RuntimeEvent }
  /**
   * The envelope is valid but this build has no payload schema for the type.
   * The office renders a neutral unknown activity from envelope fields alone
   * and keeps the event for diagnosis, rather than crashing or guessing.
   */
  | {
      readonly kind: "unknown_event_type";
      readonly envelope: RuntimeEventEnvelope;
      readonly diagnostic: RuntimeEventDiagnostic;
    }
  | { readonly kind: "invalid"; readonly diagnostic: RuntimeEventDiagnostic };

/** How many failing pointers a diagnostic reports before truncating. */
const MAXIMUM_REPORTED_PATHS = 5;

function pathsOf(schema: Parameters<typeof Value.Errors>[0], value: unknown) {
  const paths: string[] = [];
  for (const error of Value.Errors(schema, value)) {
    if (paths.length >= MAXIMUM_REPORTED_PATHS) {
      break;
    }
    // Only the pointer. `error.message` and `error.value` describe or quote the
    // rejected input, which must not travel with the diagnostic.
    paths.push(error.path === "" ? "/" : error.path);
  }
  return Object.freeze(paths);
}

function invalid(
  reason: RuntimeEventDiagnostic["reason"],
  paths: readonly string[] = [],
): RuntimeEventDecoding {
  return Object.freeze({
    kind: "invalid" as const,
    diagnostic: Object.freeze({ reason, paths: Object.freeze([...paths]) }),
  });
}

/**
 * Validates one wire value against the v1 envelope and the payload schema
 * registered for its type.
 *
 * It never throws and never partially accepts. A projection consumes an
 * at-least-once stream from a producer it cannot re-ask, so a single malformed
 * event must degrade to a neutral rendering instead of taking down the office
 * (INV-001). Callers that genuinely cannot continue use
 * {@link parseRuntimeEvent}.
 */
export function decodeRuntimeEvent(value: unknown): RuntimeEventDecoding {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalid("not_an_object");
  }
  const candidate = value as { schemaVersion?: unknown };

  // Version is read before the envelope so that a future v2 event reports the
  // version it is, rather than a list of v1 fields it happens not to match.
  if (candidate.schemaVersion !== 1) {
    return invalid("unsupported_schema_version", ["/schemaVersion"]);
  }
  if (!Value.Check(RuntimeEventEnvelopeSchema, value)) {
    return invalid(
      "invalid_envelope",
      pathsOf(RuntimeEventEnvelopeSchema, value),
    );
  }
  const envelope = value as RuntimeEventEnvelope;

  if (!isRuntimeEventType(envelope.eventType)) {
    return Object.freeze({
      kind: "unknown_event_type" as const,
      envelope,
      diagnostic: Object.freeze({
        reason: "unknown_event_type" as const,
        paths: Object.freeze(["/eventType"]),
      }),
    });
  }

  const payloadSchema = RUNTIME_EVENT_PAYLOAD_SCHEMAS[envelope.eventType];
  if (!Value.Check(payloadSchema, envelope.payload)) {
    return invalid(
      "invalid_payload",
      pathsOf(payloadSchema, envelope.payload).map((path) => `/payload${path}`),
    );
  }
  return Object.freeze({
    kind: "event" as const,
    event: envelope as RuntimeEvent,
  });
}

/**
 * Decodes or throws.
 *
 * Use it where an invalid event is a bug in this system rather than untrusted
 * input, for example when reading back an event this process just wrote. The
 * thrown error carries the reason and the failing pointers, never the value.
 */
export function parseRuntimeEvent(value: unknown): RuntimeEvent {
  const decoded = decodeRuntimeEvent(value);
  if (decoded.kind === "event") {
    return decoded.event;
  }
  if (decoded.diagnostic.reason === "unsupported_schema_version") {
    // Reuses the shared version failure so that every boundary reports an
    // unknown wire version the same way, with the versions this build supports.
    assertSupportedSchemaVersion(
      "runtimeEvent",
      (value as { schemaVersion?: unknown }).schemaVersion,
    );
  }
  throw new ContractError(
    "INVALID_RUNTIME_EVENT",
    "A runtime event does not match the v1 contract.",
    {
      reason: decoded.diagnostic.reason,
      paths: decoded.diagnostic.paths.join(","),
    },
  );
}

/**
 * Narrows a decoded event to one type. Written as a guard so that a reducer can
 * branch per event type without asserting the payload shape.
 */
export function isRuntimeEventOf<TType extends RuntimeEventType>(
  event: RuntimeEvent,
  eventType: TType,
): event is Extract<RuntimeEvent, { readonly eventType: TType }> {
  return event.eventType === eventType;
}
