import { toPublicCommandError } from "@openceo/contracts";
import type { CommandError, CommandErrorCode } from "@openceo/contracts";
import type { AuthorizationFailure } from "./authorization.ts";

/**
 * Turning an application decision into the public command error contract.
 *
 * Every message here is written in this file, in advance. None is built by
 * interpolating something the caller sent, something a provider returned, or
 * something an exception carried, because a command error is rendered in a UI,
 * written to logs, and pasted into support tickets (INV-016).
 */

export interface FailureOptions {
  readonly paths?: readonly string[];
  readonly incidentId?: string | null;
  readonly retryable?: boolean;
}

const MESSAGES = {
  INVALID_COMMAND: "The request is not a valid command.",
  UNSUPPORTED_SCHEMA_VERSION:
    "This build does not support that command schema version.",
  UNKNOWN_COMMAND_TYPE: "Unknown command type.",
  INVALID_PAYLOAD: "The command payload does not match its command type.",
  IDEMPOTENCY_KEY_CONFLICT:
    "This idempotency key was used for a different request. Use a new key.",
  NOT_AUTHORIZED: "You are not allowed to perform this action.",
  NOT_FOUND: "The requested resource does not exist in this scope.",
  ILLEGAL_STATE_TRANSITION:
    "The item is not in a state where this action is possible.",
  APPROVAL_REQUIRED: "This action needs an approval before it can proceed.",
  LIMIT_EXCEEDED: "A rate or budget limit was reached. Try again later.",
  INTERNAL_ERROR: "The request could not be completed.",
} as const satisfies Record<CommandErrorCode, string>;

/** Codes where an identical retry can plausibly succeed later. */
const RETRYABLE: readonly CommandErrorCode[] = [
  "LIMIT_EXCEEDED",
  "INTERNAL_ERROR",
];

export function commandFailure(
  code: CommandErrorCode,
  options: FailureOptions = {},
): CommandError {
  return toPublicCommandError({
    code,
    message: MESSAGES[code],
    retryable: options.retryable ?? RETRYABLE.includes(code),
    paths: options.paths ?? [],
    incidentId: options.incidentId ?? null,
  });
}

/**
 * Every authorization failure becomes the same public code.
 *
 * The distinction between a wrong tenant, a mismatched actor, and a missing
 * capability is kept for the operator side of the diagnostic, never for the
 * response. A caller that can tell "wrong company" from "no permission" can
 * enumerate which companies exist.
 */
export function authorizationFailure(reason: AuthorizationFailure): {
  readonly error: CommandError;
  readonly internalReason: AuthorizationFailure;
} {
  return Object.freeze({
    error: commandFailure("NOT_AUTHORIZED"),
    internalReason: reason,
  });
}
