import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";
import {
  AggregateType,
  Nullable,
  OpaqueId,
  Sequence,
  UtcTimestamp,
} from "../schema/primitives.ts";
import { CommandErrorSchema } from "./errors.ts";

/**
 * The command result envelope, v1.
 *
 * A result reports what the Control Plane did with an intent. It is not the
 * outcome of the work: `work_item.start` returns as soon as a run is durably
 * recorded, and everything after that arrives as runtime events (INV-003). A
 * caller that waits for a result waits for acceptance, not for completion.
 */

/**
 * The command was recorded. `outcome` says whether that happened now.
 *
 * `duplicate` is the honest answer to a retry: the envelope's idempotency key
 * matched a command already recorded, so nothing new was created and the
 * identity below is the original's (INV-006). A client that treats `duplicate`
 * as a failure and retries again would be the one bug this field exists to
 * prevent, so the two are one union and both carry the same identity.
 */
const CommandAcceptedSchema = Type.Object(
  {
    outcome: Type.Union([Type.Literal("accepted"), Type.Literal("duplicate")]),
    /** The aggregate stream to follow for what happens next. */
    aggregateType: AggregateType,
    aggregateId: OpaqueId,
    /**
     * The highest sequence this command caused, or `null` when it caused no
     * event yet. A consumer resumes its subscription from here rather than
     * replaying an aggregate from the beginning.
     */
    sequence: Nullable(Sequence),
  },
  { additionalProperties: false },
);

/**
 * The command was refused and nothing was recorded.
 *
 * A refusal is a normal answer, not an exception: the caller learns the stable
 * code and, for a validation failure, which fields were at fault. It never
 * learns anything about the internals that decided.
 */
const CommandRejectedSchema = Type.Object(
  {
    outcome: Type.Literal("rejected"),
    error: CommandErrorSchema,
  },
  { additionalProperties: false },
);

/**
 * Accepted and rejected are one union rather than two nullable fields.
 *
 * Two nullable fields would make "accepted with an error" and "rejected with an
 * identity" expressible, and a schema cannot rule that out; a union makes the
 * impossible combinations unrepresentable, on the wire and in the derived type.
 */
export const CommandResultEnvelopeSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    /** The `commandId` this answers. Not a new identifier. */
    commandId: OpaqueId,
    correlationId: OpaqueId,
    respondedAt: UtcTimestamp,
    result: Type.Union([CommandAcceptedSchema, CommandRejectedSchema]),
  },
  { additionalProperties: false },
);

export type CommandResultEnvelope = Static<typeof CommandResultEnvelopeSchema>;
export type CommandAccepted = Static<typeof CommandAcceptedSchema>;
export type CommandRejected = Static<typeof CommandRejectedSchema>;
export type CommandOutcome = CommandResultEnvelope["result"]["outcome"];

/** Narrows a result to its accepted arm without asserting the shape. */
export function isCommandAccepted(
  result: CommandResultEnvelope["result"],
): result is CommandAccepted {
  return result.outcome !== "rejected";
}
