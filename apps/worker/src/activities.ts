import type { ActivityRequest, WorkItemRunInput } from "@openceo/workflows";
import type {
  RuntimeEventRequest,
  TemporalActivityExecution,
  TemporalRunActivities,
} from "./protocol.ts";

/**
 * A deliberately small local Activity adapter.
 *
 * It proves the Temporal boundary and idempotency behavior without pretending
 * to be an Agent SDK, sandbox, database, or provider. The production adapter
 * is a later task and must implement the same plain-data port.
 */
export interface InMemoryTemporalActivityState {
  readonly activityEffects: readonly string[];
  readonly events: readonly RuntimeEventRequest[];
}

export interface InMemoryTemporalActivities {
  readonly activities: TemporalRunActivities;
  readonly state: InMemoryTemporalActivityState;
}

export function createInMemoryTemporalActivities(): InMemoryTemporalActivities {
  const activityResults = new Map<string, TemporalActivityExecution>();
  const activityEffects: string[] = [];
  const eventById = new Map<string, RuntimeEventRequest>();

  const activities: TemporalRunActivities = {
    async executeRunActivity(
      request: ActivityRequest,
      input: WorkItemRunInput,
    ): Promise<TemporalActivityExecution> {
      // The context is intentionally not required by the port. Keeping the
      // key derived from plain data makes duplicate delivery testable even
      // when this function is called again after a worker restart.
      const key = `${input.runId}:${request.idempotencyKey}`;
      const previous = activityResults.get(key);
      if (previous !== undefined) {
        return previous;
      }
      activityEffects.push(key);
      const result: TemporalActivityExecution = {
        outcome: { kind: "succeeded" },
        events: [],
      };
      activityResults.set(key, result);
      return result;
    },

    async recordRuntimeEvent(event: RuntimeEventRequest): Promise<void> {
      // This map is the local stand-in for an atomic business-state + outbox
      // transaction. A real adapter must persist the same event ID and reject
      // a conflicting payload rather than writing a second copy (INV-003).
      if (!eventById.has(event.eventId)) {
        eventById.set(event.eventId, Object.freeze({ ...event }));
      }
    },
  };

  return {
    activities,
    state: {
      get activityEffects(): readonly string[] {
        return Object.freeze([...activityEffects]);
      },
      get events(): readonly RuntimeEventRequest[] {
        return Object.freeze([...eventById.values()]);
      },
    },
  };
}

/** Activity module registered by the local worker process. */
export const defaultActivities = createInMemoryTemporalActivities().activities;
