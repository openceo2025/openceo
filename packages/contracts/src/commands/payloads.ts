import { Type } from "@sinclair/typebox";
import type { TObject, TProperties } from "@sinclair/typebox";
import { Label, OpaqueId, StableCode } from "../schema/primitives.ts";

/**
 * Payload schemas for the initial work-item command vocabulary.
 *
 * Every command here corresponds to one edge a person can initiate in the work
 * item state machine of `docs/domain/model.md`. Edges the system takes on its
 * own — `block`, `fail`, `request_approval`, `consume_approval`,
 * `begin_verification` — are deliberately absent: they are decided by the
 * workflow from observed facts, and exposing them as commands would let a
 * client assert a state the Control Plane never verified.
 *
 * The rules that shape a payload are the ones the event payloads follow.
 * References rather than content, no optional properties, and
 * `additionalProperties: false`, so an unrecognised field is refused instead of
 * reaching a handler unvalidated.
 *
 * Identity that the Control Plane owns is not accepted from a client. A command
 * never carries a `runId`, an `attempt`, or a timestamp of record: run identity
 * is created server-side under the envelope's idempotency key (INV-006).
 */

function payload<TShape extends TProperties>(
  properties: TShape,
): TObject<TShape> {
  return Type.Object(properties, { additionalProperties: false });
}

/**
 * Create a work item in `draft`.
 *
 * The identifier is supplied by the caller so that a retried create is the same
 * create. Scope, acceptance criteria, and budget policy are not part of v1:
 * `draft` exists precisely because they are still missing, and the persistence
 * task that stores them will add them under a new command version.
 */
export const CreateWorkItemPayload = payload({
  workItemId: OpaqueId,
  title: Label,
});

/** `draft -> ready`. The caller asserts the item is ready to be worked. */
export const MarkWorkItemReadyPayload = payload({
  workItemId: OpaqueId,
});

/**
 * `ready -> running`.
 *
 * The payload names the item and nothing else. The run that this creates, its
 * identity, and its attempt number belong to the Control Plane; a resend
 * carrying the same envelope idempotency key returns the existing run rather
 * than starting a second one.
 */
export const StartWorkItemPayload = payload({
  workItemId: OpaqueId,
});

/** `verifying -> done`. A person accepts the acceptance evidence. */
export const AcceptWorkItemPayload = payload({
  workItemId: OpaqueId,
});

/** `blocked -> ready`. The missing human decision or condition was supplied. */
export const UnblockWorkItemPayload = payload({
  workItemId: OpaqueId,
});

/**
 * `running -> cancelled`.
 *
 * The reason is a stable code, not free text. Codes are compared by clients and
 * appear in operator tooling, so they must not become a channel for a message
 * assembled out of untrusted input.
 */
export const CancelWorkItemPayload = payload({
  workItemId: OpaqueId,
  reasonCode: StableCode,
});

/**
 * The registry that binds each command type to its payload schema. A type
 * without an entry here is unknown, and an unknown command is refused rather
 * than forwarded: unlike an event, nothing downstream can safely ignore it.
 */
export const COMMAND_PAYLOAD_SCHEMAS = {
  "work_item.create": CreateWorkItemPayload,
  "work_item.mark_ready": MarkWorkItemReadyPayload,
  "work_item.start": StartWorkItemPayload,
  "work_item.accept": AcceptWorkItemPayload,
  "work_item.unblock": UnblockWorkItemPayload,
  "work_item.cancel": CancelWorkItemPayload,
} as const satisfies Record<string, TObject>;

export type CommandType = keyof typeof COMMAND_PAYLOAD_SCHEMAS;

export const COMMAND_TYPES = Object.freeze(
  Object.keys(COMMAND_PAYLOAD_SCHEMAS) as CommandType[],
);

export function isCommandType(value: unknown): value is CommandType {
  return (
    typeof value === "string" && Object.hasOwn(COMMAND_PAYLOAD_SCHEMAS, value)
  );
}
