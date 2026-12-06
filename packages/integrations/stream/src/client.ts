import { decodeRuntimeEvent } from "@openceo/contracts";

import { readFrame } from "./frames.ts";
import type {
  EventDelivery,
  EventStreamClient,
  StreamFailureCode,
  StreamStatus,
} from "./port.ts";
import type { StreamTarget, StreamTransport } from "./transport.ts";

export interface NdjsonEventStreamClientOptions {
  readonly transport: StreamTransport;
  readonly target: StreamTarget;
  /**
   * How long to wait before attempt _n_, in milliseconds. Given rather than
   * computed so a test is a sequence of statements instead of a race.
   */
  readonly backoffMilliseconds?: readonly number[] | undefined;
  /** Injected so a test can advance time without waiting for it. */
  readonly setTimeout?: ((run: () => void, ms: number) => unknown) | undefined;
  readonly clearTimeout?: ((handle: unknown) => void) | undefined;
}

/** Waits a little longer each time, and stops asking after the last one. */
const DEFAULT_BACKOFF: readonly number[] = [0, 1_000, 3_000, 10_000, 30_000];

/**
 * The office's subscription, over NDJSON.
 *
 * What it owns is small and specific: connect, hand each decoded value to the
 * listeners, keep the highest contiguous sequence per aggregate, and reconnect
 * from that position when the connection drops. What it deliberately does not
 * own is what any of it means. It never drops a value it cannot decode — a
 * producer ahead of this build is a fact the office should be able to show,
 * and a silently discarded event is an office that lies by omission
 * (INV-004, INV-013).
 *
 * Replay across a gap is the server's job, because the server holds the
 * durable cursor for this `consumerId`. This client reports the gap and keeps
 * reading; it does not try to reconstruct the missing range itself.
 */
export class NdjsonEventStreamClient implements EventStreamClient {
  readonly #transport: StreamTransport;
  readonly #target: StreamTarget;
  readonly #backoff: readonly number[];
  readonly #setTimeout: (run: () => void, ms: number) => unknown;
  readonly #clearTimeout: (handle: unknown) => void;

  readonly #listeners = new Set<(delivery: EventDelivery) => void>();
  readonly #watchers = new Set<(status: StreamStatus) => void>();
  readonly #cursors = new Map<string, number>();
  /** Event identifiers already delivered, so a redelivery is not a second fact. */
  readonly #seen = new Set<string>();

  #status: StreamStatus = { kind: "connecting", attempt: 0 };
  #attempt = 0;
  #stopped = false;
  #timer: unknown = null;
  #connection: { close(): void } | null = null;

  constructor(options: NdjsonEventStreamClientOptions) {
    this.#transport = options.transport;
    this.#target = options.target;
    this.#backoff = options.backoffMilliseconds ?? DEFAULT_BACKOFF;
    this.#setTimeout =
      options.setTimeout ??
      ((run, ms) => globalThis.setTimeout(run, ms) as unknown);
    this.#clearTimeout =
      options.clearTimeout ??
      ((handle) => {
        globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
      });
  }

  subscribe(listener: (delivery: EventDelivery) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Tells a caller what this connection is doing, which is not an event. */
  watch(watcher: (status: StreamStatus) => void): () => void {
    this.#watchers.add(watcher);
    watcher(this.#status);
    return () => {
      this.#watchers.delete(watcher);
    };
  }

  cursor(aggregateId: string): number {
    return this.#cursors.get(aggregateId) ?? 0;
  }

  get status(): StreamStatus {
    return this.#status;
  }

  /** Opens the stream and keeps it open. Safe to call once. */
  start(): void {
    if (this.#stopped) return;
    void this.#run();
  }

  /** Closes for good. No further attempt is scheduled. */
  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) {
      this.#clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#connection?.close();
    this.#connection = null;
  }

  async #run(): Promise<void> {
    while (!this.#stopped) {
      this.#announce({ kind: "connecting", attempt: this.#attempt });
      const opened = await this.#transport.open(this.#target);

      if (opened.kind === "failed") {
        if (!this.#retry(opened.reason)) return;
        await this.#wait();
        continue;
      }

      this.#connection = opened.connection;
      this.#announce({ kind: "connected" });

      let reason: StreamFailureCode = "CONNECTION_LOST";
      let read = 0;
      try {
        for await (const line of opened.connection.lines()) {
          if (this.#stopped) break;
          read += 1;
          const ended = this.#read(line);
          if (ended !== null) {
            reason = ended;
            break;
          }
        }
      } catch {
        // The thrown value names the URL; the code is what a caller may see.
        reason = "CONNECTION_LOST";
      }

      opened.connection.close();
      this.#connection = null;
      // The budget resets only for a connection that actually carried
      // something. Resetting it on open instead means a server that accepts
      // and immediately hangs up is retried forever, which is a tight loop
      // wearing the costume of resilience.
      if (read > 0) this.#attempt = 0;
      if (this.#stopped) return;
      if (reason === "NOT_AUTHORIZED") {
        this.#announce({ kind: "offline", reason });
        return;
      }
      if (!this.#retry(reason)) return;
      await this.#wait();
    }
  }

  /** Reads one line. Returns a code when the server said it is finished. */
  #read(line: string): StreamFailureCode | null {
    const frame = readFrame(line);
    if (frame === null) return null;

    if (frame.kind === "heartbeat") {
      // Proof the connection is alive and nothing happened. Not an event, and
      // not something the office should draw.
      return null;
    }
    if (frame.kind === "closed") {
      return "CLOSED_BY_SERVER";
    }
    if (frame.kind === "gap") {
      this.#emit({
        kind: "gap",
        cursor: frame.cursor,
        expectedSequence: frame.expectedSequence,
      });
      return null;
    }

    const decoded = decodeRuntimeEvent(frame.event);
    if (decoded.kind === "event") {
      if (this.#seen.has(decoded.event.eventId)) return null;
      this.#seen.add(decoded.event.eventId);
      const held = this.cursor(decoded.event.aggregateId);
      // Only a contiguous sequence advances the cursor. Resuming from a value
      // that arrived after a gap would skip whatever is missing in silence.
      if (decoded.event.sequence === held + 1) {
        this.#cursors.set(decoded.event.aggregateId, decoded.event.sequence);
      }
      this.#emit({ kind: "event", event: decoded.event });
      return null;
    }
    if (decoded.kind === "unknown_event_type") {
      if (this.#seen.has(decoded.envelope.eventId)) return null;
      this.#seen.add(decoded.envelope.eventId);
      this.#emit({
        kind: "unknown_type",
        envelope: decoded.envelope,
        diagnostic: decoded.diagnostic,
      });
      return null;
    }
    this.#emit({ kind: "undecodable", diagnostic: decoded.diagnostic });
    return null;
  }

  /** Records a failure and says whether another attempt is left. */
  #retry(reason: StreamFailureCode): boolean {
    if (reason === "NOT_AUTHORIZED") {
      this.#announce({ kind: "offline", reason });
      return false;
    }
    this.#attempt += 1;
    if (this.#attempt >= this.#backoff.length) {
      this.#announce({ kind: "offline", reason: "RETRIES_EXHAUSTED" });
      return false;
    }
    this.#announce({ kind: "reconnecting", attempt: this.#attempt, reason });
    return true;
  }

  #wait(): Promise<void> {
    const delay = this.#backoff[this.#attempt] ?? 0;
    return new Promise((resolve) => {
      this.#timer = this.#setTimeout(() => {
        this.#timer = null;
        resolve();
      }, delay);
    });
  }

  #emit(delivery: EventDelivery): void {
    for (const listener of this.#listeners) listener(delivery);
  }

  #announce(status: StreamStatus): void {
    this.#status = status;
    for (const watcher of this.#watchers) watcher(status);
  }
}
