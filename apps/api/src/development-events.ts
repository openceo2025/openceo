import type {
  ConsumerDelivery,
  EventStreamIdentity,
  EventStreamStore,
} from "@openceo/application";
import type { RuntimeEventEnvelope } from "@openceo/contracts";

/**
 * An event store that lives in this process.
 *
 * It exists so the development server can serve `/v1/events` without a
 * database. It is the same port `DB-001` implements against PostgreSQL, so the
 * stream, the route, and the browser client are all exercising their real code
 * paths — only the durability is missing, and that is stated rather than
 * hidden. Nothing here may be used by a deployed profile: a cursor that is lost
 * on restart is a stream that silently replays or silently skips.
 */
export class DevelopmentEventStore implements EventStreamStore {
  /** Every event published, in publication order, per stream. */
  readonly #log = new Map<string, RuntimeEventEnvelope[]>();
  /** The highest contiguous sequence each consumer has been given. */
  readonly #cursors = new Map<string, number>();

  async getCursor(
    consumerId: string,
    stream: EventStreamIdentity,
  ): Promise<number> {
    return this.#cursors.get(key(consumerId, stream)) ?? 0;
  }

  async deliver(
    consumerId: string,
    event: RuntimeEventEnvelope,
  ): Promise<ConsumerDelivery> {
    const at = key(consumerId, event);
    const cursor = this.#cursors.get(at) ?? 0;
    if (event.sequence <= cursor) {
      // Already given to this consumer. Saying so is what lets the session
      // drop it instead of showing the same fact twice (INV-004).
      return { kind: "duplicate", cursor };
    }
    if (event.sequence > cursor + 1) {
      return { kind: "gap", cursor, expectedSequence: cursor + 1 };
    }
    this.#cursors.set(at, event.sequence);
    return { kind: "accepted", cursor: event.sequence };
  }

  async replay(
    consumerId: string,
    stream: EventStreamIdentity,
    limit = 100,
  ): Promise<RuntimeEventEnvelope[]> {
    const cursor = this.#cursors.get(key(consumerId, stream)) ?? 0;
    const held = this.#log.get(streamKey(stream)) ?? [];
    return held.filter((one) => one.sequence > cursor).slice(0, limit);
  }

  /**
   * Records an event so a consumer that arrives later can still be caught up.
   *
   * Appending is separate from publishing: a subscriber that connects after
   * the work happened must be able to replay it, and a stream that only ever
   * pushes live values would show that subscriber an empty office.
   */
  append(event: RuntimeEventEnvelope): void {
    const at = streamKey(event);
    const held = this.#log.get(at) ?? [];
    if (held.some((one) => one.eventId === event.eventId)) return;
    held.push(event);
    held.sort((left, right) => left.sequence - right.sequence);
    this.#log.set(at, held);
  }

  /** How many events are held, for a caller that wants to say so. */
  get size(): number {
    let total = 0;
    for (const held of this.#log.values()) total += held.length;
    return total;
  }
}

function streamKey(stream: EventStreamIdentity): string {
  return `${stream.aggregateType}/${stream.aggregateId}`;
}

function key(consumerId: string, stream: EventStreamIdentity): string {
  return `${consumerId}::${streamKey(stream)}`;
}
