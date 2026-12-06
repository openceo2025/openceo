import { COMMAND_TYPES } from "./payloads.ts";
import type { CommandType } from "./payloads.ts";

/**
 * One synthetic example per command type, plus the two shapes of result.
 *
 * They are contract documentation and generator input, not evidence: nobody
 * issued them, no person appears in them, and every identifier is a
 * placeholder. Values are fixed literals, because anything read from a clock, a
 * counter, or a random source would make the generated files differ between
 * runs, and byte-reproducibility is what proves the committed files were
 * generated rather than edited.
 */

const COMPANY = "company_demo_01";
const PROJECT = "project_demo_01";
const ACTOR = { kind: "human", id: "user_demo_0001" } as const;

export interface CommandExample {
  readonly commandType: CommandType;
  /** File stem under `contracts/commands/v1/examples/`. */
  readonly name: string;
  readonly command: Readonly<Record<string, unknown>>;
}

function example(
  commandType: CommandType,
  name: string,
  index: number,
  payload: Readonly<Record<string, unknown>>,
): CommandExample {
  const suffix = String(index + 1).padStart(4, "0");
  return {
    commandType,
    name,
    // Written in envelope declaration order so the file reads like the schema.
    command: {
      schemaVersion: 1,
      commandId: `cmd_demo_${suffix}`,
      commandType,
      companyId: COMPANY,
      projectId: PROJECT,
      requestedAt: `2026-08-09T00:00:${String(index).padStart(2, "0")}.000Z`,
      correlationId: "corr_demo_0001",
      idempotencyKey: `demo-${name}-${suffix}`,
      actor: ACTOR,
      payload,
    },
  };
}

/**
 * Listed in lifecycle order, but `work_item.start` holds index 0.
 *
 * That index reproduces `start-work-item.json` exactly as it was already
 * published: the stem, the identifiers, and the timestamp are referenced by the
 * repository checks and by written documents, so this file is generated to
 * match rather than renumbered for tidiness.
 */
export const COMMAND_EXAMPLES: readonly CommandExample[] = Object.freeze([
  example("work_item.create", "create-work-item", 1, {
    workItemId: "work_demo_0001",
    title: "Prototype the office projection",
  }),
  example("work_item.mark_ready", "mark-work-item-ready", 2, {
    workItemId: "work_demo_0001",
  }),
  example("work_item.start", "start-work-item", 0, {
    workItemId: "work_demo_0001",
  }),
  example("work_item.accept", "accept-work-item", 3, {
    workItemId: "work_demo_0001",
  }),
  example("work_item.unblock", "unblock-work-item", 4, {
    workItemId: "work_demo_0002",
  }),
  example("work_item.cancel", "cancel-work-item", 5, {
    workItemId: "work_demo_0002",
    reasonCode: "SUPERSEDED_BY_NEW_SCOPE",
  }),
]);

export interface CommandResultExample {
  readonly name: string;
  readonly result: Readonly<Record<string, unknown>>;
}

/**
 * Both arms of the result union.
 *
 * The rejected example is a refusal a correct client can still receive: the
 * idempotency key was reused for a different request. It shows what a refusal
 * carries — a stable code, a Control Plane message, and pointers to fields —
 * and, just as importantly, what it does not.
 */
export const COMMAND_RESULT_EXAMPLES: readonly CommandResultExample[] =
  Object.freeze([
    {
      name: "accepted",
      result: {
        schemaVersion: 1,
        commandId: "cmd_demo_0001",
        correlationId: "corr_demo_0001",
        respondedAt: "2026-08-09T00:00:01.250Z",
        result: {
          outcome: "accepted",
          aggregateType: "run",
          aggregateId: "run_demo_0001",
          sequence: 1,
        },
      },
    },
    {
      name: "duplicate",
      result: {
        schemaVersion: 1,
        commandId: "cmd_demo_0002",
        correlationId: "corr_demo_0001",
        respondedAt: "2026-08-09T00:00:02.100Z",
        result: {
          outcome: "duplicate",
          aggregateType: "run",
          aggregateId: "run_demo_0001",
          sequence: 4,
        },
      },
    },
    {
      name: "rejected",
      result: {
        schemaVersion: 1,
        commandId: "cmd_demo_0003",
        correlationId: "corr_demo_0002",
        respondedAt: "2026-08-09T00:00:03.000Z",
        result: {
          outcome: "rejected",
          error: {
            code: "IDEMPOTENCY_KEY_CONFLICT",
            message:
              "This idempotency key was used for a different request. Use a new key.",
            retryable: false,
            paths: ["/idempotencyKey"],
            incidentId: null,
          },
        },
      },
    },
  ]);

/** Every command type has an example, checked by the generator and the tests. */
export function missingExampleCommandTypes(): readonly CommandType[] {
  const covered = new Set(COMMAND_EXAMPLES.map((entry) => entry.commandType));
  return COMMAND_TYPES.filter((commandType) => !covered.has(commandType));
}
