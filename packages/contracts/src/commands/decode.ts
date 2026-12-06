import { Value } from "@sinclair/typebox/value";
import type { Static } from "@sinclair/typebox";
import { ContractError } from "../errors.ts";
import { assertSupportedSchemaVersion } from "../schema-version.ts";
import { CommandEnvelopeSchema } from "./envelope.ts";
import type { CommandEnvelope } from "./envelope.ts";
import { COMMAND_PAYLOAD_SCHEMAS, isCommandType } from "./payloads.ts";
import type { CommandType } from "./payloads.ts";
import { toPublicCommandError } from "./errors.ts";
import type { CommandError, CommandErrorCode } from "./errors.ts";
import { CommandResultEnvelopeSchema } from "./results.ts";
import type { CommandResultEnvelope } from "./results.ts";

/**
 * A decoded command of a known type, with the payload type resolved from the
 * discriminant so a handler branches without casting.
 */
export type CommandOf<TType extends CommandType> = CommandEnvelope & {
  readonly commandType: TType;
  readonly payload: Static<(typeof COMMAND_PAYLOAD_SCHEMAS)[TType]>;
};

export type Command = {
  [TType in CommandType]: CommandOf<TType>;
}[CommandType];

export type CommandDecoding =
  | { readonly kind: "command"; readonly command: Command }
  /**
   * The value is not a command this build can execute. Unlike an event, there
   * is no safe partial handling: an unknown command must be refused, so the
   * failure arm carries the public error to return verbatim.
   */
  | { readonly kind: "invalid"; readonly error: CommandError };

/** How many failing pointers a refusal reports before truncating. */
const MAXIMUM_REPORTED_PATHS = 5;

function pathsOf(schema: Parameters<typeof Value.Errors>[0], value: unknown) {
  const paths: string[] = [];
  for (const error of Value.Errors(schema, value)) {
    if (paths.length >= MAXIMUM_REPORTED_PATHS) {
      break;
    }
    // The pointer only. `error.message` and `error.value` describe or quote the
    // rejected input, which is exactly what must not travel back to a caller.
    paths.push(error.path === "" ? "/" : error.path);
  }
  return paths;
}

function refuse(
  code: CommandErrorCode,
  message: string,
  paths: readonly string[] = [],
): CommandDecoding {
  return Object.freeze({
    kind: "invalid" as const,
    error: toPublicCommandError({
      code,
      message,
      // Nothing this function refuses becomes valid on a retry of the same
      // bytes: every case here is a malformed or unsupported request.
      retryable: false,
      paths,
      incidentId: null,
    }),
  });
}

/**
 * Validates one wire value against the v1 command envelope and the payload
 * schema registered for its type.
 *
 * It never throws and never partially accepts. A command arrives from a client
 * that may be out of date, buggy, or hostile, so every rejection is a value the
 * caller boundary can return as-is, and no rejected input is echoed back.
 */
export function decodeCommand(value: unknown): CommandDecoding {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return refuse("INVALID_COMMAND", "A command must be a JSON object.", ["/"]);
  }
  const candidate = value as { schemaVersion?: unknown };

  // Version before shape, so a future v2 command is reported as the version it
  // is rather than as a list of v1 fields it happens not to match.
  if (candidate.schemaVersion !== 1) {
    return refuse(
      "UNSUPPORTED_SCHEMA_VERSION",
      "This build does not support that command schema version.",
      ["/schemaVersion"],
    );
  }
  if (!Value.Check(CommandEnvelopeSchema, value)) {
    return refuse(
      "INVALID_COMMAND",
      "A command does not match the v1 envelope.",
      pathsOf(CommandEnvelopeSchema, value),
    );
  }
  const envelope = value as CommandEnvelope;

  if (!isCommandType(envelope.commandType)) {
    return refuse("UNKNOWN_COMMAND_TYPE", "Unknown command type.", [
      "/commandType",
    ]);
  }

  const payloadSchema = COMMAND_PAYLOAD_SCHEMAS[envelope.commandType];
  if (!Value.Check(payloadSchema, envelope.payload)) {
    return refuse(
      "INVALID_PAYLOAD",
      "A command payload does not match its command type.",
      pathsOf(payloadSchema, envelope.payload).map((path) => `/payload${path}`),
    );
  }
  return Object.freeze({
    kind: "command" as const,
    command: envelope as Command,
  });
}

/**
 * Decodes or throws. For a caller where an invalid command is a bug in this
 * system rather than untrusted input, such as reading back a command this
 * process just wrote.
 */
export function parseCommand(value: unknown): Command {
  const decoded = decodeCommand(value);
  if (decoded.kind === "command") {
    return decoded.command;
  }
  if (decoded.error.code === "UNSUPPORTED_SCHEMA_VERSION") {
    // Reuses the shared version failure so that every boundary reports an
    // unknown wire version the same way, with the versions this build supports.
    assertSupportedSchemaVersion(
      "commandEnvelope",
      (value as { schemaVersion?: unknown }).schemaVersion,
    );
  }
  throw new ContractError(
    "INVALID_COMMAND",
    "A command does not match the v1 contract.",
    {
      reason: decoded.error.code,
      paths: decoded.error.paths.join(","),
    },
  );
}

/** Narrows a decoded command to one type. */
export function isCommandOf<TType extends CommandType>(
  command: Command,
  commandType: TType,
): command is Extract<Command, { readonly commandType: TType }> {
  return command.commandType === commandType;
}

/**
 * Validates a command result received from the Control Plane.
 *
 * A client validates what it is told for the same reason the server validates
 * what it is sent: the response decides what the caller does next, and a result
 * whose `outcome` is unreadable must fail loudly rather than be treated as a
 * success with missing fields.
 */
export function parseCommandResult(value: unknown): CommandResultEnvelope {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContractError(
      "INVALID_COMMAND_RESULT",
      "A command result must be a JSON object.",
      { paths: "/" },
    );
  }
  assertSupportedSchemaVersion(
    "commandResult",
    (value as { schemaVersion?: unknown }).schemaVersion,
  );
  if (!Value.Check(CommandResultEnvelopeSchema, value)) {
    throw new ContractError(
      "INVALID_COMMAND_RESULT",
      "A command result does not match the v1 contract.",
      { paths: pathsOf(CommandResultEnvelopeSchema, value).join(",") },
    );
  }
  return value as CommandResultEnvelope;
}
