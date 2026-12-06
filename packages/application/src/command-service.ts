import type {
  Command,
  CommandError,
  CommandResultEnvelope,
} from "@openceo/contracts";
import {
  denyAuthorizationPolicy,
  type AuthorizationPolicy,
} from "./authorization.ts";
import { authorizationFailure, commandFailure } from "./errors.ts";
import type { Clock } from "./ports/clock.ts";
import type {
  CommandGateway,
  CommandSubmission,
} from "./ports/command-gateway.ts";
import type { IdentifierFactory } from "./ports/identifiers.ts";

/**
 * The command gateway used by the offline vertical slice.
 *
 * It authorizes, deduplicates, records the intent, and returns. It starts no
 * work: an intent that needs work is handed to a workflow port, and until
 * `WF-001` is wired in, the recorded intent is all there is. That ordering is
 * deliberate rather than incomplete — the boundary has to be able to accept a
 * command and return before the work exists, or the work ends up inside the
 * request (INV-003).
 *
 * State lives in memory. `DB-001` and `DB-002` replace it with a transaction
 * that writes the business row and the outbox event together; the interface
 * this class implements is what stays.
 */

/** What was recorded for one accepted command. */
export interface RecordedCommand {
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly commandType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly recordedAt: string;
  /** The canonical form the retry check compares against. */
  readonly fingerprint: string;
}

export interface CommandServiceOptions {
  readonly clock: Clock;
  readonly identifiers: IdentifierFactory;
  /** The same server-side policy used by the HTTP/subscription boundaries. */
  readonly authorization?: AuthorizationPolicy;
  /**
   * Called once per newly accepted command, after it is recorded. This is where
   * a workflow start belongs. It must not be used to do the work inline.
   */
  readonly onAccepted?: (recorded: RecordedCommand, command: Command) => void;
}

/**
 * The retry identity of a command, as a comparable string.
 *
 * `commandId` and `requestedAt` are excluded on purpose. A client that resends
 * after a timeout normally mints a fresh `commandId` and re-reads its clock;
 * including either would make every retry look like a different intent, which
 * is exactly the case the idempotency key exists to catch (INV-006).
 *
 * Keys are sorted so that two serializers that emit fields in different orders
 * still produce one fingerprint for one intent.
 */
/** The envelope fields a legitimate retry is expected to change. */
const RETRY_VARIABLE_FIELDS = ["commandId", "requestedAt"] as const;

export function commandFingerprint(command: Command): string {
  const stable = Object.fromEntries(
    Object.entries(command).filter(
      ([key]) => !(RETRY_VARIABLE_FIELDS as readonly string[]).includes(key),
    ),
  );
  return JSON.stringify(sortKeys(stable));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = sortKeys((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

/** The aggregate a command acts on. */
const COMMAND_AGGREGATES = {
  "work_item.create": "work_item",
  "work_item.mark_ready": "work_item",
  "work_item.start": "run",
  "work_item.accept": "work_item",
  "work_item.unblock": "work_item",
  "work_item.cancel": "run",
} as const satisfies Record<Command["commandType"], string>;

export class InMemoryCommandService implements CommandGateway {
  readonly #clock: Clock;
  readonly #identifiers: IdentifierFactory;
  readonly #authorization: AuthorizationPolicy;
  readonly #onAccepted: CommandServiceOptions["onAccepted"];
  /**
   * Keyed by tenant and idempotency key. The tenant is part of the key because
   * two companies choosing the same key are not the same intent, and a shared
   * namespace would let one company's retry return another's run identity.
   */
  readonly #recorded = new Map<string, RecordedCommand>();

  constructor(options: CommandServiceOptions) {
    this.#clock = options.clock;
    this.#identifiers = options.identifiers;
    // Forgetting to bind a membership directory must fail closed, never turn
    // an offline composition root into an implicit allow-all service.
    this.#authorization = options.authorization ?? denyAuthorizationPolicy;
    this.#onAccepted = options.onAccepted;
  }

  /** Everything recorded so far, for tests and for the offline demo. */
  recordedCommands(): readonly RecordedCommand[] {
    return Object.freeze([...this.#recorded.values()]);
  }

  async submit(submission: CommandSubmission): Promise<CommandResultEnvelope> {
    const { command, principal } = submission;

    const decision = await this.#authorization.authorizeCommand(
      principal,
      command,
    );
    if (!decision.allowed) {
      return this.#reject(command, authorizationFailure(decision.reason).error);
    }

    // A space cannot appear in either part: both are matched by the opaque
    // identifier and idempotency key patterns, so the join is unambiguous and
    // one tenant's key cannot be made to collide with another's.
    const key = `${command.companyId} ${command.idempotencyKey}`;
    const fingerprint = commandFingerprint(command);
    const existing = this.#recorded.get(key);

    if (existing !== undefined) {
      if (existing.fingerprint !== fingerprint) {
        // Same key, different intent. Retrying will not help: the caller has a
        // key-generation bug, and guessing which of the two it meant would run
        // work nobody asked for.
        return this.#reject(
          command,
          commandFailure("IDEMPOTENCY_KEY_CONFLICT", {
            paths: ["/idempotencyKey"],
          }),
        );
      }
      // The same intent, seen before. Nothing new is created and the identity
      // returned is the original's, so the caller can follow the run its first
      // attempt started.
      return this.#accepted(command, existing, "duplicate");
    }

    const aggregateType = COMMAND_AGGREGATES[command.commandType];
    const recorded: RecordedCommand = Object.freeze({
      commandId: command.commandId,
      idempotencyKey: command.idempotencyKey,
      commandType: command.commandType,
      aggregateType,
      aggregateId:
        aggregateType === "run"
          ? this.#identifiers.next("run")
          : (command.payload as { workItemId: string }).workItemId,
      recordedAt: this.#clock.nowUtc(),
      fingerprint,
    });
    this.#recorded.set(key, recorded);
    this.#onAccepted?.(recorded, command);

    return this.#accepted(command, recorded, "accepted");
  }

  #accepted(
    command: Command,
    recorded: RecordedCommand,
    outcome: "accepted" | "duplicate",
  ): CommandResultEnvelope {
    return Object.freeze({
      schemaVersion: 1 as const,
      commandId: command.commandId,
      correlationId: command.correlationId,
      respondedAt: this.#clock.nowUtc(),
      result: {
        outcome,
        aggregateType: recorded.aggregateType,
        aggregateId: recorded.aggregateId,
        // No event has been published by this layer yet. `null` says so
        // honestly rather than claiming a position a consumer could resume from.
        sequence: null,
      },
    });
  }

  #reject(command: Command, error: CommandError): CommandResultEnvelope {
    return Object.freeze({
      schemaVersion: 1 as const,
      commandId: command.commandId,
      correlationId: command.correlationId,
      respondedAt: this.#clock.nowUtc(),
      result: { outcome: "rejected" as const, error },
    });
  }
}
