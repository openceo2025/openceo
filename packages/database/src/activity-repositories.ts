import { eq } from "drizzle-orm";
import type { DatabaseExecutor } from "./connection.ts";
import { activityExecutions } from "./schema.ts";
import type { ActivityExecutionRow } from "./schema.ts";

export interface ActivityExecutionRecord {
  readonly activityKey: string;
  readonly requestFingerprint: string;
  readonly companyId: string;
  readonly projectId: string;
  readonly runId: string;
  readonly activity: string;
  readonly attempt: number;
  readonly outcome: Record<string, unknown>;
  readonly events: readonly Record<string, unknown>[];
}

export interface ActivityExecutionRepository {
  find(activityKey: string): Promise<ActivityExecutionRecord | null>;
  record(input: ActivityExecutionRecord): Promise<ActivityExecutionRecord>;
}

function requireNonEmpty(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(name + " must not be empty");
  }
}

function recordFromRow(row: ActivityExecutionRow): ActivityExecutionRecord {
  return Object.freeze({
    activityKey: row.activityKey,
    requestFingerprint: row.requestFingerprint,
    companyId: row.companyId,
    projectId: row.projectId,
    runId: row.runId,
    activity: row.activity,
    attempt: row.attempt,
    outcome: Object.freeze({ ...row.outcome }),
    events: Object.freeze(
      row.events.map((event) => Object.freeze({ ...event })),
    ),
  });
}

export function createActivityExecutionRepository(
  storage: DatabaseExecutor,
): ActivityExecutionRepository {
  const find = async (
    activityKey: string,
  ): Promise<ActivityExecutionRecord | null> => {
    requireNonEmpty(activityKey, "activityKey");
    const [row] = await storage
      .select()
      .from(activityExecutions)
      .where(eq(activityExecutions.activityKey, activityKey))
      .limit(1);
    return row === undefined ? null : recordFromRow(row);
  };
  return {
    find,
    record: async (input) => {
      requireNonEmpty(input.activityKey, "activityKey");
      requireNonEmpty(input.requestFingerprint, "requestFingerprint");
      requireNonEmpty(input.companyId, "companyId");
      requireNonEmpty(input.projectId, "projectId");
      requireNonEmpty(input.runId, "runId");
      requireNonEmpty(input.activity, "activity");
      if (!Number.isSafeInteger(input.attempt) || input.attempt < 1) {
        throw new Error("attempt must be a positive safe integer");
      }

      await storage
        .insert(activityExecutions)
        .values({
          activityKey: input.activityKey,
          requestFingerprint: input.requestFingerprint,
          companyId: input.companyId,
          projectId: input.projectId,
          runId: input.runId,
          activity: input.activity,
          attempt: input.attempt,
          outcome: input.outcome,
          events: input.events,
        })
        .onConflictDoNothing();

      const stored = await find(input.activityKey);
      if (stored === null) {
        throw new Error("Activity execution was not stored");
      }
      return stored;
    },
  };
}
