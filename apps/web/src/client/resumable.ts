import { decodeRuntimeEvent } from "@openceo/contracts";
import type { EventDelivery, EventStreamClient } from "./ports.ts";

/** The wire frames understood by the injected browser transport. */
export type BrowserEventFrame =
  | { readonly kind: "event"; readonly event: unknown }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  | { readonly kind: "heartbeat"; readonly cursor: number }
  | {
      readonly kind: "closed";
      readonly reason: "client" | "backpressure" | "replay_failed";
    };

export interface EventFrameSource {
  connect(cursor: number, listener: (frame: unknown) => void): () => void;
}

type PendingDelivery = {
  readonly eventId: string;
  readonly sequence: number;
  readonly delivery: Exclude<EventDelivery, { readonly kind: "gap" }>;
};

function objectValue(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function frameOf(value: unknown): BrowserEventFrame | null {
  const object = objectValue(value);
  if (object === null) {
    return null;
  }
  const kind = object["kind"];
  if (kind === "event") {
    return { kind: "event", event: object["event"] };
  }
  if (
    kind === "gap" &&
    typeof object["cursor"] === "number" &&
    Number.isInteger(object["cursor"]) &&
    typeof object["expectedSequence"] === "number" &&
    Number.isInteger(object["expectedSequence"])
  ) {
    return {
      kind: "gap",
      cursor: object["cursor"],
      expectedSequence: object["expectedSequence"],
    };
  }
  if (
    kind === "heartbeat" &&
    typeof object["cursor"] === "number" &&
    Number.isInteger(object["cursor"])
  ) {
    return { kind: "heartbeat", cursor: object["cursor"] };
  }
  if (
    kind === "closed" &&
    (object["reason"] === "client" ||
      object["reason"] === "backpressure" ||
      object["reason"] === "replay_failed")
  ) {
    return { kind: "closed", reason: object["reason"] };
  }
  return null;
}

/**
 * Browser-side cursor and duplicate handling for one aggregate stream.
 *
 * The transport is injected so this package remains a projection/client
 * package. The API adapter owns HTTP/NDJSON or WebSocket details; this class
 * owns reconnect identity, decoding, ordering, and cursor safety.
 */
export class ResumableEventStreamClient implements EventStreamClient {
  readonly #aggregateId: string;
  readonly #source: EventFrameSource;
  readonly #listeners = new Set<(delivery: EventDelivery) => void>();
  readonly #seen = new Set<string>();
  readonly #pending = new Map<number, PendingDelivery>();
  #cursor = 0;
  #unsubscribe: (() => void) | null = null;

  constructor(aggregateId: string, source: EventFrameSource) {
    this.#aggregateId = aggregateId;
    this.#source = source;
  }

  subscribe(listener: (delivery: EventDelivery) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  cursor(aggregateId: string): number {
    return aggregateId === this.#aggregateId ? this.#cursor : 0;
  }

  connect(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = this.#source.connect(this.#cursor, (value) => {
      this.#receive(value);
    });
  }

  reconnect(): void {
    this.connect();
  }

  disconnect(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #receive(value: unknown): void {
    const frame = frameOf(value);
    if (frame === null) {
      this.#emit({
        kind: "undecodable",
        diagnostic: {
          reason: "invalid_envelope",
          paths: Object.freeze(["/"]),
        },
      });
      return;
    }
    if (frame.kind === "gap") {
      this.#emit(frame);
      return;
    }
    if (frame.kind !== "event") {
      return;
    }

    const decoded = decodeRuntimeEvent(frame.event);
    if (decoded.kind === "invalid") {
      this.#emit({ kind: "undecodable", diagnostic: decoded.diagnostic });
      return;
    }
    const envelope =
      decoded.kind === "event" ? decoded.event : decoded.envelope;
    if (envelope.aggregateId !== this.#aggregateId) {
      return;
    }
    if (envelope.sequence <= this.#cursor || this.#seen.has(envelope.eventId)) {
      return;
    }
    if (this.#pending.has(envelope.sequence)) {
      return;
    }

    const delivery: Exclude<EventDelivery, { readonly kind: "gap" }> =
      decoded.kind === "event"
        ? { kind: "event", event: decoded.event }
        : {
            kind: "unknown_type",
            envelope: decoded.envelope,
            diagnostic: decoded.diagnostic,
          };
    this.#pending.set(envelope.sequence, {
      eventId: envelope.eventId,
      sequence: envelope.sequence,
      delivery,
    });

    if (envelope.sequence > this.#cursor + 1) {
      this.#emit({
        kind: "gap",
        cursor: this.#cursor,
        expectedSequence: this.#cursor + 1,
      });
    }
    this.#flushContiguous();
  }

  #flushContiguous(): void {
    for (;;) {
      const next = this.#pending.get(this.#cursor + 1);
      if (next === undefined) {
        return;
      }
      this.#pending.delete(next.sequence);
      this.#seen.add(next.eventId);
      this.#cursor = next.sequence;
      this.#emit(next.delivery);
    }
  }

  #emit(delivery: EventDelivery): void {
    for (const listener of this.#listeners) {
      listener(delivery);
    }
  }
}
