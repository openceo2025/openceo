import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";
import {
  JsonPointer,
  Label,
  Nullable,
  OpaqueId,
} from "../schema/primitives.ts";

/**
 * The command failure contract, v1.
 *
 * There are two kinds of failure information and they must not be one type.
 * The *public* error crosses the wire: a stable code a client can branch on, a
 * message the Control Plane wrote, and pointers to the fields at fault. The
 * *internal* diagnostic never leaves the process: it is where a provider
 * message, an exception, or a rejected value may be recorded for an operator.
 *
 * They are joined by an `incidentId` and nothing else. That is what lets
 * support answer "what happened to command X" without the response itself
 * having carried a stack trace, a provider error, or a fragment of the request
 * that was refused (INV-008, INV-016).
 */

/**
 * The codes a client may compare against, and the complete set of them.
 *
 * A code is part of the contract: adding one is additive, changing what one
 * means is breaking. They describe what the caller should do next, which is why
 * `NOT_AUTHORIZED` does not distinguish "no membership" from "wrong
 * capability" — the difference matters to an operator, not to the caller, and
 * spelling it out on the wire is a probe for an attacker.
 */
export const COMMAND_ERROR_CODES = [
  /** The command document is not shaped like a v1 command. */
  "INVALID_COMMAND",
  /** `schemaVersion` is not one this build understands. */
  "UNSUPPORTED_SCHEMA_VERSION",
  /** `commandType` has no registered payload schema. */
  "UNKNOWN_COMMAND_TYPE",
  /** The envelope is valid but the payload does not match its command type. */
  "INVALID_PAYLOAD",
  /**
   * The idempotency key was used before for a different request. Retrying is
   * pointless; the caller has a key-generation bug (INV-006).
   */
  "IDEMPOTENCY_KEY_CONFLICT",
  /** The authenticated principal may not issue this command here. */
  "NOT_AUTHORIZED",
  /** The named company, project, or work item does not exist in this scope. */
  "NOT_FOUND",
  /** The aggregate is not in a state this command can act on. */
  "ILLEGAL_STATE_TRANSITION",
  /** A bound approval is required before this command can proceed (INV-010). */
  "APPROVAL_REQUIRED",
  /** The caller exceeded a rate or budget limit and may retry later. */
  "LIMIT_EXCEEDED",
  /** Something failed inside the Control Plane. The detail is not public. */
  "INTERNAL_ERROR",
] as const;

export type CommandErrorCode = (typeof COMMAND_ERROR_CODES)[number];

const CommandErrorCodeSchema = Type.Union(
  COMMAND_ERROR_CODES.map((code) => Type.Literal(code)),
);

/**
 * What a caller receives. Every field here is written by the Control Plane.
 *
 * `message` is a `Label`: short, bounded, and intended for a person reading a
 * UI. It is never a provider string, an exception message, or anything built by
 * interpolating the rejected input, because a message ends up in logs, in
 * screenshots, and in support tickets.
 *
 * `paths` name fields, never values, so a caller can highlight the offending
 * input it already has without the server echoing input back.
 */
export const CommandErrorSchema = Type.Object(
  {
    code: CommandErrorCodeSchema,
    message: Label,
    /** Whether an identical retry could plausibly succeed. */
    retryable: Type.Boolean(),
    paths: Type.Array(JsonPointer, { maxItems: 8 }),
    /**
     * Correlates this response with the internal diagnostic an operator can
     * look up. `null` when nothing was recorded beyond the public error.
     */
    incidentId: Nullable(OpaqueId),
  },
  { additionalProperties: false },
);

export type CommandError = Static<typeof CommandErrorSchema>;

/**
 * The half that stays inside the process.
 *
 * It is a TypeScript interface on purpose: there is no JSON Schema for it under
 * `contracts/`, because it has no wire form to publish. Anything a producer
 * wants to keep — a provider payload, a cause, a rejected value — belongs in
 * `internalDetail`, which {@link toPublicCommandError} drops.
 */
export interface InternalCommandDiagnostic {
  readonly code: CommandErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly paths: readonly string[];
  readonly incidentId: string | null;
  /** Operator-only. Never serialized into a response. */
  readonly internalDetail?: unknown;
}

/** Longest public message; matches the `Label` bound in the schema. */
const MAXIMUM_MESSAGE_LENGTH = 200;
/** Longest public pointer list; matches `maxItems` in the schema. */
const MAXIMUM_PATHS = 8;

/**
 * Projects an internal diagnostic onto the public contract.
 *
 * It builds a fresh object from named fields rather than copying and deleting.
 * A redaction written as "spread, then remove the secret keys" leaks every key
 * someone adds later and forgets to list; this one leaks nothing by
 * construction, because a field that is not named here cannot appear.
 */
export function toPublicCommandError(
  diagnostic: InternalCommandDiagnostic,
): CommandError {
  const message = diagnostic.message.trim().slice(0, MAXIMUM_MESSAGE_LENGTH);
  return Object.freeze({
    code: diagnostic.code,
    // A `Label` cannot be empty, and a response with no message at all is
    // worse than one that repeats the code a client already branches on.
    message: message === "" ? diagnostic.code : message,
    retryable: diagnostic.retryable,
    paths: diagnostic.paths.slice(0, MAXIMUM_PATHS),
    incidentId: diagnostic.incidentId,
  });
}
