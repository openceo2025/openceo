import { decodeRuntimeEvent } from "@openceo/contracts";
import type { CommandResultEnvelope } from "@openceo/contracts";
import type {
  CommandClient,
  EventDelivery,
  EventStreamClient,
} from "./ports.ts";

/**
 * Local doubles for the two client ports.
 *
 * They are deliberately not "simplified" versions of a real client. The fake
 * event stream decodes exactly as a real one would, tracks a cursor exactly as
 * a real one would, and delivers duplicates and unreadable values, because
 * those are what a real at-least-once stream delivers. A fake that only emitted
 * well-formed events in order would let the office be written as though gaps
 * and duplicates never happen.
 */

export interface FakeCommandClientOptions {
  /** Answers by command type. A type with no answer is a refusal. */
  readonly responses: Readonly<Record<string, CommandResultEnvelope>>;
}

export class FakeCommandClient implements CommandClient {
  readonly #responses: Readonly<Record<string, CommandResultEnvelope>>;
  readonly submitted: Readonly<Record<string, unknown>>[] = [];

  constructor(options: FakeCommandClientOptions) {
    this.#responses = options.responses;
  }

  async submit(
    command: Readonly<Record<string, unknown>>,
  ): Promise<CommandResultEnvelope> {
    this.submitted.push(command);
    const commandType = String(command["commandType"]);
    const response = this.#responses[commandType];
    if (response === undefined) {
      return Object.freeze({
        schemaVersion: 1 as const,
        commandId: String(command["commandId"] ?? "cmd_unidentified"),
        correlationId: String(command["correlationId"] ?? "corr_unidentified"),
        respondedAt: "2026-08-09T00:00:00.000Z",
        result: {
          outcome: "rejected" as const,
          error: {
            code: "UNKNOWN_COMMAND_TYPE" as const,
            message: "Unknown command type.",
            retryable: false,
            paths: ["/commandType"],
            incidentId: null,
          },
        },
      });
    }
    return response;
  }
}

/**
 * An event stream fed from an array, one push at a time.
 *
 * `deliver` is called by the test rather than by a timer, so a scenario is a
 * sequence of statements instead of a race. Nothing here schedules anything.
 */
export class FakeEventStreamClient implements EventStreamClient {
  readonly #listeners = new Set<(delivery: EventDelivery) => void>();
  readonly #cursors = new Map<string, number>();
  /** Event identifiers already delivered, for deduplication. */
  readonly #seen = new Set<string>();

  subscribe(listener: (delivery: EventDelivery) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  cursor(aggregateId: string): number {
    return this.#cursors.get(aggregateId) ?? 0;
  }

  /**
   * Pushes one wire value to every subscriber.
   *
   * Deduplication happens here, where a real client would also do it: a
   * duplicate is dropped before any listener sees it, so a projection cannot
   * accidentally depend on being told about one.
   */
  deliver(value: unknown): void {
    const decoded = decodeRuntimeEvent(value);

    if (decoded.kind === "event") {
      if (this.#seen.has(decoded.event.eventId)) {
        return;
      }
      this.#seen.add(decoded.event.eventId);
      const current = this.cursor(decoded.event.aggregateId);
      // Only a contiguous sequence advances the cursor. A value that arrives
      // after a gap is delivered, but resuming from it would silently skip
      // whatever is missing.
      if (decoded.event.sequence === current + 1) {
        this.#cursors.set(decoded.event.aggregateId, decoded.event.sequence);
      }
      this.#emit({ kind: "event", event: decoded.event });
      return;
    }

    if (decoded.kind === "unknown_event_type") {
      // Deduplicated on the same key, because an unrecognised event is still an
      // event and will still be redelivered.
      if (this.#seen.has(decoded.envelope.eventId)) {
        return;
      }
      this.#seen.add(decoded.envelope.eventId);
      this.#emit({
        kind: "unknown_type",
        envelope: decoded.envelope,
        diagnostic: decoded.diagnostic,
      });
      return;
    }
    this.#emit({ kind: "undecodable", diagnostic: decoded.diagnostic });
  }

  #emit(delivery: EventDelivery): void {
    for (const listener of this.#listeners) {
      listener(delivery);
    }
  }
}
