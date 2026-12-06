import {
  CAPABILITIES,
  commandFailure,
  commandFingerprint,
  createAuthorizationPolicy,
  createMembershipRecord,
  authorizationFailure,
} from "@openceo/application";
import type {
  AuthorizationPolicy,
  CommandGateway,
  CommandSubmission,
  MembershipDirectory,
  Principal,
  RecordedCommand,
} from "@openceo/application";
import type {
  Command,
  CommandError,
  CommandResultEnvelope,
} from "@openceo/contracts";
import {
  createRepositories,
  projectScope,
  withDatabaseTransaction,
} from "@openceo/database";
import type { Database } from "@openceo/database";
import {
  companyId as brandedCompanyId,
  projectId as brandedProjectId,
} from "@openceo/domain";
import { ROLES } from "@openceo/application";
import type { Clock, IdentifierFactory } from "@openceo/application";
import { traceIdFromCorrelation } from "@openceo/observability";
import type { Telemetry } from "@openceo/observability";

export interface DurableCommandServiceOptions {
  readonly db: Database;
  readonly clock: Clock;
  readonly identifiers: IdentifierFactory;
  readonly authorization: AuthorizationPolicy;
  readonly onAccepted?: (recorded: RecordedCommand, command: Command) => void;
  readonly telemetry?: Telemetry;
}

function aggregateFor(command: Command): {
  readonly aggregateType: string;
  readonly aggregateId: string;
} {
  if (command.commandType === "work_item.start") {
    return {
      aggregateType: "run",
      aggregateId: command.commandId,
    };
  }
  return {
    aggregateType: "work_item",
    aggregateId: command.payload.workItemId,
  };
}

function recordedFrom(
  command: Command,
  aggregateType: string,
  aggregateId: string,
  recordedAt: string,
  fingerprint: string,
): RecordedCommand {
  return Object.freeze({
    commandId: command.commandId,
    idempotencyKey: command.idempotencyKey,
    commandType: command.commandType,
    aggregateType,
    aggregateId,
    recordedAt,
    fingerprint,
  });
}

function accepted(
  command: Command,
  recorded: RecordedCommand,
  outcome: "accepted" | "duplicate",
): CommandResultEnvelope {
  return Object.freeze({
    schemaVersion: 1,
    commandId: command.commandId,
    correlationId: command.correlationId,
    respondedAt: recorded.recordedAt,
    result: {
      outcome,
      aggregateType: recorded.aggregateType,
      aggregateId: recorded.aggregateId,
      sequence: null,
    },
  });
}

function rejected(
  command: Command,
  error: CommandError,
  respondedAt: string,
): CommandResultEnvelope {
  return Object.freeze({
    schemaVersion: 1,
    commandId: command.commandId,
    correlationId: command.correlationId,
    respondedAt,
    result: { outcome: "rejected" as const, error },
  });
}

/**
 * A database-backed command gateway for the deterministic local composition.
 * The idempotency row and run row commit together; workflow start is handed to
 * the injected callback only after that transaction succeeds.
 */
export class DurableCommandService implements CommandGateway {
  readonly #db: Database;
  readonly #clock: Clock;
  readonly #identifiers: IdentifierFactory;
  readonly #authorization: AuthorizationPolicy;
  readonly #onAccepted: DurableCommandServiceOptions["onAccepted"];
  readonly #telemetry: Telemetry | undefined;

  constructor(options: DurableCommandServiceOptions) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#identifiers = options.identifiers;
    this.#authorization = options.authorization;
    this.#onAccepted = options.onAccepted;
    this.#telemetry = options.telemetry;
  }

  async submit(submission: CommandSubmission): Promise<CommandResultEnvelope> {
    const { command, principal } = submission;
    const authorization = await this.#authorization.authorizeCommand(
      principal,
      command,
    );
    if (!authorization.allowed) {
      this.#telemetry?.record(
        "command.rejected",
        {
          traceId: traceIdFromCorrelation(command.correlationId),
          correlationId: command.correlationId,
        },
        {
          "command.type": command.commandType,
          "command.outcome": "not_authorized",
        },
      );
      return rejected(
        command,
        authorizationFailure(authorization.reason).error,
        this.#clock.nowUtc(),
      );
    }

    const fingerprint = commandFingerprint(command);
    const aggregate = aggregateFor(command);
    const requestedAggregateId =
      aggregate.aggregateType === "run"
        ? this.#identifiers.next("run")
        : aggregate.aggregateId;
    const recordedAt = this.#clock.nowUtc();
    const resolution = await withDatabaseTransaction(
      this.#db,
      async (repositories) => {
        const result = await repositories.idempotency.record(
          { companyId: brandedCompanyId(command.companyId) },
          {
            idempotencyKey: command.idempotencyKey,
            fingerprint,
            aggregateType: aggregate.aggregateType,
            aggregateId: requestedAggregateId,
          },
        );
        if (result.kind !== "created") {
          return result;
        }
        if (aggregate.aggregateType === "run") {
          await repositories.runs.insert(
            projectScope(
              brandedCompanyId(command.companyId),
              brandedProjectId(command.projectId),
            ),
            {
              id: requestedAggregateId,
              workItemId: command.payload.workItemId,
              attempt: 1,
              state: "queued",
            },
          );
        }
        return result;
      },
    );

    if (resolution.kind === "conflict") {
      this.#telemetry?.record(
        "command.rejected",
        {
          traceId: traceIdFromCorrelation(command.correlationId),
          correlationId: command.correlationId,
        },
        {
          "command.type": command.commandType,
          "command.outcome": "idempotency_conflict",
        },
      );
      return rejected(
        command,
        commandFailure("IDEMPOTENCY_KEY_CONFLICT", {
          paths: ["/idempotencyKey"],
        }),
        this.#clock.nowUtc(),
      );
    }

    const recorded = recordedFrom(
      command,
      resolution.record.aggregateType,
      resolution.record.aggregateId,
      recordedAt,
      fingerprint,
    );
    if (resolution.kind === "created") {
      this.#onAccepted?.(recorded, command);
      this.#telemetry?.record(
        "command.accepted",
        {
          traceId: traceIdFromCorrelation(command.correlationId),
          correlationId: command.correlationId,
          runId: recorded.aggregateId,
        },
        {
          "command.type": command.commandType,
          "command.outcome": "accepted",
        },
      );
      return accepted(command, recorded, "accepted");
    }
    this.#telemetry?.record(
      "command.duplicate",
      {
        traceId: traceIdFromCorrelation(command.correlationId),
        correlationId: command.correlationId,
        runId: recorded.aggregateId,
      },
      {
        "command.type": command.commandType,
        "command.outcome": "duplicate",
      },
    );
    return accepted(command, recorded, "duplicate");
  }
}

/**
 * Converts the durable membership rows into the application policy port.
 * Unknown database capability values are ignored and unknown roles degrade to
 * the least privileged descriptive role; neither becomes authority.
 */
export function createDatabaseAuthorizationPolicy(
  repositories: Pick<ReturnType<typeof createRepositories>, "memberships">,
): AuthorizationPolicy {
  const directory: MembershipDirectory = {
    find: async ({ companyId, actorId }) => {
      const scopedCompanyId = brandedCompanyId(companyId);
      const membership = await repositories.memberships.find({
        companyId: scopedCompanyId,
        actorId,
      });
      if (membership === null) {
        return null;
      }
      const capabilityRows = await repositories.memberships.listCapabilities({
        companyId: scopedCompanyId,
        actorId,
      });
      const capabilities = capabilityRows.flatMap((row) =>
        CAPABILITIES.filter((capability) => capability === row.capability),
      );
      const role =
        ROLES.find((candidate) => candidate === membership.role) ?? "member";
      return createMembershipRecord({
        companyId,
        actorId,
        role,
        capabilities,
      });
    },
  };
  return createAuthorizationPolicy(directory);
}

export function databaseAuthorizationPolicy(db: Database): AuthorizationPolicy {
  return createDatabaseAuthorizationPolicy(createRepositories(db));
}

export function principal(actorId: string): Principal {
  return Object.freeze({ actorId, actorKind: "human" as const });
}
