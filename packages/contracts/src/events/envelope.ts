import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";
import {
  AggregateType,
  NamespacedName,
  OpaqueId,
  Sequence,
  TraceId,
  UtcTimestamp,
} from "../schema/primitives.ts";

/**
 * Producers that may append to an event stream. A closed set rather than free
 * text: `source` is consulted when deciding whether an event is trustworthy, so
 * a value nobody recognises must fail rather than be displayed.
 */
const RuntimeEventSourceSchema = Type.Union([
  Type.Literal("control-api"),
  Type.Literal("workflow-worker"),
  Type.Literal("agent-runtime"),
  Type.Literal("sandbox"),
  Type.Literal("publisher"),
  Type.Literal("system"),
]);

/**
 * `internal` events are for operators and diagnostics. `user` marks an event as
 * eligible for the office projection. The flag is an eligibility marker, not an
 * authorization decision: the server still authorizes every subscription
 * (INV-019).
 */
const RuntimeEventVisibilitySchema = Type.Union([
  Type.Literal("internal"),
  Type.Literal("user"),
]);

/**
 * The runtime event envelope, v1.
 *
 * This schema is the single source. The committed JSON Schema under
 * `contracts/events/v1/` is generated from it and the TypeScript type below is
 * derived from it, so a field cannot exist in one and not the other.
 *
 * `additionalProperties: false` matters more than convenience suggests here. An
 * accepted unknown field would be an unvalidated channel into the projection,
 * and a producer that quietly added one would never learn that every consumer
 * ignores it.
 */
export const RuntimeEventEnvelopeSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    /** Globally unique; the deduplication key under at-least-once delivery. */
    eventId: OpaqueId,
    eventType: NamespacedName,
    aggregateType: AggregateType,
    aggregateId: OpaqueId,
    /** Strictly increasing per aggregate; reduction order, not arrival order. */
    sequence: Sequence,
    /** When the fact happened. May arrive out of order. */
    occurredAt: UtcTimestamp,
    /** When the Control Plane persisted it. */
    recordedAt: UtcTimestamp,
    /** End-to-end correlation from the originating command (INV-016). */
    correlationId: OpaqueId,
    /** The command, event, or activity that directly caused this one. */
    causationId: OpaqueId,
    traceId: TraceId,
    source: RuntimeEventSourceSchema,
    /**
     * Which employment did the work, when the event is somebody's doing.
     *
     * `source` says which system produced the event; this says who it is
     * attributed to. An employment is one model persona working through one
     * paying agency, so this one field answers both "who is this" and "who
     * pays for it" without the event having to name either (ADR 0038).
     *
     * Optional, and it has to stay optional. Events recorded before this field
     * existed are still valid v1 events, and an event the Control Plane emits
     * about itself has no employment to name. A consumer treats its absence as
     * unattributed work rather than as a fault (INV-013).
     */
    employmentId: Type.Optional(OpaqueId),
    visibility: RuntimeEventVisibilitySchema,
    /**
     * Validated separately, against the schema registered for `eventType`.
     * Envelope validity is not payload validity.
     */
    payload: Type.Object({}, { additionalProperties: true }),
  },
  { additionalProperties: false },
);

export type RuntimeEventEnvelope = Static<typeof RuntimeEventEnvelopeSchema>;
export type RuntimeEventSource = Static<typeof RuntimeEventSourceSchema>;
export type RuntimeEventVisibility = Static<
  typeof RuntimeEventVisibilitySchema
>;

/**
 * The allowed values, read back out of the schema rather than repeated beside
 * it. A second literal list would be free to drift from the one that validates.
 */
export const RUNTIME_EVENT_SOURCES: readonly RuntimeEventSource[] =
  Object.freeze(RuntimeEventSourceSchema.anyOf.map((member) => member.const));

export const RUNTIME_EVENT_VISIBILITIES: readonly RuntimeEventVisibility[] =
  Object.freeze(
    RuntimeEventVisibilitySchema.anyOf.map((member) => member.const),
  );
