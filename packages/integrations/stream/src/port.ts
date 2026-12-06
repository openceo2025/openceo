import type {
  RuntimeEvent,
  RuntimeEventDiagnostic,
  RuntimeEventEnvelope,
} from "@openceo/contracts";

/**
 * The subscription port, restated on this side of the boundary.
 *
 * `apps/web/src/client/ports.ts` declares the same two shapes. They are not
 * shared through an import because the web layer may depend on `domain` and
 * `contracts` and nothing else, and this package sits outside that list on
 * purpose: the browser must not be able to reach a transport by accident
 * (ADR 0039).
 *
 * Two declarations of one contract drift unless something watches them, so the
 * watching is a test rather than a type. `conformance.test.ts` runs the same
 * scenarios against this client and against the web layer's fake, and fails
 * when they stop answering alike.
 */

/** What a subscriber receives for each delivered value. */
export type EventDelivery =
  | { readonly kind: "event"; readonly event: RuntimeEvent }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    }
  | {
      readonly kind: "unknown_type";
      readonly envelope: RuntimeEventEnvelope;
      readonly diagnostic: RuntimeEventDiagnostic;
    }
  | {
      readonly kind: "undecodable";
      readonly diagnostic: RuntimeEventDiagnostic;
    };

export interface EventStreamClient {
  /** Returns an unsubscribe function. */
  subscribe(listener: (delivery: EventDelivery) => void): () => void;
  /**
   * The highest contiguous sequence delivered for an aggregate. A reconnect
   * resumes from here rather than replaying from the beginning.
   */
  cursor(aggregateId: string): number;
}

/**
 * How the office is told about the connection itself.
 *
 * Separate from `EventDelivery` because a disconnection is not an event: it is
 * a fact about this client, and it must never be reduced into the office as
 * though a run had done something (INV-002). The office uses it to say out
 * loud whether what it is showing came from a server or from the written
 * opening.
 */
export type StreamStatus =
  | { readonly kind: "connecting"; readonly attempt: number }
  | { readonly kind: "connected" }
  /** Dropped, and a retry is scheduled. `reason` is a code, never provider text. */
  | {
      readonly kind: "reconnecting";
      readonly attempt: number;
      readonly reason: StreamFailureCode;
    }
  /** Given up: no further attempt is scheduled. */
  | { readonly kind: "offline"; readonly reason: StreamFailureCode };

/**
 * Why a connection ended. Stable codes, because the transport's own message
 * routinely quotes a URL and sometimes a credential (INV-008, INV-016).
 */
export type StreamFailureCode =
  | "NOT_AUTHORIZED"
  | "STREAM_UNAVAILABLE"
  | "CONNECTION_LOST"
  | "CLOSED_BY_SERVER"
  | "RETRIES_EXHAUSTED";
